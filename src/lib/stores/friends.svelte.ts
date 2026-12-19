import { apiClient, ApiError } from '$lib/api-client';
import { translateApiError } from '$lib/api-errors';
import { savedFriendGames, savedFriendIds, steamReader } from '$lib/steam-read-cache';
import {
	buildFriendNotices,
	getProfileDisplayName,
	keepSelection,
	linkFriendProfiles,
	unlinkFriendAccount,
	type FriendNotice
} from '$lib/domain/friends';
import { loadLocalState, saveLocalState, type MergedFriendGroup } from '$lib/domain/local-state';
import {
	buildSelectedLibrarySets,
	combineFriendProfiles,
	getFriendStatus,
	hasLocalLinks,
	identityKey,
	profileOwner,
	toLibrarySnapshot,
	type FriendStatus,
	type SecondLibraries
} from '$lib/domain/matching';
import type { AccountStore } from '$lib/platforms';
import * as m from '$lib/paraglide/messages.js';
import { queryClient, queryKeys } from '$lib/query-client';
import { sessionStore } from '$lib/stores/session.svelte';
import type { FriendLibrarySnapshot, FriendProfile, IdentityRef } from '$lib/types';

type LibraryRequest = {
	queryKey: readonly unknown[];
	fetch: () => Promise<{ games: Array<{ appId: number; name: string }>; isPrivate?: boolean }>;
	fallbackError: string;
	unauthorizedError?: string;
};

/** Who the saved reads of this browser belong to right now. */
function currentSteamReader(): string | null {
	return steamReader(sessionStore.user?.id ?? null, sessionStore.steamId);
}

/** How to load the library behind one of a friend's accounts, or null when it can't be read. */
function libraryRequest(identity: IdentityRef): LibraryRequest | null {
	if (identity.platform === 'steam') {
		return {
			queryKey: queryKeys.steamFriendLibrary(identity.accountId),
			fetch: async () => {
				const reader = currentSteamReader();
				// Steam hides these games from QuickCoop, or QuickCoop cannot tell the two are friends,
				// but Steam showed them to the player's own access.
				const saved = () =>
					reader ? savedFriendGames(reader, identity.accountId) : Promise.resolve(null);
				try {
					const res = await apiClient.steamLibrary(identity.accountId, { enrich: false });
					if (!res.isPrivate) return res;
					return (await saved()) ?? res;
				} catch (err) {
					const refused = err instanceof ApiError && (err.status === 401 || err.status === 403);
					const found = refused ? await saved() : null;
					if (found) return found;
					throw err;
				}
			},
			fallbackError: m.store_err_steam_library()
		};
	}
	if (identity.platform === 'epic' && identity.qcoopUserId) {
		const userId = identity.qcoopUserId;
		return {
			queryKey: queryKeys.epicFriendLibrary(userId),
			fetch: () => apiClient.epicFriendLibrary(userId),
			fallbackError: m.store_err_epic_friend_library(),
			unauthorizedError: m.store_err_epic_sync_first()
		};
	}
	return null;
}

function without<T>(record: Record<string, T>, key: string): Record<string, T> {
	const next = { ...record };
	delete next[key];
	return next;
}

/** The player's friends from every store, the party picked from them and their libraries. */
class FriendsStore {
	/** One list for Steam and Epic friends, with linked accounts shown as one friend. */
	friends = $state<FriendProfile[]>([]);
	identityLibraries = $state<Record<string, FriendLibrarySnapshot>>({});
	/** Games of the second accounts of QuickCoop friends in the party, by their user id. */
	secondLibraries = $state<SecondLibraries>({});
	loadingSecondOwners = $state<Record<string, boolean>>({});
	loadingFriendIds = $state<Record<string, boolean>>({});
	friendNotices = $state<Record<string, string>>({});
	/** The outcome of the last link or unlink; `done` when it went through. */
	mergeNotice = $state<{ text: string; done: boolean } | null>(null);

	private incoming: Record<AccountStore, FriendProfile[]> = { steam: [], epic: [] };
	/** The player's own second accounts, which their main account may list as friends. */
	private ownAccounts = new Set<string>();
	/** Steam friends whose games the player's own access read, saved in this browser. */
	private savedSteamFriends = new Set<string>();

	constructor() {
		sessionStore.registerLogoutCleanup(() => this.reset());
	}

	reset(): void {
		this.friends = [];
		this.incoming = { steam: [], epic: [] };
		this.identityLibraries = {};
		this.secondLibraries = {};
		this.loadingSecondOwners = {};
		this.ownAccounts = new Set();
		this.savedSteamFriends = new Set();
		this.loadingFriendIds = {};
		this.friendNotices = {};
		this.mergeNotice = null;
	}

	selectedProfiles = $derived(this.friends.filter((friend) => friend.selected));

	selectedLibrarySets = $derived(
		buildSelectedLibrarySets(this.selectedProfiles, this.identityLibraries, this.secondLibraries)
	);

