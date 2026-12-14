import { untrack } from 'svelte';
import { readSteamFamilyWithConnector, type ConnectorFailure } from '$lib/qcoop-connector';
import {
	apiClient,
	type SharedFamilyApp,
	type SteamFamilyResponse,
	type SteamProfile
} from '$lib/api-client';
import { toLibrarySnapshot } from '$lib/domain/matching';
import {
	buildSteamFamily,
	familyLendableGames,
	steamFamilyFromApps,
	type SteamFamily
} from '$lib/domain/steam-family';
import { queryClient, queryKeys } from '$lib/query-client';
import { friendsStore } from '$lib/stores/friends.svelte';
import { libraryStore } from '$lib/stores/library.svelte';
import { sessionStore } from '$lib/stores/session.svelte';
import type { GameCard } from '$lib/types';

/** The Steam family id QuickCoop gives the player's own family. */
const OWN_FAMILY_ID = 'self';

/** A member's Steam library: the games, or null when Steam keeps it private. */
type MemberLibrary = GameCard[] | null;

/** A friend's family: its members and, when read from Steam, its shared library. */
type FriendFamily = { memberSteamIds: string[]; apps?: SharedFamilyApp[] };

/** What to tell the player when QCoop Connector cannot read their family. */
const CONNECTOR_FAILURES: Record<ConnectorFailure, string> = {
	'signed-out': 'Sign in to the Steam store in this browser, then try again.',
	'other-account':
		'This browser is signed in to another Steam account. Sign in with the one linked to QuickCoop.',
	'no-family': 'Your Steam account is not in a Steam family.',
	failed: 'QCoop Connector could not read your family from Steam. Try again.'
};

/**
 * The player's Steam family (set up by hand, signed-in players only) and the families of the
 * friends in the party, with the Steam libraries of their members.
 */
class FamilyStore {
	/** The player's own family as saved, or null when there is none. */
	own = $state<SteamFamilyResponse | null>(null);
	loadingOwn = $state(false);
	saving = $state(false);
	error = $state<string | null>(null);

	/** Steam libraries of family members, by SteamID64. */
	memberLibraries = $state<Record<string, MemberLibrary>>({});
	loadingMembers = $state<Record<string, boolean>>({});
	/** Families of the friends in the party, by QuickCoop user id; null when they have none. */
	friendFamilies = $state<Record<string, FriendFamily | null>>({});

	/** Who the own family was last loaded for. */
	private loadedFor: string | null = null;
	/** Bumped to drop answers that a sign-out or a newer load replaced. */
	private seq = 0;

	constructor() {
		sessionStore.registerLogoutCleanup(() => this.reset());
	}

	reset(): void {
		this.seq += 1;
		this.own = null;
		this.loadingOwn = false;
		this.saving = false;
		this.error = null;
		this.memberLibraries = {};
		this.loadingMembers = {};
		this.friendFamilies = {};
		this.loadedFor = null;
	}

	/** The account the family is built around; only signed-in players with Steam have one. */
	private ownerKey = $derived(
		sessionStore.user && sessionStore.steamId
			? `${sessionStore.user.id}:${sessionStore.steamId}`
			: null
	);

	canUseFamily = $derived(this.ownerKey !== null);

	/** The own family as the matching sees it, or null when it is off or not set up. */
	ownFamily = $derived.by<SteamFamily | null>(() => {
		if (!this.own?.enabled) return null;
		if (this.own.apps) {
			return steamFamilyFromApps(
				OWN_FAMILY_ID,
				this.own.members.map((m) => m.steamId),
				this.own.apps
			);
		}
		return buildSteamFamily(
			OWN_FAMILY_ID,
			this.own.members.map((m) => ({
				steamId: m.steamId,
				games: this.memberLibraries[m.steamId] ?? null
			}))
		);
	});

