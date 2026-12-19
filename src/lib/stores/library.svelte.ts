import { browser } from '$app/environment';
import { apiClient, type LibraryLoadProgress } from '$lib/api-client';
import { errorMessage } from '$lib/api-errors';
import { singleAccountProfile } from '$lib/domain/friends';
import { dedupeGameCards, toImportedGameCard } from '$lib/domain/matching';
import { getTopPlayedTags } from '$lib/domain/recommendations';
import { STORE_IDS, type StoreId } from '$lib/platforms';
import * as m from '$lib/paraglide/messages.js';
import { queryClient, queryKeys, reactiveQuery } from '$lib/query-client.svelte';
import { gameVisibilityStore } from '$lib/stores/game-visibility.svelte';
import { secondAccountsStore } from '$lib/stores/second-accounts.svelte';
import { savedSteamRead, steamAccountReader, type SavedSteamRead } from '$lib/steam-read-cache';
import { sessionStore } from '$lib/stores/session.svelte';
import type { FriendProfile, GameCard } from '$lib/types';

const NEW_GAMES_NOTICE_THRESHOLD = 5;

function perStore<T>(value: () => T): Record<StoreId, T> {
	return Object.fromEntries(STORE_IDS.map((store) => [store, value()])) as Record<StoreId, T>;
}

function isCounted(game: GameCard): boolean {
	return gameVisibilityStore.isVisible(game);
}

function browserSteamRead(steamId: string): Promise<SavedSteamRead | null> {
	if (sessionStore.user) return Promise.resolve(null);
	return savedSteamRead(steamAccountReader(steamId));
}

class LibraryStore {
	private steamId = $derived(sessionStore.localReady ? sessionStore.steamId : null);
	private epicAccountId = $derived(
		sessionStore.localReady && sessionStore.hydrated ? sessionStore.epicAccountId : null
	);
	private hasGamePass = $derived(sessionStore.localReady && sessionStore.hasGamePass);

	progress = $state<Record<StoreId, LibraryLoadProgress | null>>(perStore(() => null));

