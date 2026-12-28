import { browser } from '$app/environment';
import { SvelteSet } from 'svelte/reactivity';
import { api, ApiError, steamLibrary, unwrap } from '$lib/api-client';
import { errorMessage, translateErrorCode } from '$lib/api-errors';
import { savedSteamRead, steamReader, type SavedSteamRead } from '$lib/steam-read-cache';
import {
	buildFriendNotices,
	getProfileDisplayName,
	linkFriendProfiles,
	unlinkFriendAccount,
	type FriendNotice
} from '$lib/domain/friends';
import { loadLocalState, saveLocalState, type MergedFriendGroup } from '$lib/domain/local-state';
import {
	combineFriendProfiles,
	getFriendStatus,
	hasLocalLinks,
	identityKey,
	isIdentityReadable,
	profileOwner,
	toLibrarySnapshot,
	type FriendStatus,
	type SecondLibraries
} from '$lib/domain/matching';
import * as m from '$lib/paraglide/messages.js';
import {
	mapQueryResults,
	queryClient,
	reactiveQueries,
	reactiveQuery
} from '$lib/query-client.svelte';
import { libraryStore } from '$lib/stores/library.svelte';
import { secondAccountsStore } from '$lib/stores/second-accounts.svelte';
import { sessionStore } from '$lib/stores/session.svelte';
import type { FriendLibrarySnapshot, FriendProfile, GameCard, IdentityRef } from '$lib/types';

type LibraryResponse = {
	games: Array<{ appId: number; name: string }>;
	/** Lent by the account's Steam family, without their owner. */
	borrowed?: Array<{ appId: number; name: string }>;
	isPrivate?: boolean;
};

type LibraryRequest = {
	key: string;
	queryKey: readonly unknown[];
	fetch: () => Promise<LibraryResponse>;
	fallbackError: string;
	unauthorizedError?: string;
};

const savedReadKey = (reader: string) => ['steam', 'saved-friends', reader] as const;

function currentSteamReader(): string | null {
	return steamReader(sessionStore.user?.id ?? null, sessionStore.steamId);
}

async function fetchSavedFriendGames(
	reader: string,
	friendSteamId: string
): Promise<{ games: Array<{ appId: number; name: string }> } | null> {
	const saved = await queryClient.fetchQuery({
		queryKey: savedReadKey(reader),
		queryFn: () => savedSteamRead(reader),
		staleTime: Infinity
	});
	const games = saved?.friendGames[friendSteamId];
	return games ? { games } : null;
}

