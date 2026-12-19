import { untrack } from 'svelte';
import { apiClient, type LibraryLoadProgress } from '$lib/api-client';
import { singleAccountProfile } from '$lib/domain/friends';
import { dedupeGameCards, toImportedGameCard } from '$lib/domain/matching';
import { getTopPlayedTags } from '$lib/domain/recommendations';
import { STORE_IDS, type AccountStore, type StoreId } from '$lib/platforms';
import * as m from '$lib/paraglide/messages.js';
import { queryClient, queryKeys } from '$lib/query-client.svelte';
import { friendsStore } from '$lib/stores/friends.svelte';
import { gameVisibilityStore } from '$lib/stores/game-visibility.svelte';
import { secondAccountsStore } from '$lib/stores/second-accounts.svelte';
import { savedSteamRead, steamAccountReader, type SavedSteamRead } from '$lib/steam-read-cache';
import { sessionStore } from '$lib/stores/session.svelte';
import type { GameCard, RecommendedGame } from '$lib/types';

const NEW_GAMES_NOTICE_THRESHOLD = 5;

/** One load: a store's library, or the friend list of a store with accounts. */
type LoadKey = StoreId | `${AccountStore}Friends`;

/** Order in which a failed load is reported when several fail. */
const LOAD_KEYS: LoadKey[] = ['steam', 'epic', 'xbox', 'steamFriends', 'epicFriends'];

function storeOf(key: LoadKey): StoreId {
	return key.endsWith('Friends') ? (key.slice(0, -'Friends'.length) as StoreId) : (key as StoreId);
}

function idle<T>(value: T): Record<LoadKey, T> {
	return Object.fromEntries(LOAD_KEYS.map((key) => [key, value])) as Record<LoadKey, T>;
}

function perStore<T>(value: () => T): Record<StoreId, T> {
	return Object.fromEntries(STORE_IDS.map((store) => [store, value()])) as Record<StoreId, T>;
}

/** The player's own games and friend lists from every connected store, and what is loading. */
function isCounted(game: GameCard): boolean {
	return gameVisibilityStore.isVisible(game);
}

/**
 * What the player's own Steam access read in this browser, for a player without a QuickCoop
 * account; signed-in players have their read on the server.
 */
function browserSteamRead(steamId: string): Promise<SavedSteamRead | null> {
	if (sessionStore.user) return Promise.resolve(null);
	return savedSteamRead(steamAccountReader(steamId));
}

class LibraryStore {
	games = $state<Record<StoreId, GameCard[]>>(perStore(() => []));
	loading = $state<Record<LoadKey, boolean>>(idle(false));
	progress = $state<Record<StoreId, LibraryLoadProgress | null>>(perStore(() => null));
	loadError = $state<string | null>(null);
	ownSteamPrivate = $state(false);
	ownSteamFriendsPrivate = $state(false);
	epicFriendsNeedResync = $state(false);

	catalogCandidates = $state<RecommendedGame[]>([]);
	loadingRecommendations = $state(false);

	private errors: Record<LoadKey, string | null> = idle(null);
	/** What each store was last loaded for (account, sync time), or null when it isn't loaded. */
	private loadedKey: Record<StoreId, string | null> = perStore(() => null);
	/** Bumped to drop the answer of a load that a newer load or a sign-out replaced. */
	private seq: Record<StoreId, number> = perStore(() => 0);
	private resetSeq = 0;
	private loadedRecommendationsSignature = '';

	constructor() {
		sessionStore.registerLogoutCleanup(() => this.reset());
		gameVisibilityStore.onServerChange(() => void this.loadAll(true));
	}

	reset(): void {
		this.resetSeq += 1;
		for (const store of STORE_IDS) this.seq[store] += 1;
		this.games = perStore(() => []);
		this.loading = idle(false);
		this.progress = perStore(() => null);
		this.errors = idle(null);
		this.loadedKey = perStore(() => null);
		this.loadError = null;
		this.ownSteamPrivate = false;
		this.ownSteamFriendsPrivate = false;
		this.epicFriendsNeedResync = false;
		this.catalogCandidates = [];
		this.loadingRecommendations = false;
		this.loadedRecommendationsSignature = '';
	}

