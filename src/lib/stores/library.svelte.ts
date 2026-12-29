import { browser } from '$app/environment';
import type { QueryObserverResult } from '@tanstack/svelte-query';
import { api, epicLibrary, steamLibrary, unwrap, type LibraryLoadProgress } from '$lib/api-client';
import { errorMessage } from '$lib/api-errors';
import { singleAccountProfile } from '$lib/domain/friends';
import { dedupeGameCards, toImportedGameCard, toLibrarySnapshot } from '$lib/domain/matching';
import { getTopPlayedTags } from '$lib/domain/recommendations';
import type { StoreId } from '$lib/platforms';
import * as m from '$lib/paraglide/messages.js';
import { queryClient, queryKeys, reactiveQuery } from '$lib/query-client.svelte';
import { ownLibraryMeta } from '$lib/query-persistence';
import { gameVisibilityStore } from '$lib/stores/game-visibility.svelte';
import { secondAccountsStore } from '$lib/stores/second-accounts.svelte';
import { savedSteamRead, steamReader, type SavedSteamRead } from '$lib/steam-read-cache';
import { sessionStore } from '$lib/stores/session.svelte';
import type { FriendProfile, GameCard } from '$lib/types';

const NEW_GAMES_NOTICE_THRESHOLD = 5;
const GAMEPASS_KEY = ['gamepass'] as const;

function isCounted(game: GameCard): boolean {
	return gameVisibilityStore.isVisible(game);
}

function browserSteamRead(steamId: string): Promise<SavedSteamRead | null> {
	const reader = sessionStore.user ? null : steamReader(null, steamId);
	return reader ? savedSteamRead(reader) : Promise.resolve(null);
}

type RatedStore = 'steam' | 'epic';

/** At most this many requests in a row, each one looking up a few games. */
const MAX_RATING_ROUNDS = 30;

/** The ratings the catalog lacks for these games, which the server looks up a few at a time. */
function ratingsQuery(provider: RatedStore, games: () => GameCard[]) {
	return reactiveQuery<Record<string, number>>(() => {
		const storeGameIds = [
			...new Set(games().flatMap((game) => (game.rating === null ? [game.storeGameId] : [])))
		].toSorted();
		const queryKey = ['catalog', 'ratings', provider, storeGameIds];
		return {
			queryKey,
			queryFn: async () => {
				let ratings: Record<string, number> = {};
				for (let round = 0; round < MAX_RATING_ROUNDS; round += 1) {
					const res = await unwrap(api.catalog.ratings.$post({ json: { provider, storeGameIds } }));
					ratings = res.ratings;
					if (res.pending === 0) break;
					// What is known so far shows while the rest is looked up.
					queryClient.setQueryData(queryKey, ratings);
				}
				return ratings;
			},
			staleTime: 60 * 60_000,
			retry: false,
			enabled: browser && storeGameIds.length > 0
		};
	});
}

function withRatings(games: GameCard[], ratings: Record<string, number> | undefined): GameCard[] {
	if (!ratings) return games;
	return games.map((game) => {
		const rating = game.rating ?? ratings[game.storeGameId];
		return rating === undefined || rating === game.rating ? game : { ...game, rating };
	});
}

class LibraryStore {
	private steamId = $derived(sessionStore.localReady ? sessionStore.steamId : null);
	private epicAccountId = $derived(
		sessionStore.localReady && sessionStore.hydrated ? sessionStore.epicAccountId : null
	);
	private hasGamePass = $derived(sessionStore.localReady && sessionStore.hasGamePass);

	progress = $state<{ steam: LibraryLoadProgress | null; epic: LibraryLoadProgress | null }>({
		steam: null,
		epic: null
	});