	/** Status of every friend, keyed by profileId; private and unlinked friends don't narrow the shared games. */
	friendStatuses = $derived(
		new Map<string, FriendStatus>(
			this.friends.map((profile) => [
				profile.profileId,
				getFriendStatus(
					profile,
					this.identityLibraries,
					this.loadingFriendIds,
					this.secondLibraries
				)
			])
		)
	);

	isLoadingAnySelectedFriend = $derived(
		this.selectedProfiles.some(
			(profile) =>
				profile.identities.some((id) => Boolean(this.loadingFriendIds[identityKey(id)])) ||
				Boolean(this.loadingSecondOwners[profileOwner(profile) ?? ''])
		)
	);

	selectedFriendNotices = $derived<FriendNotice[]>(
		buildFriendNotices(this.selectedProfiles, this.friendStatuses, this.friendNotices)
	);

	/** Replaces the friends one store returned and rebuilds the combined list. */
	setStoreFriends(store: AccountStore, profiles: FriendProfile[]): void {
		this.incoming = { ...this.incoming, [store]: profiles };
		this.rebuild();
		if (store === 'steam') void this.refreshSavedSteamFriends();
	}

	/** Reads which Steam friends have games saved in this browser, so they no longer show as private. */
	async refreshSavedSteamFriends(): Promise<void> {
		const reader = currentSteamReader();
		const ids = reader ? await savedFriendIds(reader) : [];
		if (reader !== currentSteamReader()) return;
		const next = new Set(ids);
		if (
			next.size === this.savedSteamFriends.size &&
			ids.every((id) => this.savedSteamFriends.has(id))
		) {
			return;
		}
		this.savedSteamFriends = next;
		this.rebuild();
	}

	/**
	 * Leaves the player's own second accounts out of the friend list: their main account is often
	 * friends with them, and they already count as the player's games.
	 */
	setOwnAccounts(identityKeys: string[]): void {
		const next = new Set(identityKeys);
		if (next.size === this.ownAccounts.size && [...next].every((key) => this.ownAccounts.has(key)))
			return;
		this.ownAccounts = next;
		this.rebuild();
	}

	private rebuild(): void {
		const incoming = [...this.incoming.steam, ...this.incoming.epic]
			.filter((profile) => !profile.identities.some((id) => this.ownAccounts.has(identityKey(id))))
			.map((profile) => this.withSavedGamesReadable(profile));
		// Links made by hand; accounts that are no longer loaded are skipped when combining.
		const restoredGroups = loadLocalState().mergedFriendGroups;
		// Keep the party picked so far as providers arrive and reload.
		this.friends = keepSelection(this.friends, combineFriendProfiles(restoredGroups, incoming));
		for (const profile of this.friends) {
			if (profile.selected) void this.ensureFriendLibrariesLoaded(profile);
		}
	}

	private withSavedGamesReadable(profile: FriendProfile): FriendProfile {
		if (!profile.identities.some((id) => id.isPrivate && this.isSavedSteamFriend(id)))
			return profile;
		return {
			...profile,
			identities: profile.identities.map((id) =>
				id.isPrivate && this.isSavedSteamFriend(id) ? { ...id, isPrivate: false } : id
			)
		};
	}

	private isSavedSteamFriend(identity: IdentityRef): boolean {
		return identity.platform === 'steam' && this.savedSteamFriends.has(identity.accountId);
	}

	hasStoreFriends(store: AccountStore): boolean {
		return this.incoming[store].length > 0;
	}

	/** Drops the loaded friend libraries, of one store or of all, so they load again. */
	forgetLibraries(store?: AccountStore): void {
		if (!store) {
			this.identityLibraries = {};
			this.secondLibraries = {};
			this.friendNotices = {};
			return;
		}
		this.identityLibraries = Object.fromEntries(
			Object.entries(this.identityLibraries).filter(([key]) => !key.startsWith(`${store}:`))
		);
	}

	/** Loads the Steam libraries of the party again, after a read saved new friends' games. */
	async reloadSteamLibraries(): Promise<void> {
		await queryClient.invalidateQueries({ queryKey: ['steam', 'friend-library'] });
		this.forgetLibraries('steam');
		await this.refreshSavedSteamFriends();
		for (const profile of this.selectedProfiles) void this.ensureFriendLibrariesLoaded(profile);
	}

	toggleFriend(profileId: string): void {
		let selectedProfile: FriendProfile | null = null;
		this.friends = this.friends.map((profile) => {
			if (profile.profileId !== profileId) return profile;
			const next = { ...profile, selected: !profile.selected };
			if (next.selected) selectedProfile = next;
			return next;
		});

		if (selectedProfile) {
			void this.ensureFriendLibrariesLoaded(selectedProfile);
		}
	}

	clearSelectedFriends(): void {
		this.friends = this.friends.map((profile) =>
			profile.selected ? { ...profile, selected: false } : profile
		);
	}

