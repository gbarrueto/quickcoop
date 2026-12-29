import { browser } from '$app/environment';
import {
	api,
	steamLibrary,
	unwrap,
	type SharedFamilyApp,
	type SteamFamilyResponse
} from '$lib/api-client';
import { errorMessage } from '$lib/api-errors';
import { OptimisticTracker } from '$lib/domain/optimistic';
import { toLibrarySnapshot } from '$lib/domain/matching';
import {
	buildSteamFamily,
	familyLendableGames,
	steamFamilyFromApps,
	type SteamFamily
} from '$lib/domain/steam-family';
import {
	mapQueryResults,
	queryClient,
	queryKeys,
	reactiveQueries,
	reactiveQuery
} from '$lib/query-client.svelte';
import * as m from '$lib/paraglide/messages.js';
import { friendsStore } from '$lib/stores/friends.svelte';
import { libraryStore } from '$lib/stores/library.svelte';
import { gameVisibilityStore } from '$lib/stores/game-visibility.svelte';
import { ratedGames } from '$lib/stores/ratings.svelte';
import { sessionStore } from '$lib/stores/session.svelte';
import type { GameCard } from '$lib/types';

const OWN_FAMILY_ID = 'self';

type FriendFamily = { memberSteamIds: string[]; apps: SharedFamilyApp[] };

const ownFamilyKey = (userId: string, steamId: string) =>
	['steam', 'family-own', userId, steamId] as const;

class FamilyStore {
	private hasAccount = $derived(Boolean(sessionStore.user && sessionStore.steamId));
	private optimistic = new OptimisticTracker<{ enabled: boolean }>();
	private pending = $state<ReadonlyMap<'enabled', boolean>>(new Map());
	private scopeSeq = 0;

