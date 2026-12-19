import { browser } from '$app/environment';
import {
	apiClient,
	type SharedFamilyApp,
	type SteamFamilyResponse,
	type SteamProfile
} from '$lib/api-client';
import { errorMessage } from '$lib/api-errors';
import { toLibrarySnapshot } from '$lib/domain/matching';
import {
	buildSteamFamily,
	familyLendableGames,
	steamFamilyFromApps,
	type SteamFamily
} from '$lib/domain/steam-family';
import { queryClient, queryKeys, reactiveQueries, reactiveQuery } from '$lib/query-client.svelte';
import * as m from '$lib/paraglide/messages.js';
import { friendsStore } from '$lib/stores/friends.svelte';
import { libraryStore } from '$lib/stores/library.svelte';
import { gameVisibilityStore } from '$lib/stores/game-visibility.svelte';
import { sessionStore } from '$lib/stores/session.svelte';
import type { GameCard } from '$lib/types';

const OWN_FAMILY_ID = 'self';

type FriendFamily = { memberSteamIds: string[]; apps: SharedFamilyApp[] };

const ownFamilyKey = (userId: string, steamId: string) =>
	['steam', 'family-own', userId, steamId] as const;

class FamilyStore {
	private hasAccount = $derived(Boolean(sessionStore.user && sessionStore.steamId));

	#ownQuery = reactiveQuery<SteamFamilyResponse | null>(() => {
		const userId = sessionStore.user?.id ?? null;
		const steamId = sessionStore.steamId;
		return {
			queryKey: ownFamilyKey(userId ?? '', steamId ?? ''),
			queryFn: async () => (await apiClient.steamFamily()).family,
			enabled: browser && Boolean(userId && steamId)
		};
	});

	own = $derived(this.hasAccount ? (this.#ownQuery.current.data ?? null) : null);
	loadingOwn = $derived(this.hasAccount && this.#ownQuery.current.isLoading);

	private manualMemberIds = $derived(
		this.own?.enabled && this.own.source === 'manual'
			? this.own.members.map((member) => member.steamId)
			: []
	);

	#memberQueries = reactiveQueries(() =>
		this.manualMemberIds.map((steamId) => ({
			queryKey: queryKeys.steamLibrary(steamId),
			queryFn: () => apiClient.steamLibrary(steamId),
			staleTime: 10 * 60_000,
			enabled: browser
		}))
	);

	private partyUserIds = $derived.by<string[]>(() => {
		if (!this.hasAccount) return [];
		const seen = new Set<string>();
		for (const profile of friendsStore.selectedProfiles) {
			for (const identity of profile.identities) {
				if (identity.qcoopUserId) seen.add(identity.qcoopUserId);
			}
		}
		return [...seen];
	});

	#friendFamilyQueries = reactiveQueries<FriendFamily | null>(() =>
		this.partyUserIds.map((userId) => ({
			queryKey: queryKeys.friendSteamFamily(userId),
			queryFn: async () => {
				const res = await apiClient.friendSteamFamily(userId);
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

	private memberLibraries = $derived.by<Record<string, GameCard[] | null>>(() => {
		const ids = this.manualMemberIds;
		const results = this.#memberQueries.current;
		const map: Record<string, GameCard[] | null> = {};
		ids.forEach((steamId, i) => {
			const res = results[i];
			if (res?.data) map[steamId] = res.data.isPrivate ? null : res.data.games;
			else if (res?.isError) map[steamId] = null;
		});
		return map;
	});

	constructor() {
		sessionStore.registerLogoutCleanup(() => {
			this.saving = false;
			this.mutationError = null;
			queryClient.removeQueries({ queryKey: ['steam', 'family-own'] });
			queryClient.removeQueries({ queryKey: ['steam', 'family'] });
		});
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

	lendableGames = $derived.by<GameCard[]>(() => {
		if (!this.own?.enabled || !sessionStore.steamId) return [];
		const ownLibrary = toLibrarySnapshot(libraryStore.allUserGames);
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
		if (userId && steamId) {
			queryClient.setQueryData(ownFamilyKey(userId, steamId), family);
		}
	}

	/** Saves who is in the family. The player's own Steam account is always a member. */
	async save(memberSteamIds: string[]): Promise<boolean> {
		return this.mutate(async () => {
			const { family } = await apiClient.saveSteamFamily(memberSteamIds);
			this.applyOwn(family);
		}, m.store_err_family_save());
	}

	async setEnabled(enabled: boolean): Promise<boolean> {
		const previous = this.own;
		if (!previous) return false;
		this.applyOwn({ ...previous, enabled });
		const ok = await this.mutate(async () => {
			await apiClient.setSteamFamilyEnabled(enabled);
		}, m.store_err_family_change());
		if (!ok) this.applyOwn(previous);
		return ok;
	}

	async remove(): Promise<boolean> {
		return this.mutate(async () => {
			await apiClient.deleteSteamFamily();
			this.applyOwn(null);
		}, m.store_err_family_remove());
	}

	/** Finds a Steam account from a SteamID64, profile link or custom URL name. */
	async findAccount(query: string): Promise<SteamProfile | null> {
		const { profile } = await apiClient.resolveSteamAccount(query);
		return profile;
	}

	private async mutate(run: () => Promise<void>, fallback: string): Promise<boolean> {
		this.saving = true;
		this.error = null;
		try {
			await run();
			return true;
		} catch (err: unknown) {
			this.mutationError = errorMessage(err, fallback);
			return false;
		} finally {
			this.saving = false;
		}
	}
}

export const familyStore = new FamilyStore();