	async ensureFriendLibrariesLoaded(profile: FriendProfile): Promise<void> {
		const owner = profileOwner(profile);
		await Promise.all([
			...profile.identities.map((identity) => this.loadIdentityLibrary(identity)),
			owner && sessionStore.user ? this.loadSecondLibraries(owner) : Promise.resolve()
		]);
	}

	/** The games of a QuickCoop friend's second accounts; without them their main games still count. */
	private async loadSecondLibraries(userId: string): Promise<void> {
		if (userId in this.secondLibraries || this.loadingSecondOwners[userId]) return;
		this.loadingSecondOwners = { ...this.loadingSecondOwners, [userId]: true };
		try {
			const res = await queryClient.fetchQuery({
				queryKey: queryKeys.friendSecondAccounts(userId),
				queryFn: () => apiClient.friendSecondAccounts(userId),
				staleTime: 10 * 60_000
			});
			this.secondLibraries = {
				...this.secondLibraries,
				[userId]: {
					...(res.steam.length > 0 ? { steam: toLibrarySnapshot(res.steam) } : {}),
					...(res.epic.length > 0 ? { epic: toLibrarySnapshot(res.epic) } : {})
				}
			};
		} catch {
			this.secondLibraries = { ...this.secondLibraries, [userId]: {} };
		} finally {
			this.loadingSecondOwners = without(this.loadingSecondOwners, userId);
		}
	}

	private async loadIdentityLibrary(identity: IdentityRef): Promise<void> {
		const key = identityKey(identity);
		if (this.identityLibraries[key] || this.loadingFriendIds[key]) return;
		const request = libraryRequest(identity);
		if (!request) return;

		this.loadingFriendIds = { ...this.loadingFriendIds, [key]: true };
		try {
			const res = await queryClient.fetchQuery({
				queryKey: request.queryKey,
				queryFn: request.fetch,
				staleTime: 10 * 60_000
			});
			const snapshot = toLibrarySnapshot(res.games);
			if (res.isPrivate) {
				snapshot.isPrivate = true;
				this.markIdentityPrivate(key);
			}
			if (this.friendNotices[key]) this.friendNotices = without(this.friendNotices, key);
			this.identityLibraries = { ...this.identityLibraries, [key]: snapshot };
		} catch (err: unknown) {
			const message =
				request.unauthorizedError && err instanceof ApiError && err.status === 401
					? request.unauthorizedError
					: err instanceof Error
						? err.message
						: request.fallbackError;
			this.friendNotices = { ...this.friendNotices, [key]: message };
		} finally {
			this.loadingFriendIds = without(this.loadingFriendIds, key);
		}
	}

	private markIdentityPrivate(targetKey: string): void {
		this.friends = this.friends.map((profile) => {
			if (!profile.identities.some((id) => identityKey(id) === targetKey)) return profile;
			return {
				...profile,
				identities: profile.identities.map((id) =>
					identityKey(id) === targetKey ? { ...id, isPrivate: true } : id
				)
			};
		});
	}

	/** Links the accounts of the source friends to the target friend, so they count as one player. */
	linkAccounts(targetProfileId: string, sourceProfileIds: string[]): boolean {
		const result = linkFriendProfiles(this.friends, targetProfileId, sourceProfileIds);
		if (!result.ok) {
			if (result.reason) {
				this.mergeNotice = { text: translateApiError(result.code, result.reason), done: false };
			}
			return false;
		}
		this.friends = result.friends;
		this.persistMergedGroups();
		const mergedName = getProfileDisplayName(result.merged);
		this.mergeNotice = {
			text:
				result.linked === 1
					? m.store_linked_one({ name: mergedName })
					: m.store_linked_many({ count: result.linked, name: mergedName }),
			done: true
		};
		if (result.merged.selected) void this.ensureFriendLibrariesLoaded(result.merged);
		return true;
	}

	/** Splits one account the player linked by hand back into its own friend. */
	unlinkAccount(profileId: string, accountKey: string): void {
		const result = unlinkFriendAccount(this.friends, profileId, accountKey);
		if (!result) return;
		this.friends = result.friends;
		this.persistMergedGroups();
		this.mergeNotice = {
			text: m.store_unlinked({
				account: result.account.displayName,
				name: getProfileDisplayName(result.kept)
			}),
			done: true
		};
	}

	clearMergeNotice(): void {
		this.mergeNotice = null;
	}

	private persistMergedGroups(): void {
		// Account links are rebuilt from QuickCoop accounts on every load; only manual links are kept.
		const mergedFriendGroups: MergedFriendGroup[] = this.friends
			.filter((profile) => hasLocalLinks(profile))
			.map((profile) => ({ profileId: profile.profileId, identities: profile.identities }));
		saveLocalState({ mergedFriendGroups });
	}
}

export const friendsStore = new FriendsStore();