function libraryRequest(identity: IdentityRef): LibraryRequest | null {
	if (identity.platform === 'steam') {
		return {
			key: identityKey(identity),
			queryKey: ['steam', 'friend-library', identity.accountId],
			fetch: async () => {
				const reader = currentSteamReader();
				// Steam hides these games from QuickCoop, or QuickCoop cannot tell the two are friends,
				// but Steam showed them to the player's own access.
				const saved = () =>
					reader ? fetchSavedFriendGames(reader, identity.accountId) : Promise.resolve(null);
				try {
					const res = await steamLibrary(identity.accountId, { enrich: false });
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
			queryKey: ['epic', 'friend-library', userId],
			fetch: () =>
				unwrap(
					api.epic['friend-library'][':userId'].$get({
						param: { userId: encodeURIComponent(userId) }
					})
				),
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
	private selectedAccountKeys = $state<Set<string>>(new Set());
	/** The outcome of the last link or unlink; `done` when it went through. */
	mergeNotice = $state<{ text: string; done: boolean } | null>(null);

	#savedFriendsQuery = reactiveQuery<SavedSteamRead | null>(() => {
		const reader = currentSteamReader();
		return {
			queryKey: savedReadKey(reader ?? ''),
			queryFn: () => (reader ? savedSteamRead(reader) : Promise.resolve(null)),
			staleTime: Infinity,
			enabled: browser && Boolean(reader)
		};
	});

	private savedSteamFriendIds = $derived(
		new Set(
			currentSteamReader()
				? Object.keys(this.#savedFriendsQuery.current.data?.friendGames ?? {})
				: []
		)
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
			selected: profile.identities.some((id) => this.selectedAccountKeys.has(identityKey(id)))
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

	selectedOwnerIds = $derived.by<string[]>(() => {
		if (!sessionStore.user) return [];
		const seen = new Set<string>();
		for (const profile of this.selectedBaseProfiles) {
			const owner = profileOwner(profile);
			if (owner) seen.add(owner);
		}
		return [...seen];
	});

	#secondQueries = reactiveQueries<
		Record<'steam' | 'steamFamily' | 'epic', FriendLibrarySnapshot | undefined>
	>(() =>
		this.selectedOwnerIds.map((userId) => ({
			queryKey: ['second-accounts', 'of', userId],
			queryFn: async () => {
				const res = await unwrap(
					api['secondary-accounts'].of[':userId'].$get({
						param: { userId: encodeURIComponent(userId) }
					})
				);
				return {
					steam: res.steam.length > 0 ? toLibrarySnapshot(res.steam) : undefined,
					steamFamily: res.steamFamily.length > 0 ? toLibrarySnapshot(res.steamFamily) : undefined,
					epic: res.epic.length > 0 ? toLibrarySnapshot(res.epic) : undefined
				};
			},
			staleTime: 10 * 60_000,
			enabled: browser
		}))
	);

	identityLibraries = $derived<Record<string, FriendLibrarySnapshot>>(
		mapQueryResults(
			this.selectedRequests,
			this.#identityQueries.current,
			(req) => req.key,
			(res) => {
				if (!res.data) return undefined;
				const snapshot = toLibrarySnapshot(res.data.games);
				if (res.data.isPrivate) snapshot.isPrivate = true;
				return snapshot;
			}
		)
	);

	/** Steam app ids in the libraries of the selected friends that can be read. */
	selectedSteamAppIds = $derived.by<number[]>(() => {
		const ids = new Set<number>();
		const add = (library?: FriendLibrarySnapshot) => {
			for (const id of library?.appIds ?? []) ids.add(id);
		};
		for (const [key, library] of Object.entries(this.identityLibraries)) {
			if (key.startsWith('steam:')) add(library);
		}
		for (const second of Object.values(this.secondLibraries)) {
			add(second.steam);
			add(second.steamFamily);
		}
		return [...ids].toSorted((a, b) => a - b);
	});

	/** The selected friends' games that came with store details, which Steam libraries lack. */
	selectedDetailedGames = $derived(
		this.#identityQueries.current.flatMap((res) =>
			(res.data?.games ?? []).filter((game): game is GameCard => 'price' in game)
		)
	);

	/** What the selected friend's loaded libraries say, with the hours Steam reports. */
	gamesOf(profile: FriendProfile): LibraryResponse['games'] {
		const keys = new Set(profile.identities.map(identityKey));
		return this.#identityQueries.current.flatMap((res, i) =>
			keys.has(this.selectedRequests[i]?.key) ? (res.data?.games ?? []) : []
		);
	}

	/** What the Steam families of the selected friend lent them, from their public libraries. */
	borrowedBy(profile: FriendProfile): FriendLibrarySnapshot {
		const keys = new Set(profile.identities.map(identityKey));
		return toLibrarySnapshot(
			this.#identityQueries.current.flatMap((res, i) =>
				keys.has(this.selectedRequests[i]?.key) ? (res.data?.borrowed ?? []) : []
			)
		);
	}

	/** Readable Steam account ids linked to `profile`, deduplicated. */
	steamIdsOf(profile: FriendProfile): string[] {
		const ids = new Set<string>();
		for (const identity of profile.identities) {
			if (identity.platform === 'steam' && isIdentityReadable(identity, this.identityLibraries)) {
				ids.add(identity.accountId);
			}
		}
		return [...ids];
	}

	private loadingFriendIds = $derived<Record<string, boolean>>(
		mapQueryResults(
			this.selectedRequests,
			this.#identityQueries.current,
			(req) => req.key,
			(res) => (res.isPending ? true : undefined)
		)
	);

	private friendNotices = $derived<Record<string, string>>(
		mapQueryResults(
			this.selectedRequests,
			this.#identityQueries.current,
			(req) => req.key,
			(res, req) => {
				if (!res.error) return undefined;
				return req.unauthorizedError && res.error instanceof ApiError && res.error.status === 401
					? req.unauthorizedError
					: errorMessage(res.error, req.fallbackError);
			}
		)
	);

	secondLibraries = $derived<SecondLibraries>(
		mapQueryResults(
			this.selectedOwnerIds,
			this.#secondQueries.current,
			(userId) => userId,
			(res) => {
				return res.data ?? (res.isError ? {} : undefined);
			}
		)
	);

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
		this.#identityQueries.current.some((res) => res.isPending) ||
			this.#secondQueries.current.some((res) => res.isPending)
	);

	selectedFriendNotices = $derived<FriendNotice[]>(
		buildFriendNotices(this.selectedProfiles, this.friendStatuses, this.friendNotices)
	);

	constructor() {
		sessionStore.registerLogoutCleanup(() => {
			this.mergedGroups = [];
			this.selectedAccountKeys = new Set();
			this.mergeNotice = null;
			this.privateKeys.clear();
		});
	}

	private syncSelection(friends: FriendProfile[]): void {
		const accountKeys = new Set<string>();
		for (const profile of friends) {
			if (!profile.selected) continue;
			for (const id of profile.identities) accountKeys.add(identityKey(id));
		}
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
			.map((profile) => ({
				profileId: profile.profileId,
				// The friend's image can change or be deleted at any time: it always comes from the server.
				identities: profile.identities.map(({ qcoopProfileImage: _, ...identity }) => identity)
			}));
		this.mergedGroups = mergedFriendGroups;
		saveLocalState({ mergedFriendGroups });
	}
}

export const friendsStore = new FriendsStore();