	/** Families of the friends in the party who set one up, in party order. */
	partyFamilies = $derived.by<SteamFamily[]>(() => {
		const families: SteamFamily[] = [];
		const seen = new Set<string>();
		for (const profile of friendsStore.selectedProfiles) {
			for (const identity of profile.identities) {
				const userId = identity.qcoopUserId;
				const family = userId ? this.friendFamilies[userId] : null;
				if (!userId || !family || seen.has(userId)) continue;
				seen.add(userId);
				families.push(
					family.apps
						? steamFamilyFromApps(`user:${userId}`, family.memberSteamIds, family.apps)
						: buildSteamFamily(
								`user:${userId}`,
								family.memberSteamIds.map((steamId) => ({
									steamId,
									games: this.memberLibraries[steamId] ?? null
								}))
							)
				);
			}
		}
		return families;
	});

	/** Games the player can borrow from their own family without owning them. */
	lendableGames = $derived.by<GameCard[]>(() => {
		if (!this.own?.enabled || !sessionStore.steamId) return [];
		const ownLibrary = toLibrarySnapshot(libraryStore.allUserGames);
		if (this.own.games) return familyLendableGames([this.own.games], ownLibrary);
		const ownSteamId = sessionStore.steamId;
		const others = this.own.members
			.filter((m) => m.steamId !== ownSteamId)
			.map((m) => this.memberLibraries[m.steamId] ?? []);
		return familyLendableGames(others, ownLibrary);
	});

	/**
	 * Members of a family set up by hand whose Steam library is private, so they lend nothing.
	 * A family read from Steam includes their games.
	 */
	privateMembers = $derived(
		this.own?.source === 'manual'
			? this.own.members.filter(
					(m) => m.steamId !== sessionStore.steamId && this.memberLibraries[m.steamId] === null
				)
			: []
	);

	loadingAnyMember = $derived(Object.values(this.loadingMembers).some(Boolean));

	/**
	 * Loads the own family when the signed-in account changes, and the families of the friends in
	 * the party. Call it inside a page's `$effect`; it reads what should make it run again.
	 */
	followSession(): void {
		const ownerKey = this.ownerKey;
		const partyUserIds = friendsStore.selectedProfiles.flatMap((profile) =>
			profile.identities.flatMap((identity) => (identity.qcoopUserId ? [identity.qcoopUserId] : []))
		);
		untrack(() => {
			if (ownerKey !== this.loadedFor) void this.loadOwn(ownerKey);
			if (ownerKey) for (const userId of partyUserIds) void this.loadFriendFamily(userId);
		});
	}

	private async loadOwn(ownerKey: string | null): Promise<void> {
		this.reset();
		this.loadedFor = ownerKey;
		if (!ownerKey) return;
		const seq = this.seq;
		this.loadingOwn = true;
		try {
			const { family } = await apiClient.steamFamily();
			if (seq !== this.seq) return;
			this.applyOwn(family);
		} catch (err: unknown) {
			if (seq === this.seq) this.error = messageOf(err, 'Could not load your Steam family.');
		} finally {
			if (seq === this.seq) this.loadingOwn = false;
		}
	}

	private applyOwn(family: SteamFamilyResponse | null): void {
		this.own = family;
		// A family read from Steam brings its shared library; one set up by hand reads it from members.
		if (family?.enabled && family.source === 'manual') {
			for (const member of family.members) void this.loadMemberLibrary(member.steamId, true);
		}
	}

	private async loadFriendFamily(userId: string): Promise<void> {
		if (userId in this.friendFamilies) return;
		const seq = this.seq;
		this.friendFamilies = { ...this.friendFamilies, [userId]: null };
		try {
			const res = await queryClient.fetchQuery({
				queryKey: queryKeys.friendSteamFamily(userId),
				queryFn: () => apiClient.friendSteamFamily(userId),
				staleTime: 10 * 60_000
			});
			if (seq !== this.seq) return;
			const family = res.memberSteamIds
				? { memberSteamIds: res.memberSteamIds, apps: res.apps }
				: null;
			this.friendFamilies = { ...this.friendFamilies, [userId]: family };
			if (family && !family.apps) {
				for (const steamId of family.memberSteamIds) void this.loadMemberLibrary(steamId, false);
			}
		} catch {
			// A friend's family is a bonus: without it their own games still count.
		}
	}

