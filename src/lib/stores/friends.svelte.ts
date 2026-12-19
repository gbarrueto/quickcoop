import { browser } from '$app/environment';
import { SvelteSet } from 'svelte/reactivity';
import { apiClient, ApiError } from '$lib/api-client';
import { errorMessage, translateErrorCode } from '$lib/api-errors';
import { savedFriendGames, savedFriendIds, steamReader } from '$lib/steam-read-cache';
import {
	buildFriendNotices,
	getProfileDisplayName,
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
import * as m from '$lib/paraglide/messages.js';
import { queryClient, queryKeys, reactiveQueries, reactiveQuery } from '$lib/query-client.svelte';
import { libraryStore } from '$lib/stores/library.svelte';
import { secondAccountsStore } from '$lib/stores/second-accounts.svelte';
import { sessionStore } from '$lib/stores/session.svelte';
import type { FriendLibrarySnapshot, FriendProfile, IdentityRef } from '$lib/types';

type LibraryResponse = { games: Array<{ appId: number; name: string }>; isPrivate?: boolean };

type LibraryRequest = {
	key: string;
	queryKey: readonly unknown[];
	fetch: () => Promise<LibraryResponse>;
	fallbackError: string;
	unauthorizedError?: string;
};

function currentSteamReader(): string | null {
	return steamReader(sessionStore.user?.id ?? null, sessionStore.steamId);
}

function libraryRequest(identity: IdentityRef): LibraryRequest | null {
	if (identity.platform === 'steam') {
		return {
			key: identityKey(identity),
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
			key: identityKey(identity),
			queryKey: queryKeys.epicFriendLibrary(userId),
			fetch: () => apiClient.epicFriendLibrary(userId),
			fallbackError: m.store_err_epic_friend_library(),
			unauthorizedError: m.store_err_epic_sync_first()
		};
	}
	return null;
}

function withSavedGamesReadable(profile: FriendProfile, savedIds: Set<string>): FriendProfile {
	const hasReadable = profile.identities.some(
		(id) => id.platform === 'steam' && id.isPrivate && savedIds.has(id.accountId)
	);
	if (!hasReadable) return profile;
	return {
		...profile,
		identities: profile.identities.map((id) =>
			id.platform === 'steam' && id.isPrivate && savedIds.has(id.accountId)
				? { ...id, isPrivate: false }
				: id
		)
	};
}

class FriendsStore {
	private mergedGroups = $state<MergedFriendGroup[]>(
		browser ? loadLocalState().mergedFriendGroups : []
	);
	private selectedProfileIds = $state<Set<string>>(new Set());
	private selectedAccountKeys = $state<Set<string>>(new Set());
	/** The outcome of the last link or unlink; `done` when it went through. */
	mergeNotice = $state<{ text: string; done: boolean } | null>(null);

	#savedFriendsQuery = reactiveQuery<string[]>(() => {
		const reader = currentSteamReader();
		return {
			queryKey: ['steam', 'saved-friends', reader ?? ''],
			queryFn: () => (reader ? savedFriendIds(reader) : Promise.resolve([])),
			staleTime: Infinity,
			enabled: browser && Boolean(reader)
		};
	});

	private savedSteamFriendIds = $derived(
		new Set(currentSteamReader() ? (this.#savedFriendsQuery.current.data ?? []) : [])
	);

	private baseFriends = $derived.by<FriendProfile[]>(() => {
		const ownKeys = new Set(
			secondAccountsStore.accounts.map((a) =>
				identityKey({ platform: a.store, accountId: a.accountId })
			)
		);
		const savedIds = this.savedSteamFriendIds;
		const incoming = [...libraryStore.steamFriends, ...libraryStore.epicFriends]
			.filter((profile) => !profile.identities.some((id) => ownKeys.has(identityKey(id))))
			.map((profile) => withSavedGamesReadable(profile, savedIds));
		return combineFriendProfiles(this.mergedGroups, incoming).map((profile) => ({
			...profile,
			selected:
				this.selectedProfileIds.has(profile.profileId) ||
				profile.identities.some((id) => this.selectedAccountKeys.has(identityKey(id)))
		}));
	});

	private selectedBaseProfiles = $derived(this.baseFriends.filter((friend) => friend.selected));

	private selectedRequests = $derived.by<LibraryRequest[]>(() => {
		const seen = new Set<string>();
		const requests: LibraryRequest[] = [];
		for (const profile of this.selectedBaseProfiles) {
			for (const identity of profile.identities) {
				const request = libraryRequest(identity);
				if (!request || seen.has(request.key)) continue;
				seen.add(request.key);
				requests.push(request);
			}
		}
		return requests;
	});

	/** Identities whose last library read came back private, also after they are deselected. */
	private privateKeys = new SvelteSet<string>();

	#identityQueries = reactiveQueries<LibraryResponse>(() =>
		this.selectedRequests.map((req) => ({
			queryKey: req.queryKey,
			queryFn: async () => {
				const data = await req.fetch();
				if (data.isPrivate) this.privateKeys.add(req.key);
				else this.privateKeys.delete(req.key);
				return data;
			},
			staleTime: 10 * 60_000,
			enabled: browser
		}))
	);

	private selectedOwnerIds = $derived.by<string[]>(() => {
		if (!sessionStore.user) return [];
		const seen = new Set<string>();
		for (const profile of this.selectedBaseProfiles) {
			const owner = profileOwner(profile);
			if (owner) seen.add(owner);
		}
		return [...seen];
	});

	#secondQueries = reactiveQueries<Record<'steam' | 'epic', FriendLibrarySnapshot | undefined>>(
		() =>
			this.selectedOwnerIds.map((userId) => ({
				queryKey: queryKeys.friendSecondAccounts(userId),
				queryFn: async () => {
					const res = await apiClient.friendSecondAccounts(userId);
					return {
						steam: res.steam.length > 0 ? toLibrarySnapshot(res.steam) : undefined,
						epic: res.epic.length > 0 ? toLibrarySnapshot(res.epic) : undefined
					};
				},
				staleTime: 10 * 60_000,
				enabled: browser
			}))
	);

	identityLibraries = $derived.by<Record<string, FriendLibrarySnapshot>>(() => {
		const requests = this.selectedRequests;
		const results = this.#identityQueries.current;
		const map: Record<string, FriendLibrarySnapshot> = {};
		requests.forEach((req, i) => {
			const data = results[i]?.data;
			if (!data) return;
			const snapshot = toLibrarySnapshot(data.games);
			if (data.isPrivate) snapshot.isPrivate = true;
			map[req.key] = snapshot;
		});
		return map;
	});

	private loadingFriendIds = $derived.by<Record<string, boolean>>(() => {
		const requests = this.selectedRequests;
		const results = this.#identityQueries.current;
		const map: Record<string, boolean> = {};
		requests.forEach((req, i) => {
			if (results[i]?.isLoading) map[req.key] = true;
		});
		return map;
	});

	private friendNotices = $derived.by<Record<string, string>>(() => {
		const requests = this.selectedRequests;
		const results = this.#identityQueries.current;
		const map: Record<string, string> = {};
		requests.forEach((req, i) => {
			const error = results[i]?.error;
			if (!error) return;
			map[req.key] =
				req.unauthorizedError && error instanceof ApiError && error.status === 401
					? req.unauthorizedError
					: errorMessage(error, req.fallbackError);
		});
		return map;
	});

	secondLibraries = $derived.by<SecondLibraries>(() => {
		const ids = this.selectedOwnerIds;
		const results = this.#secondQueries.current;
		const map: SecondLibraries = {};
		ids.forEach((userId, i) => {
			const res = results[i];
			if (res?.data) {
				map[userId] = {
					...(res.data.steam ? { steam: res.data.steam } : {}),
					...(res.data.epic ? { epic: res.data.epic } : {})
				};
			} else if (res?.isError) {
				map[userId] = {};
			}
		});
		return map;
	});

	private loadingSecondOwners = $derived.by<Record<string, boolean>>(() => {
		const ids = this.selectedOwnerIds;
		const results = this.#secondQueries.current;
		const map: Record<string, boolean> = {};
		ids.forEach((userId, i) => {
			if (results[i]?.isLoading) map[userId] = true;
		});
		return map;
	});

	friends = $derived.by<FriendProfile[]>(() => {
		const privateKeys = this.privateKeys;
		if (privateKeys.size === 0) return this.baseFriends;
		return this.baseFriends.map((profile) =>
			profile.identities.some((id) => privateKeys.has(identityKey(id)))
				? {
						...profile,
						identities: profile.identities.map((id) =>
							privateKeys.has(identityKey(id)) ? { ...id, isPrivate: true } : id
						)
					}
				: profile
		);
	});

	selectedProfiles = $derived(this.friends.filter((friend) => friend.selected));

	selectedLibrarySets = $derived(
		buildSelectedLibrarySets(this.selectedProfiles, this.identityLibraries, this.secondLibraries)
	);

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

	constructor() {
		sessionStore.registerLogoutCleanup(() => {
			this.mergedGroups = [];
			this.selectedProfileIds = new Set();
			this.selectedAccountKeys = new Set();
			this.mergeNotice = null;
			this.privateKeys.clear();
			queryClient.removeQueries({ queryKey: ['second-accounts', 'of'] });
			queryClient.removeQueries({ queryKey: ['steam', 'friend-library'] });
			queryClient.removeQueries({ queryKey: ['epic', 'friend-library'] });
			queryClient.removeQueries({ queryKey: ['steam', 'saved-friends'] });
		});
	}

	private syncSelection(friends: FriendProfile[]): void {
		const profileIds = new Set<string>();
		const accountKeys = new Set<string>();
		for (const profile of friends) {
			if (!profile.selected) continue;
			profileIds.add(profile.profileId);
			for (const id of profile.identities) accountKeys.add(identityKey(id));
		}
		this.selectedProfileIds = profileIds;
		this.selectedAccountKeys = accountKeys;
	}

	toggleFriend(profileId: string): void {
		this.syncSelection(
			this.baseFriends.map((profile) =>
				profile.profileId === profileId ? { ...profile, selected: !profile.selected } : profile
			)
		);
	}

	clearSelectedFriends(): void {
		this.selectedProfileIds = new Set();
		this.selectedAccountKeys = new Set();
	}

	/** Links the accounts of the source friends to the target friend, so they count as one player. */
	linkAccounts(targetProfileId: string, sourceProfileIds: string[]): boolean {
		const result = linkFriendProfiles(this.friends, targetProfileId, sourceProfileIds);
		if (!result.ok) {
			const text = translateErrorCode(result.code);
			if (text) this.mergeNotice = { text, done: false };
			return false;
		}
		this.syncSelection(result.friends);
		this.persistMergedGroups(result.friends);
		const mergedName = getProfileDisplayName(result.merged);
		this.mergeNotice = {
			text:
				result.linked === 1
					? m.store_linked_one({ name: mergedName })
					: m.store_linked_many({ count: result.linked, name: mergedName }),
			done: true
		};
		return true;
	}

	/** Splits one account the player linked by hand back into its own friend. */
	unlinkAccount(profileId: string, accountKey: string): void {
		const result = unlinkFriendAccount(this.friends, profileId, accountKey);
		if (!result) return;
		this.syncSelection(result.friends);
		this.persistMergedGroups(result.friends);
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

	private persistMergedGroups(friends: FriendProfile[]): void {
		// Account links are rebuilt from QuickCoop accounts on every load; only manual links are kept.
		const mergedFriendGroups: MergedFriendGroup[] = friends
			.filter((profile) => hasLocalLinks(profile))
			.map((profile) => ({ profileId: profile.profileId, identities: profile.identities }));
		this.mergedGroups = mergedFriendGroups;
		saveLocalState({ mergedFriendGroups });
	}
}

export const friendsStore = new FriendsStore();