	#ownQuery = reactiveQuery<SteamFamilyResponse | null>(() => {
		const userId = sessionStore.user?.id ?? null;
		const steamId = sessionStore.steamId;
		return {
			queryKey: ownFamilyKey(userId ?? '', steamId ?? ''),
			queryFn: async () => {
				const key = ownFamilyKey(userId ?? '', steamId ?? '');
				const read = this.optimistic.beginRead();
				const data = (await unwrap(api.steam.family.$get())).family;
				if (!this.optimistic.canApplyRead(read)) {
					const cached = queryClient.getQueryData<SteamFamilyResponse | null>(key);
					if (cached !== undefined) return cached;
				}
				return data;
			},
			enabled: browser && Boolean(userId && steamId)
		};
	});

	own = $derived.by<SteamFamilyResponse | null>(() => {
		if (!this.hasAccount) return null;
		const base = this.#ownQuery.current.data ?? null;
		if (!base) return null;
		const pendingEnabled = this.pending.get('enabled');
		return pendingEnabled === undefined ? base : { ...base, enabled: pendingEnabled };
	});
	loadingOwn = $derived(this.hasAccount && this.#ownQuery.current.isLoading);

	private manualMemberIds = $derived(
		this.own?.enabled && this.own.source === 'manual'
			? this.own.members.map((member) => member.steamId)
			: []
	);

	#memberQueries = reactiveQueries(() =>
		this.manualMemberIds.map((steamId) => ({
			queryKey: queryKeys.steamLibrary(steamId),
			queryFn: () => steamLibrary(steamId),
			staleTime: 10 * 60_000,
			enabled: browser
		}))
	);

	private partyUserIds = $derived(this.hasAccount ? friendsStore.selectedOwnerIds : []);

	#friendFamilyQueries = reactiveQueries<FriendFamily | null>(() =>
		this.partyUserIds.map((userId) => ({
			queryKey: ['steam', 'family', userId],
			queryFn: async () => {
				const res = await unwrap(
					api.steam.family.of[':userId'].$get({ param: { userId: encodeURIComponent(userId) } })
				);
				return res.memberSteamIds
					? { memberSteamIds: res.memberSteamIds, apps: res.apps ?? [] }
					: null;
			},
			staleTime: 10 * 60_000,
			enabled: browser
		}))
	);

	saving = $state(false);
	private mutationError = $state<string | null>(null);
	/** When the load error the player dismissed happened; a later one shows again. */
	private dismissedLoadErrorAt = $state(0);

	get error(): string | null {
		const load = this.#ownQuery.current;
		return (
			this.mutationError ??
			(this.hasAccount && load.error && load.errorUpdatedAt > this.dismissedLoadErrorAt
				? errorMessage(load.error, m.store_err_family_load())
				: null)
		);
	}

	/** Setting null also dismisses the current load error. */
	set error(value: string | null) {
		this.mutationError = value;
		if (value === null) this.dismissedLoadErrorAt = this.#ownQuery.current.errorUpdatedAt;
	}

	private memberLibraries = $derived<Record<string, GameCard[] | null>>(
		mapQueryResults(
			this.manualMemberIds,
			this.#memberQueries.current,
			(steamId) => steamId,
			(res) =>
				res.data ? (res.data.isPrivate ? null : res.data.games) : res.isError ? null : undefined
		)
	);

	constructor() {
		sessionStore.registerUserChangeCleanup(() => this.resetMutations());
		sessionStore.registerSteamChangeCleanup(() => this.resetMutations());
	}

	private resetMutations(): void {
		this.scopeSeq += 1;
		this.optimistic.reset();
		this.pending = this.optimistic.snapshot();
		this.saving = false;
		this.mutationError = null;
	}

	ownFamily = $derived.by<SteamFamily | null>(() => {
		if (!this.own?.enabled) return null;
		if (this.own.apps) {
			return steamFamilyFromApps(
				OWN_FAMILY_ID,
				this.own.members.map((member) => member.steamId),
				this.own.apps
			);
		}
		return buildSteamFamily(
			OWN_FAMILY_ID,
			this.own.members.map((member) => ({
				steamId: member.steamId,
				games: this.memberLibraries[member.steamId] ?? null
			}))
		);
	});

	partyFamilies = $derived.by<SteamFamily[]>(() => {
		const ids = this.partyUserIds;
		const results = this.#friendFamilyQueries.current;
		const families: SteamFamily[] = [];
		ids.forEach((userId, i) => {
			const family = results[i]?.data;
			if (family) {
				families.push(steamFamilyFromApps(`user:${userId}`, family.memberSteamIds, family.apps));
			}
		});
		return families;
	});

	/**
	 * What a public read says the player borrowed, for whoever has no family in QuickCoop. One that
	 * is saved but turned off means the player does not want its games.
	 */
	private borrowedWithoutFamily = $derived(
		this.own === null && !this.loadingOwn ? libraryStore.borrowedSteamGames : []
	);

	private lent = $derived.by<GameCard[]>(() => {
		const ownLibrary = libraryStore.ownLibrarySnapshot;
		if (this.borrowedWithoutFamily.length > 0) {
			return familyLendableGames([this.borrowedWithoutFamily], ownLibrary).filter((game) =>
				gameVisibilityStore.isVisible(game)
			);
		}
		if (!this.own?.enabled || !sessionStore.steamId) return [];
		if (this.own.games) {
			return familyLendableGames([this.own.games], ownLibrary).filter((game) =>
				gameVisibilityStore.isVisible(game)
			);
		}
		const ownSteamId = sessionStore.steamId;
		const others = this.own.members
			.filter((member) => member.steamId !== ownSteamId)
			.map((member) => this.memberLibraries[member.steamId] ?? []);
		return familyLendableGames(others, ownLibrary).filter((game) =>
			gameVisibilityStore.isVisible(game)
		);
	});

	#rated = ratedGames(() => this.lent);

	/** Games the player can play through their Steam family. */
	lendableGames = $derived(this.#rated.current);

	/** The lent games whose owner is unknown: those of a public read. */
	borrowedSnapshot = $derived(
		this.borrowedWithoutFamily.length > 0 ? toLibrarySnapshot(this.lendableGames) : undefined
	);

	/** Members of a manual family whose Steam library is private, so they lend nothing. */
	privateMembers = $derived(
		this.own?.source === 'manual'
			? this.own.members.filter(
					(member) =>
						member.steamId !== sessionStore.steamId && this.memberLibraries[member.steamId] === null
				)
			: []
	);

	/** Shows `family` as the own family, as the server last sent it. */
	applyOwn(family: SteamFamilyResponse | null): void {
		const userId = sessionStore.user?.id;
		const steamId = sessionStore.steamId;
		this.optimistic.reset();
		this.pending = this.optimistic.snapshot();
		if (userId && steamId) {
			queryClient.setQueryData(ownFamilyKey(userId, steamId), family);
		}
	}

	/** Saves who is in the family. The player's own Steam account is always a member. */
	async save(memberSteamIds: string[]): Promise<boolean> {
		const seq = this.scopeSeq;
		return this.mutate(async () => {
			const { family } = await unwrap(api.steam.family.$put({ json: { memberSteamIds } }));
			if (seq === this.scopeSeq) this.applyOwn(family);
		}, m.store_err_family_save());
	}

	/** Enables or disables the Steam family optimistically; rolls back and sets `error` on failure. */
	async setEnabled(enabled: boolean): Promise<boolean> {
		const userId = sessionStore.user?.id;
		const steamId = sessionStore.steamId;
		if (!userId || !steamId || !this.own) return false;
		const key = ownFamilyKey(userId, steamId);
		void queryClient.cancelQueries({ queryKey: key });
		const op = this.optimistic.begin('enabled', enabled);
		this.pending = this.optimistic.snapshot();
		this.error = null;
		try {
			await this.optimistic.send(op, () => unwrap(api.steam.family.$patch({ json: { enabled } })));
			if (sessionStore.user?.id !== userId || sessionStore.steamId !== steamId) return false;
			const outcome = this.optimistic.commit(op, enabled);
			this.pending = this.optimistic.snapshot();
			if (outcome.applied) {
				queryClient.setQueryData<SteamFamilyResponse | null>(key, (current) =>
					current ? { ...current, enabled: outcome.value } : current
				);
			}
			return true;
		} catch (err: unknown) {
			if (sessionStore.user?.id !== userId || sessionStore.steamId !== steamId) return false;
			if (!this.optimistic.rollback(op)) return false;
			this.pending = this.optimistic.snapshot();
			this.mutationError = errorMessage(err, m.store_err_family_change());
			return false;
		}
	}

	async remove(): Promise<boolean> {
		const seq = this.scopeSeq;
		return this.mutate(async () => {
			await unwrap(api.steam.family.$delete());
			if (seq === this.scopeSeq) this.applyOwn(null);
		}, m.store_err_family_remove());
	}

	private async mutate(run: () => Promise<void>, fallback: string): Promise<boolean> {
		const seq = this.scopeSeq;
		this.saving = true;
		this.error = null;
		try {
			await run();
			return seq === this.scopeSeq;
		} catch (err: unknown) {
			if (seq !== this.scopeSeq) return false;
			this.mutationError = errorMessage(err, fallback);
			return false;
		} finally {
			if (seq === this.scopeSeq) this.saving = false;
		}
	}
}

export const familyStore = new FamilyStore();