	importedGameCards = $derived(
		sessionStore.importedGames.map(toImportedGameCard).filter(isCounted)
	);

	/**
	 * The player's games per store, their second accounts included, without the games they hid.
	 * The server already leaves those out; this drops a game the moment it is hidden.
	 */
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
		STORE_IDS.some((store) => this.loading[store]) ||
			secondAccountsStore.isLoadingGames ||
			(!sessionStore.hydrated && Boolean(sessionStore.epicAccountId))
	);

	loadingLibraries = $derived(this.isAnyLibraryLoading && this.allUserGames.length === 0);

	/** Shown while a store indexes enough new games that the wait is worth explaining. */
	indexingNotice = $derived.by<LibraryLoadProgress | null>(() => {
		let newGames = 0;
		let batchSize = 0;
		for (const store of STORE_IDS) {
			const progress = this.progress[store];
			if (!this.loading[store] || !progress) continue;
			newGames += progress.newGames;
			batchSize += progress.batchSize;
		}
		return newGames >= NEW_GAMES_NOTICE_THRESHOLD ? { newGames, batchSize } : null;
	});

	isAnyFriendsLoading = $derived(
		this.loading.steamFriends ||
			this.loading.epicFriends ||
			(!sessionStore.hydrated && Boolean(sessionStore.epicAccountId))
	);

	loadingFriends = $derived(this.isAnyFriendsLoading && friendsStore.friends.length === 0);

	private syncLoadError(): void {
		this.loadError = LOAD_KEYS.map((key) => this.errors[key]).find(Boolean) ?? null;
	}

	/**
	 * Runs one load and applies its answer, unless a newer load of the same store started meanwhile.
	 * A failed load applies `null`, so the store shows nothing rather than stale data.
	 */
	private async track<T>(
		key: LoadKey,
		seq: number,
		request: () => Promise<T>,
		apply: (result: T | null) => void,
		fallbackError: string
	): Promise<void> {
		const store = storeOf(key);
		this.loading[key] = true;
		this.errors[key] = null;
		this.syncLoadError();
		try {
			const result = await request();
			if (seq === this.seq[store]) apply(result);
		} catch (err: unknown) {
			if (seq !== this.seq[store]) return;
			apply(null);
			this.errors[key] = err instanceof Error ? err.message : fallbackError;
			this.syncLoadError();
		} finally {
			if (seq === this.seq[store]) {
				this.loading[key] = false;
				if (key === store) {
					this.progress[store] = null;
					this.maybeTriggerRecommendations();
				}
			}
		}
	}

	private onProgress(store: StoreId, seq: number) {
		return (progress: LibraryLoadProgress) => {
			if (seq === this.seq[store]) this.progress[store] = progress;
		};
	}

	private loadSteam(steamId: string, seq: number): Promise<unknown> {
		return Promise.all([
			this.track(
				'steam',
				seq,
				() =>
					queryClient.fetchQuery({
						queryKey: queryKeys.steamLibrary(steamId),
						queryFn: async () => {
							const res = await apiClient.steamLibrary(steamId, {
								onProgress: this.onProgress('steam', seq)
							});
							if (!res.isPrivate) return res;
							// Steam hides these games from QuickCoop but showed them to the player's own access.
							const saved = await browserSteamRead(steamId);
							return saved?.games ? { ...res, isPrivate: false, games: saved.games } : res;
						},
						staleTime: 10 * 60_000
					}),
				(res) => {
					this.games.steam = res?.games ?? [];
					this.ownSteamPrivate = res?.isPrivate ?? false;
				},
				m.store_err_steam_library()
			),
			this.track(
				'steamFriends',
				seq,
				() =>
					queryClient.fetchQuery({
						queryKey: queryKeys.steamFriends(steamId),
						queryFn: async () => {
							const res = await apiClient.steamFriends(steamId);
							if (!res.isPrivate) return res;
							const saved = await browserSteamRead(steamId);
							return saved?.friends ? { isPrivate: false, friends: saved.friends } : res;
						},
						staleTime: 10 * 60_000
					}),
				(res) => {
					this.ownSteamFriendsPrivate = res?.isPrivate ?? false;
					friendsStore.setStoreFriends(
						'steam',
						(res?.friends ?? []).map((friend) =>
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
					);
				},
				m.store_err_steam_friends()
			)
		]);
	}

	private loadEpic(epicAccountId: string, seq: number): Promise<unknown> {
		return Promise.all([
			this.track(
				'epic',
				seq,
				() =>
					queryClient.fetchQuery({
						queryKey: queryKeys.epicLibrary(epicAccountId),
						queryFn: () => apiClient.epicLibrary({ onProgress: this.onProgress('epic', seq) }),
						staleTime: 10 * 60_000
					}),
				(res) => {
					this.games.epic = res?.synced ? res.games : [];
				},
				m.store_err_epic_library()
			),
			this.track(
				'epicFriends',
				seq,
				() =>
					queryClient.fetchQuery({
						queryKey: queryKeys.epicFriends(epicAccountId),
						queryFn: () => apiClient.epicFriends(),
						staleTime: 10 * 60_000
					}),
				(res) => {
					if (res) this.epicFriendsNeedResync = Boolean(res.synced && !res.friendsSynced);
					friendsStore.setStoreFriends(
						'epic',
						(res?.synced ? res.friends : []).map((friend) =>
							singleAccountProfile({
								platform: 'epic',
								accountId: friend.accountId,
								displayName: friend.displayName,
								avatar: null,
								qcoopUserId: friend.qcoopUserId,
								qcoopUsername: friend.qcoopUsername
							})
						)
					);
				},
				m.store_err_epic_friends()
			)
		]);
	}

	private loadGamePass(seq: number): Promise<unknown> {
		return this.track(
			'xbox',
			seq,
			() =>
				queryClient.fetchQuery({
					queryKey: queryKeys.gamepass,
					queryFn: () => apiClient.gamePassCatalog(),
					staleTime: 30 * 60_000
				}),
			(res) => {
				this.games.xbox = res?.games ?? [];
			},
			m.store_err_gamepass()
		);
	}

	private keysOf(store: StoreId): LoadKey[] {
		return store === 'xbox' ? [store] : [store, `${store}Friends`];
	}

	/** Whether the store still shows something, or is loading, after its account went away. */
	private hasState(store: StoreId): boolean {
		return (
			this.loadedKey[store] !== null ||
			this.keysOf(store).some((key) => this.loading[key]) ||
			this.games[store].length > 0 ||
			(store !== 'xbox' && friendsStore.hasStoreFriends(store))
		);
	}

	private hasFailed(store: StoreId): boolean {
		return this.keysOf(store).some((key) => !this.loading[key] && this.errors[key] !== null);
	}

	/** Empties a store whose account was disconnected and drops any load still running for it. */
	private clearStore(store: StoreId): void {
		this.seq[store] += 1;
		this.loadedKey[store] = null;
		this.games[store] = [];
		this.progress[store] = null;
		for (const key of this.keysOf(store)) {
			this.loading[key] = false;
			this.errors[key] = null;
		}
		this.syncLoadError();
		if (store === 'steam') {
			this.ownSteamPrivate = false;
			this.ownSteamFriendsPrivate = false;
		}
		if (store === 'epic') this.epicFriendsNeedResync = false;
		if (store !== 'xbox') friendsStore.setStoreFriends(store, []);
	}

	/**
	 * Reloads the libraries whenever the session's accounts change. Call it inside a page's
	 * `$effect`: it reads the session fields that matter so the effect re-runs on their change.
	 */
	followSession(): void {
		const localReady = sessionStore.localReady;
		void sessionStore.hydrated;
		void sessionStore.user?.id;
		void sessionStore.steamId;
		void sessionStore.epicAccountId;
		void sessionStore.epicLastSyncedAt;
		void sessionStore.hasGamePass;
		void sessionStore.importedGames.length;

		if (!localReady) return;
		untrack(() => {
			void this.loadAll();
		});
	}

	async loadAll(force = false): Promise<void> {
		if (!sessionStore.localReady) return;

		const resetSeq = this.resetSeq;
		const steamId = sessionStore.steamId;
		const epicAccountId = sessionStore.hydrated ? sessionStore.epicAccountId : null;
		const hasGamePass = sessionStore.hasGamePass;

		if (force) {
			friendsStore.forgetLibraries();
			this.errors = idle(null);
			this.loadError = null;
			this.loadedKey = perStore(() => null);
			this.loadedRecommendationsSignature = '';

			await Promise.all([
				steamId ? queryClient.invalidateQueries({ queryKey: ['steam'] }) : Promise.resolve(),
				epicAccountId ? queryClient.invalidateQueries({ queryKey: ['epic'] }) : Promise.resolve(),
				hasGamePass
					? queryClient.invalidateQueries({ queryKey: queryKeys.gamepass })
					: Promise.resolve()
			]);
			if (resetSeq !== this.resetSeq) return;
		}

		// What each store should be loaded for; undefined means wait. Steam and Game Pass start
		// as soon as the browser state is ready, Epic waits for /api/me so stale ids never 401.
		const wanted: Record<StoreId, string | null | undefined> = {
			steam: steamId,
			xbox: hasGamePass ? 'gamepass' : null,
			epic: !sessionStore.hydrated
				? undefined
				: epicAccountId
					? `${sessionStore.user?.id ?? 'guest'}:${epicAccountId}:${sessionStore.epicLastSyncedAt ?? 0}`
					: null
		};

		const tasks: Array<Promise<unknown>> = [];
		for (const store of STORE_IDS) {
			const key = wanted[store];
			if (key === undefined) continue;
			if (!key) {
				if (this.hasState(store)) this.clearStore(store);
				continue;
			}
			if (!force && key === this.loadedKey[store] && !this.hasFailed(store)) continue;

			if (store === 'epic' && key !== this.loadedKey.epic) friendsStore.forgetLibraries('epic');
			this.loadedKey[store] = key;
			const seq = ++this.seq[store];
			if (store === 'steam' && steamId) tasks.push(this.loadSteam(steamId, seq));
			if (store === 'epic' && epicAccountId) tasks.push(this.loadEpic(epicAccountId, seq));
			if (store === 'xbox') tasks.push(this.loadGamePass(seq));
		}

		if (tasks.length === 0) {
			this.maybeTriggerRecommendations(force);
			return;
		}
		await Promise.all(tasks);
	}

	private maybeTriggerRecommendations(force = false): void {
		if (this.isAnyLibraryLoading || !sessionStore.canBeginMatching) return;
		const tags = getTopPlayedTags(this.allUserGames, 6);
		const signature = tags.join(',');
		if (
			!force &&
			signature === this.loadedRecommendationsSignature &&
			this.catalogCandidates.length > 0
		) {
			return;
		}
		this.loadedRecommendationsSignature = signature;
		void this.loadCatalogRecommendations(tags);
	}

	private async loadCatalogRecommendations(tags: string[]): Promise<void> {
		this.loadingRecommendations = true;
		try {
			const res = await queryClient.fetchQuery({
				queryKey: queryKeys.recommendations(tags),
				queryFn: () => apiClient.catalogRecommendations(tags),
				staleTime: 10 * 60_000
			});
			this.catalogCandidates = res.candidates;
		} catch {
			// Recommendations are supplementary — keep owned picks without blocking
		} finally {
			this.loadingRecommendations = false;
		}
	}
}

export const libraryStore = new LibraryStore();