	/**
	 * Loads one member's Steam library. Members of the own family load with store details, so
	 * their games can be shown and lent; other families only need to know who owns what.
	 */
	private async loadMemberLibrary(steamId: string, withDetails: boolean): Promise<void> {
		if (steamId in this.memberLibraries || this.loadingMembers[steamId]) return;
		const seq = this.seq;
		this.loadingMembers = { ...this.loadingMembers, [steamId]: true };
		try {
			const res = withDetails
				? await queryClient.fetchQuery({
						queryKey: queryKeys.steamLibrary(steamId),
						queryFn: () => apiClient.steamLibrary(steamId),
						staleTime: 10 * 60_000
					})
				: await queryClient.fetchQuery({
						queryKey: queryKeys.steamFriendLibrary(steamId),
						queryFn: () => apiClient.steamLibrary(steamId, { enrich: false }),
						staleTime: 10 * 60_000
					});
			if (seq !== this.seq) return;
			this.memberLibraries = {
				...this.memberLibraries,
				[steamId]: res.isPrivate ? null : res.games
			};
		} catch {
			if (seq === this.seq) this.memberLibraries = { ...this.memberLibraries, [steamId]: null };
		} finally {
			if (seq === this.seq) {
				const next = { ...this.loadingMembers };
				delete next[steamId];
				this.loadingMembers = next;
			}
		}
	}

	/** Saves who is in the family. The player's own Steam account is always a member. */
	async save(memberSteamIds: string[]): Promise<boolean> {
		return this.mutate(async () => {
			const { family } = await apiClient.saveSteamFamily(memberSteamIds);
			this.applyOwn(family);
		}, 'Could not save your Steam family.');
	}

	/**
	 * Reads the family from Steam with a web token the player copied from Steam. The token goes to
	 * QuickCoop's server for this one request and is not kept anywhere.
	 */
	async syncFromSteam(token: string): Promise<boolean> {
		return this.mutate(async () => {
			const { family } = await apiClient.syncSteamFamily(token);
			this.applyOwn(family);
		}, 'Could not read your family from Steam.');
	}

	/**
	 * Reads the family with QCoop Connector, which uses the Steam session already open in this
	 * browser. Only the family's members and games reach QuickCoop.
	 */
	async importWithConnector(): Promise<boolean> {
		const steamId = sessionStore.steamId;
		if (!steamId) return false;
		return this.mutate(async () => {
			const result = await readSteamFamilyWithConnector(steamId);
			if (!result.ok) throw new Error(CONNECTOR_FAILURES[result.reason]);
			const { family } = await apiClient.importSteamFamily(result.family);
			this.applyOwn(family);
		}, 'Could not read your family from Steam.');
	}

	async setEnabled(enabled: boolean): Promise<boolean> {
		if (!this.own) return false;
		const previous = this.own;
		this.own = { ...previous, enabled };
		const ok = await this.mutate(async () => {
			await apiClient.setSteamFamilyEnabled(enabled);
			if (enabled) this.applyOwn(this.own);
		}, 'Could not change your Steam family.');
		if (!ok) this.own = previous;
		return ok;
	}

	async remove(): Promise<boolean> {
		return this.mutate(async () => {
			await apiClient.deleteSteamFamily();
			this.own = null;
		}, 'Could not remove your Steam family.');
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
			this.error = messageOf(err, fallback);
			return false;
		} finally {
			this.saving = false;
		}
	}
}

function messageOf(err: unknown, fallback: string): string {
	return err instanceof Error && err.message ? err.message : fallback;
}

export const familyStore = new FamilyStore();