	#steamLibraryQuery = reactiveQuery(() => {
		const steamId = this.steamId;
		return {
			queryKey: queryKeys.steamLibrary(steamId ?? ''),
			queryFn: async () => {
				const id = steamId ?? '';
				try {
					const res = await apiClient.steamLibrary(id, {
						onProgress: (p) => {
							if (this.steamId === id) this.progress.steam = p;
						}
					});
					if (!res.isPrivate) return res;
					// Steam hides these games from QuickCoop but showed them to the player's own access.
					const saved = await browserSteamRead(id);
					return saved?.games ? { ...res, isPrivate: false, games: saved.games } : res;
				} finally {
					if (this.steamId === id) this.progress.steam = null;
				}
			},
			staleTime: 10 * 60_000,
			enabled: browser && Boolean(steamId)
		};
	});

	#steamFriendsQuery = reactiveQuery(() => {
		const steamId = this.steamId;
		return {
			queryKey: queryKeys.steamFriends(steamId ?? ''),
			queryFn: async () => {
				const id = steamId ?? '';
				const res = await apiClient.steamFriends(id);
				if (!res.isPrivate) return res;
				const saved = await browserSteamRead(id);
				return saved?.friends ? { isPrivate: false, friends: saved.friends } : res;
			},
			staleTime: 10 * 60_000,
			enabled: browser && Boolean(steamId)
		};
	});

	#epicLibraryQuery = reactiveQuery(() => {
		const epicAccountId = this.epicAccountId;
		return {
			queryKey: queryKeys.epicLibrary(epicAccountId ?? ''),
			queryFn: async () => {
				const id = epicAccountId ?? '';
				try {
					return await apiClient.epicLibrary({
						onProgress: (p) => {
							if (this.epicAccountId === id) this.progress.epic = p;
						}
					});
				} finally {
					if (this.epicAccountId === id) this.progress.epic = null;
				}
			},
			staleTime: 10 * 60_000,
			enabled: browser && Boolean(epicAccountId)
		};
	});

	#epicFriendsQuery = reactiveQuery(() => {
		const epicAccountId = this.epicAccountId;
		return {
			queryKey: queryKeys.epicFriends(epicAccountId ?? ''),
			queryFn: () => apiClient.epicFriends(),
			staleTime: 10 * 60_000,
			enabled: browser && Boolean(epicAccountId)
		};
	});

	#gamePassQuery = reactiveQuery(() => ({
		queryKey: queryKeys.gamepass,
		queryFn: () => apiClient.gamePassCatalog(),
		staleTime: 30 * 60_000,
		enabled: browser && this.hasGamePass
	}));

	games = $derived<Record<StoreId, GameCard[]>>({
		steam: this.steamId ? (this.#steamLibraryQuery.current.data?.games ?? []) : [],
		epic:
			this.epicAccountId && this.#epicLibraryQuery.current.data?.synced
				? this.#epicLibraryQuery.current.data.games
				: [],
		xbox: this.hasGamePass ? (this.#gamePassQuery.current.data?.games ?? []) : []
	});

	ownSteamPrivate = $derived(
		Boolean(this.steamId && this.#steamLibraryQuery.current.data?.isPrivate)
	);
	ownSteamFriendsPrivate = $derived(
		Boolean(this.steamId && this.#steamFriendsQuery.current.data?.isPrivate)
	);
	epicFriendsNeedResync = $derived(
		Boolean(
			this.epicAccountId &&
			this.#epicFriendsQuery.current.data?.synced &&
			!this.#epicFriendsQuery.current.data.friendsSynced
		)
	);

	steamFriends = $derived<FriendProfile[]>(
		this.steamId
			? (this.#steamFriendsQuery.current.data?.friends ?? []).map((friend) =>
					singleAccountProfile({
						platform: 'steam',
						accountId: friend.steamId,
						displayName: friend.name,
						avatar: friend.avatar,
						isPrivate: friend.isPrivate,
						qcoopUserId: friend.qcoopUserId ?? null,
						qcoopUsername: friend.qcoopUsername ?? null
					})
				)
			: []
	);

	epicFriends = $derived<FriendProfile[]>(
		this.epicAccountId
			? (this.#epicFriendsQuery.current.data?.synced
					? this.#epicFriendsQuery.current.data.friends
					: []
				).map((friend) =>
					singleAccountProfile({
						platform: 'epic',
						accountId: friend.accountId,
						displayName: friend.displayName,
						avatar: null,
						qcoopUserId: friend.qcoopUserId,
						qcoopUsername: friend.qcoopUsername
					})
				)
			: []
	);

	importedGameCards = $derived(
		sessionStore.importedGames.map(toImportedGameCard).filter(isCounted)
	);

	ownedGames = $derived<Record<StoreId, GameCard[]>>({
		steam: [...this.games.steam, ...secondAccountsStore.games.steam].filter(isCounted),
		epic: [...this.games.epic, ...secondAccountsStore.games.epic].filter(isCounted),
		xbox: this.games.xbox.filter(isCounted)
	});

	allUserGames = $derived(
		dedupeGameCards([
			...this.ownedGames.steam,
			...this.ownedGames.epic,
			...this.ownedGames.xbox,
			...this.importedGameCards
		])
	);

	isAnyLibraryLoading = $derived(
		Boolean(
			(this.steamId && this.#steamLibraryQuery.current.isLoading) ||
			(this.epicAccountId && this.#epicLibraryQuery.current.isLoading) ||
			(this.hasGamePass && this.#gamePassQuery.current.isLoading) ||
			secondAccountsStore.isLoadingGames ||
			(!sessionStore.hydrated && sessionStore.epicAccountId)
		)
	);

	loadingLibraries = $derived(this.isAnyLibraryLoading && this.allUserGames.length === 0);

	isAnyFriendsLoading = $derived(
		Boolean(
			(this.steamId && this.#steamFriendsQuery.current.isLoading) ||
			(this.epicAccountId && this.#epicFriendsQuery.current.isLoading) ||
			(!sessionStore.hydrated && sessionStore.epicAccountId)
		)
	);

	loadError = $derived(
		(this.steamId && this.#steamLibraryQuery.current.error
			? errorMessage(this.#steamLibraryQuery.current.error, m.store_err_steam_library())
			: null) ??
			(this.epicAccountId && this.#epicLibraryQuery.current.error
				? errorMessage(this.#epicLibraryQuery.current.error, m.store_err_epic_library())
				: null) ??
			(this.hasGamePass && this.#gamePassQuery.current.error
				? errorMessage(this.#gamePassQuery.current.error, m.store_err_gamepass())
				: null) ??
			(this.steamId && this.#steamFriendsQuery.current.error
				? errorMessage(this.#steamFriendsQuery.current.error, m.store_err_steam_friends())
				: null) ??
			(this.epicAccountId && this.#epicFriendsQuery.current.error
				? errorMessage(this.#epicFriendsQuery.current.error, m.store_err_epic_friends())
				: null)
	);

	indexingNotice = $derived.by<LibraryLoadProgress | null>(() => {
		let newGames = 0;
		let batchSize = 0;
		for (const [store, fetching] of [
			['steam', Boolean(this.steamId && this.#steamLibraryQuery.current.isFetching)],
			['epic', Boolean(this.epicAccountId && this.#epicLibraryQuery.current.isFetching)]
		] as const) {
			const progress = this.progress[store];
			if (!fetching || !progress) continue;
			newGames += progress.newGames;
			batchSize += progress.batchSize;
		}
		return newGames >= NEW_GAMES_NOTICE_THRESHOLD ? { newGames, batchSize } : null;
	});

	private recommendationsReady = $derived(
		!this.isAnyLibraryLoading && sessionStore.canBeginMatching
	);
	private recommendationTags = $derived(
		this.recommendationsReady ? getTopPlayedTags(this.allUserGames, 6) : []
	);

	#recommendationsQuery = reactiveQuery(() => {
		const tags = this.recommendationTags;
		return {
			queryKey: queryKeys.recommendations(tags),
			queryFn: () => apiClient.catalogRecommendations(tags),
			staleTime: 10 * 60_000,
			enabled: browser && this.recommendationsReady
		};
	});

	catalogCandidates = $derived(
		sessionStore.canBeginMatching ? (this.#recommendationsQuery.current.data?.candidates ?? []) : []
	);
	loadingRecommendations = $derived(
		this.recommendationsReady && this.#recommendationsQuery.current.isLoading
	);

	constructor() {
		sessionStore.registerLogoutCleanup(() => {
			this.progress = perStore(() => null);
			queryClient.removeQueries({ queryKey: ['steam'] });
			queryClient.removeQueries({ queryKey: ['epic'] });
			queryClient.removeQueries({ queryKey: ['catalog', 'recommendations'] });
		});
	}

	async reloadAll(): Promise<void> {
		this.progress = perStore(() => null);
		await Promise.all([
			queryClient.invalidateQueries({ queryKey: ['steam'] }),
			queryClient.invalidateQueries({ queryKey: ['epic'] }),
			queryClient.invalidateQueries({ queryKey: queryKeys.gamepass }),
			queryClient.invalidateQueries({ queryKey: ['catalog', 'recommendations'] })
		]);
	}
}

export const libraryStore = new LibraryStore();