	#steamLibraryQuery = reactiveQuery(() => {
		const steamId = this.steamId;
		return {
			queryKey: queryKeys.steamLibrary(steamId ?? ''),
			queryFn: async () => {
				const id = steamId ?? '';
				try {
					const res = await steamLibrary(id, {
						onProgress: (p) => {
							if (this.steamId === id) this.progress.steam = p;
						}
					});
					if (!res.isPrivate) return res;
					// Steam hides these games from QuickCoop but showed them to the player's own access.
					const saved = await browserSteamRead(id);
					return saved?.games
						? { ...res, isPrivate: false, savedAt: saved.readAt, games: saved.games }
						: res;
				} finally {
					if (this.steamId === id) this.progress.steam = null;
				}
			},
			staleTime: 10 * 60_000,
			enabled: browser && Boolean(steamId),
			meta: steamId ? ownLibraryMeta('steam') : undefined
		};
	});

	#steamFriendsQuery = reactiveQuery(() => {
		const steamId = this.steamId;
		return {
			queryKey: ['steam', 'friends', steamId ?? ''],
			queryFn: async () => {
				const id = steamId ?? '';
				const res = await unwrap(api.steam.friends.$get({ query: { steamId: id } }));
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
			queryKey: ['epic', 'library', epicAccountId ?? ''],
			queryFn: async () => {
				const id = epicAccountId ?? '';
				try {
					return await epicLibrary({
						onProgress: (p) => {
							if (this.epicAccountId === id) this.progress.epic = p;
						}
					});
				} finally {
					if (this.epicAccountId === id) this.progress.epic = null;
				}
			},
			staleTime: 10 * 60_000,
			enabled: browser && Boolean(epicAccountId),
			meta: epicAccountId ? ownLibraryMeta('epic') : undefined
		};
	});

	#epicFriendsQuery = reactiveQuery(() => {
		const epicAccountId = this.epicAccountId;
		return {
			queryKey: ['epic', 'friends', epicAccountId ?? ''],
			queryFn: () => unwrap(api.epic.friends.$get()),
			staleTime: 10 * 60_000,
			enabled: browser && Boolean(epicAccountId)
		};
	});

	#gamePassQuery = reactiveQuery(() => ({
		queryKey: GAMEPASS_KEY,
		queryFn: () => unwrap(api.gamepass.$get()),
		staleTime: 30 * 60_000,
		enabled: browser && this.hasGamePass,
		meta: this.hasGamePass ? ownLibraryMeta('gamepass') : undefined
	}));

	games = $derived<Record<StoreId, GameCard[]>>({
		steam: this.steamId ? (this.#steamLibraryQuery.current.data?.games ?? []) : [],
		epic:
			this.epicAccountId && this.#epicLibraryQuery.current.data?.synced
				? this.#epicLibraryQuery.current.data.games
				: [],
		xbox: this.hasGamePass ? (this.#gamePassQuery.current.data?.games ?? []) : []
	});

	/** Games the player's Steam family lent them, without their owner. A cached read may lack them. */
	borrowedSteamGames = $derived<GameCard[]>(
		this.steamId ? (this.#steamLibraryQuery.current.data?.borrowed ?? []) : []
	);

	ownSteamPrivate = $derived(
		Boolean(this.steamId && this.#steamLibraryQuery.current.data?.isPrivate)
	);
	/** The player's own Steam library from its last load, or null before it loaded. */
	ownSteamRead = $derived.by(() => {
		const query = this.#steamLibraryQuery.current;
		if (!this.steamId || !query.data) return null;
		return {
			/** Steam hides the library from QuickCoop's own reads. */
			hidden: query.data.isPrivate || query.data.savedAt !== null,
			gameCount: query.data.games.length,
			readAt: query.dataUpdatedAt
		};
	});
	/** The first load of a store's library, with nothing to show yet. */
	steamLoading = $derived(Boolean(this.steamId && this.#steamLibraryQuery.current.isLoading));
	epicLoading = $derived(
		Boolean(
			this.epicAccountId
				? this.#epicLibraryQuery.current.isLoading
				: !sessionStore.hydrated && sessionStore.epicAccountId
		)
	);
	/** How many games the last Epic sync saved, or null before the library loaded. */
	epicGameCount = $derived(
		this.epicAccountId ? (this.#epicLibraryQuery.current.data?.gamesCount ?? null) : null
	);
	/** How many friends the last Epic sync saved, or null when it saved no list. */
	epicFriendCount = $derived.by(() => {
		const saved = this.epicAccountId ? this.#epicFriendsQuery.current.data : null;
		return saved?.synced && saved.friendsSynced ? saved.friends.length : null;
	});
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
						qcoopUsername: friend.qcoopUsername ?? null,
						qcoopProfileImage: friend.qcoopProfileImage ?? null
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
						qcoopUsername: friend.qcoopUsername,
						qcoopProfileImage: friend.qcoopProfileImage ?? null
					})
				)
			: []
	);

	importedGameCards = $derived(
		sessionStore.importedGames.map(toImportedGameCard).filter(isCounted)
	);

	private accountGames = $derived<Record<RatedStore, GameCard[]>>({
		steam: [...this.games.steam, ...secondAccountsStore.games.steam],
		epic: [...this.games.epic, ...secondAccountsStore.games.epic]
	});
	#steamRatings = ratingsQuery('steam', () => this.accountGames.steam);
	#epicRatings = ratingsQuery('epic', () => this.accountGames.epic);

	ownedGames = $derived<Record<StoreId, GameCard[]>>({
		steam: withRatings(this.accountGames.steam, this.#steamRatings.current.data).filter(isCounted),
		epic: withRatings(this.accountGames.epic, this.#epicRatings.current.data).filter(isCounted),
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

	ownLibrarySnapshot = $derived(toLibrarySnapshot(this.allUserGames));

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

	loadError = $derived.by(() => {
		const checks: Array<[unknown, QueryObserverResult<unknown, Error>, () => string]> = [
			[this.steamId, this.#steamLibraryQuery.current, m.store_err_steam_library],
			[this.epicAccountId, this.#epicLibraryQuery.current, m.store_err_epic_library],
			[this.hasGamePass, this.#gamePassQuery.current, m.store_err_gamepass],
			[this.steamId, this.#steamFriendsQuery.current, m.store_err_steam_friends],
			[this.epicAccountId, this.#epicFriendsQuery.current, m.store_err_epic_friends]
		];
		const hit = checks.find(([enabled, query]) => enabled && query.error);
		return hit ? errorMessage(hit[1].error, hit[2]()) : null;
	});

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
			queryKey: ['catalog', 'recommendations', [...tags].toSorted().join(',')],
			queryFn: () => unwrap(api.catalog.recommendations.$get({ query: { tags: tags.join(',') } })),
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
			this.progress = { steam: null, epic: null };
		});
	}

	async reloadAll(): Promise<void> {
		this.progress = { steam: null, epic: null };
		await Promise.all([
			queryClient.invalidateQueries({ queryKey: ['steam'] }),
			queryClient.invalidateQueries({ queryKey: ['epic'] }),
			queryClient.invalidateQueries({ queryKey: GAMEPASS_KEY }),
			queryClient.invalidateQueries({ queryKey: ['catalog', 'recommendations'] })
		]);
	}
}

export const libraryStore = new LibraryStore();
