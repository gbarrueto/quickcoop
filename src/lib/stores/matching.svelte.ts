import { untrack } from 'svelte';
import { apiClient, ApiError, type LibraryLoadProgress } from '$lib/api-client';
import { loadLocalState, saveLocalState, type MergedFriendGroup } from '$lib/domain/local-state';
import { queryClient, queryKeys } from '$lib/query-client';
import {
	buildSelectedLibrarySets,
	combineFriendProfiles,
	countGamesBySource,
	dedupeGameCards,
	filterGamesByCategories,
	filterSharedGames,
	getAvailableCategories,
	getFriendStatus,
	identityKey,
	hasLocalLinks,
	toImportedGameCard,
	toLibrarySnapshot,
	type FriendStatus,
	type LibrarySource,
	type SourceLibrary
} from '$lib/domain/matching';
import {
	buildFriendNotices,
	friendLibraries,
	getProfileDisplayName,
	keepSelection,
	linkFriendProfiles,
	singleAccountProfile,
	unlinkFriendAccount,
	type FriendNotice
} from '$lib/domain/friends';
import { buildUserRecommendations, getTopPlayedTags } from '$lib/domain/recommendations';
import {
	DEFAULT_PLAYER_SPECS,
	hasRequirementDetails,
	sanitizePlayerSpecs
} from '$lib/domain/specs';
import { sessionStore } from '$lib/stores/session.svelte';
import type {
	CategoryFilterMode,
	FriendLibrarySnapshot,
	FriendProfile,
	GameCard,
	IdentityRef,
	ParsedRequirements,
	PlayerSystemSpecs,
	RecommendedGame
} from '$lib/types';

export { getInitials, getProfileAvatar, getProfileDisplayName } from '$lib/domain/friends';

const NEW_GAMES_NOTICE_THRESHOLD = 5;

class MatchingStore {
	steamGames = $state<GameCard[]>([]);
	epicGames = $state<GameCard[]>([]);
	gamePassGames = $state<GameCard[]>([]);
	catalogCandidates = $state<RecommendedGame[]>([]);

	/** Single unified friend list for both Steam and Epic profiles (including merged profiles) */
	friends = $state<FriendProfile[]>([]);
	identityLibraries = $state<Record<string, FriendLibrarySnapshot>>({});
	loadingFriendIds = $state<Record<string, boolean>>({});
	friendNotices = $state<Record<string, string>>({});

	loadingSteam = $state(false);
	loadingEpic = $state(false);
	loadingGamePass = $state(false);
	loadingSteamFriends = $state(false);
	loadingEpicFriends = $state(false);
	loadingRecommendations = $state(false);
	steamIndexingProgress = $state<LibraryLoadProgress | null>(null);
	epicIndexingProgress = $state<LibraryLoadProgress | null>(null);
	loadError = $state<string | null>(null);
	ownSteamPrivate = $state(false);
	ownSteamFriendsPrivate = $state(false);
	epicFriendsNeedResync = $state(false);
	mergeNotice = $state<string | null>(null);

	selectedCategories = $state<string[]>([]);
	categoryFilterMode = $state<CategoryFilterMode>('or');
	coopOnly = $state(false);

	playerSpecsById = $state<Record<string, PlayerSystemSpecs>>({});
	requirementsCache = $state<Record<string, ParsedRequirements>>({});
	loadingRequirementsFor = $state<string | null>(null);
	requirementsError = $state<string | null>(null);

	private loadedSteamId: string | null = null;
	private loadedEpicKey: string | null = null;
	private loadedGamePass = false;
	private loadedRecommendationsSignature = '';
	private loadedSteamFriends: FriendProfile[] = [];
	private loadedEpicFriends: FriendProfile[] = [];
	private providerErrors: Record<
		'steam' | 'epic' | 'gamepass' | 'steamFriends' | 'epicFriends',
		string | null
	> = {
		steam: null,
		epic: null,
		gamepass: null,
		steamFriends: null,
		epicFriends: null
	};
	private resetSeq = 0;
	private steamSeq = 0;
	private epicSeq = 0;
	private gamePassSeq = 0;

	constructor() {
		sessionStore.registerLogoutCleanup(() => this.reset());
	}

	reset(): void {
		this.resetSeq += 1;
		this.steamSeq += 1;
		this.epicSeq += 1;
		this.gamePassSeq += 1;
		this.steamGames = [];
		this.epicGames = [];
		this.gamePassGames = [];
		this.catalogCandidates = [];
		this.friends = [];
		this.loadedSteamFriends = [];
		this.loadedEpicFriends = [];
		this.identityLibraries = {};
		this.loadingFriendIds = {};
		this.friendNotices = {};
		this.loadingSteam = false;
		this.loadingEpic = false;
		this.loadingGamePass = false;
		this.loadingSteamFriends = false;
		this.loadingEpicFriends = false;
		this.loadingRecommendations = false;
		this.steamIndexingProgress = null;
		this.epicIndexingProgress = null;
		this.providerErrors = {
			steam: null,
			epic: null,
			gamepass: null,
			steamFriends: null,
			epicFriends: null
		};
		this.loadError = null;
		this.ownSteamPrivate = false;
		this.ownSteamFriendsPrivate = false;
		this.epicFriendsNeedResync = false;
		this.mergeNotice = null;
		this.selectedCategories = [];
		this.categoryFilterMode = 'or';
		this.coopOnly = false;
		this.playerSpecsById = {};
		this.requirementsCache = {};
		this.loadingRequirementsFor = null;
		this.requirementsError = null;
		this.loadedSteamId = null;
		this.loadedEpicKey = null;
		this.loadedGamePass = false;
		this.loadedRecommendationsSignature = '';
	}

	importedGameCards = $derived(sessionStore.importedGames.map(toImportedGameCard));

	allUserGames = $derived(
		dedupeGameCards([
			...this.steamGames,
			...this.epicGames,
			...this.gamePassGames,
			...this.importedGameCards
		])
	);

	isAnyLibraryLoading = $derived(
		this.loadingSteam ||
			this.loadingEpic ||
			this.loadingGamePass ||
			(!sessionStore.hydrated && Boolean(sessionStore.epicAccountId))
	);

	loadingLibraries = $derived(this.isAnyLibraryLoading && this.allUserGames.length === 0);

	indexingNotice = $derived.by<LibraryLoadProgress | null>(() => {
		let newGames = 0;
		let batchSize = 0;
		if (this.loadingSteam && this.steamIndexingProgress) {
			newGames += this.steamIndexingProgress.newGames;
			batchSize += this.steamIndexingProgress.batchSize;
		}
		if (this.loadingEpic && this.epicIndexingProgress) {
			newGames += this.epicIndexingProgress.newGames;
			batchSize += this.epicIndexingProgress.batchSize;
		}
		return newGames >= NEW_GAMES_NOTICE_THRESHOLD ? { newGames, batchSize } : null;
	});

	isAnyFriendsLoading = $derived(
		this.loadingSteamFriends ||
			this.loadingEpicFriends ||
			(!sessionStore.hydrated && Boolean(sessionStore.epicAccountId))
	);

	loadingFriends = $derived(this.isAnyFriendsLoading && this.friends.length === 0);

	selectedProfiles = $derived(this.friends.filter((friend) => friend.selected));

	selectedLibrarySets = $derived(
		buildSelectedLibrarySets(this.selectedProfiles, this.identityLibraries)
	);

	sharedGames = $derived(filterSharedGames(this.allUserGames, this.selectedLibrarySets));

	/** Status of every friend, keyed by profileId; private and unlinked friends don't narrow the shared games. */
	friendStatuses = $derived(
		new Map<string, FriendStatus>(
			this.friends.map((profile) => [
				profile.profileId,
				getFriendStatus(profile, this.identityLibraries, this.loadingFriendIds)
			])
		)
	);

	private gamePassSnapshot = $derived(toLibrarySnapshot(this.gamePassGames));

	/** How each party member owns the shared games, keyed by profileId ('self' for the user). */
	partySourceCounts = $derived.by<Record<string, Partial<Record<LibrarySource, number>>>>(() => {
		const own: SourceLibrary[] = [
			{ source: 'steam', library: toLibrarySnapshot(this.steamGames) },
			{ source: 'epic', library: toLibrarySnapshot(this.epicGames) },
			{ source: 'import', library: toLibrarySnapshot(this.importedGameCards) },
			{ source: 'gamepass', library: this.gamePassSnapshot }
		];
		const counts: Record<string, Partial<Record<LibrarySource, number>>> = {
			self: countGamesBySource(this.sharedGames, own)
		};
		for (const profile of this.selectedProfiles) {
			counts[profile.profileId] = countGamesBySource(
				this.sharedGames,
				friendLibraries(profile, this.identityLibraries)
			);
		}
		return counts;
	});

	availableCategories = $derived(getAvailableCategories(this.sharedGames));

	visibleGames = $derived(
		filterGamesByCategories(
			this.sharedGames,
			this.selectedCategories,
			this.categoryFilterMode,
			this.coopOnly
		)
	);

	recommendedGames = $derived(buildUserRecommendations(this.allUserGames, this.catalogCandidates));

	isLoadingAnySelectedFriend = $derived(
		this.selectedProfiles.some((profile) =>
			profile.identities.some((id) => Boolean(this.loadingFriendIds[identityKey(id)]))
		)
	);

	selectedFriendNotices = $derived<FriendNotice[]>(
		buildFriendNotices(this.selectedProfiles, this.friendStatuses, this.friendNotices)
	);

	private syncLoadError(): void {
		this.loadError =
			this.providerErrors.steam ??
			this.providerErrors.epic ??
			this.providerErrors.gamepass ??
			this.providerErrors.steamFriends ??
			this.providerErrors.epicFriends ??
			null;
	}

	private rebuildFriends(): void {
		const incomingFriends = [...this.loadedSteamFriends, ...this.loadedEpicFriends];
		// Links made by hand; accounts that are no longer loaded are skipped when combining.
		const restoredGroups = loadLocalState().mergedFriendGroups;

		// Keep the party picked so far as providers arrive and reload.
		this.friends = keepSelection(
			this.friends,
			combineFriendProfiles(restoredGroups, incomingFriends)
		);

		for (const profile of this.friends) {
			if (profile.selected) {
				void this.ensureFriendLibrariesLoaded(profile);
			}
		}
	}

	private maybeTriggerRecommendations(force = false): void {
		if (this.isAnyLibraryLoading || !sessionStore.canBeginMatching) {
			return;
		}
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

	private async loadSteam(steamId: string, seq: number): Promise<void> {
		this.loadingSteam = true;
		this.loadingSteamFriends = true;
		this.steamIndexingProgress = null;
		this.providerErrors.steam = null;
		this.providerErrors.steamFriends = null;
		this.syncLoadError();

		const steamLibTask = queryClient
			.fetchQuery({
				queryKey: queryKeys.steamLibrary(steamId),
				queryFn: () =>
					apiClient.steamLibrary(steamId, {
						onProgress: (progress) => {
							if (seq !== this.steamSeq) return;
							this.steamIndexingProgress = progress;
						}
					}),
				staleTime: 10 * 60_000
			})
			.then((res) => {
				if (seq !== this.steamSeq) return;
				this.steamGames = res.games;
				this.ownSteamPrivate = res.isPrivate;
			})
			.catch((err: unknown) => {
				if (seq !== this.steamSeq) return;
				this.steamGames = [];
				this.ownSteamPrivate = false;
				this.providerErrors.steam =
					err instanceof Error ? err.message : 'Failed to load Steam library';
				this.syncLoadError();
			})
			.finally(() => {
				if (seq !== this.steamSeq) return;
				this.loadingSteam = false;
				this.steamIndexingProgress = null;
				this.maybeTriggerRecommendations();
			});

		const steamFriendsTask = queryClient
			.fetchQuery({
				queryKey: queryKeys.steamFriends(steamId),
				queryFn: () => apiClient.steamFriends(steamId),
				staleTime: 10 * 60_000
			})
			.then((res) => {
				if (seq !== this.steamSeq) return;
				this.ownSteamFriendsPrivate = res.isPrivate;
				this.loadedSteamFriends = res.friends.map((friend) =>
					singleAccountProfile({
						platform: 'steam',
						accountId: friend.steamId,
						displayName: friend.name,
						avatar: friend.avatar,
						isPrivate: friend.isPrivate,
						qcoopUserId: friend.qcoopUserId ?? null,
						qcoopUsername: friend.qcoopUsername ?? null
					})
				);
				this.rebuildFriends();
			})
			.catch((err: unknown) => {
				if (seq !== this.steamSeq) return;
				this.loadedSteamFriends = [];
				this.ownSteamFriendsPrivate = false;
				this.rebuildFriends();
				this.providerErrors.steamFriends =
					err instanceof Error ? err.message : 'Failed to load Steam friends';
				this.syncLoadError();
			})
			.finally(() => {
				if (seq !== this.steamSeq) return;
				this.loadingSteamFriends = false;
			});

		await Promise.all([steamLibTask, steamFriendsTask]);
	}

	private async loadEpic(epicAccountId: string, seq: number): Promise<void> {
		this.loadingEpic = true;
		this.loadingEpicFriends = true;
		this.epicIndexingProgress = null;
		this.providerErrors.epic = null;
		this.providerErrors.epicFriends = null;
		this.syncLoadError();

		const epicLibTask = queryClient
			.fetchQuery({
				queryKey: queryKeys.epicLibrary(epicAccountId),
				queryFn: () =>
					apiClient.epicLibrary({
						onProgress: (progress) => {
							if (seq !== this.epicSeq) return;
							this.epicIndexingProgress = progress;
						}
					}),
				staleTime: 10 * 60_000
			})
			.then((res) => {
				if (seq !== this.epicSeq) return;
				this.epicGames = res.synced ? res.games : [];
			})
			.catch((err: unknown) => {
				if (seq !== this.epicSeq) return;
				this.epicGames = [];
				this.providerErrors.epic =
					err instanceof Error ? err.message : 'Failed to load Epic library';
				this.syncLoadError();
			})
			.finally(() => {
				if (seq !== this.epicSeq) return;
				this.loadingEpic = false;
				this.epicIndexingProgress = null;
				this.maybeTriggerRecommendations();
			});

		const epicFriendsTask = queryClient
			.fetchQuery({
				queryKey: queryKeys.epicFriends(epicAccountId),
				queryFn: () => apiClient.epicFriends(),
				staleTime: 10 * 60_000
			})
			.then((res) => {
				if (seq !== this.epicSeq) return;
				this.epicFriendsNeedResync = Boolean(res.synced && !res.friendsSynced);
				this.loadedEpicFriends = (res.synced ? res.friends : []).map((friend) =>
					singleAccountProfile({
						platform: 'epic',
						accountId: friend.accountId,
						displayName: friend.displayName,
						avatar: null,
						qcoopUserId: friend.qcoopUserId,
						qcoopUsername: friend.qcoopUsername
					})
				);
				this.rebuildFriends();
			})
			.catch((err: unknown) => {
				if (seq !== this.epicSeq) return;
				this.loadedEpicFriends = [];
				this.rebuildFriends();
				this.providerErrors.epicFriends =
					err instanceof Error ? err.message : 'Failed to load Epic friends';
				this.syncLoadError();
			})
			.finally(() => {
				if (seq !== this.epicSeq) return;
				this.loadingEpicFriends = false;
			});

		await Promise.all([epicLibTask, epicFriendsTask]);
	}

	private async loadGamePass(seq: number): Promise<void> {
		this.loadingGamePass = true;
		this.providerErrors.gamepass = null;
		this.syncLoadError();

		try {
			const res = await queryClient.fetchQuery({
				queryKey: queryKeys.gamepass,
				queryFn: () => apiClient.gamePassCatalog(),
				staleTime: 30 * 60_000
			});
			if (seq !== this.gamePassSeq) return;
			this.gamePassGames = res.games;
		} catch (err: unknown) {
			if (seq !== this.gamePassSeq) return;
			this.gamePassGames = [];
			this.providerErrors.gamepass =
				err instanceof Error ? err.message : 'Failed to load Game Pass catalog';
			this.syncLoadError();
		} finally {
			if (seq === this.gamePassSeq) {
				this.loadingGamePass = false;
				this.maybeTriggerRecommendations();
			}
		}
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
		if (!sessionStore.localReady) {
			return;
		}

		const resetSeq = this.resetSeq;
		const steamId = sessionStore.steamId;
		const epicAccountId = sessionStore.hydrated ? sessionStore.epicAccountId : null;
		const epicKey = epicAccountId
			? `${sessionStore.user?.id ?? 'guest'}:${epicAccountId}:${sessionStore.epicLastSyncedAt ?? 0}`
			: null;
		const hasGamePass = sessionStore.hasGamePass;

		if (force) {
			this.identityLibraries = {};
			this.friendNotices = {};
			this.providerErrors = {
				steam: null,
				epic: null,
				gamepass: null,
				steamFriends: null,
				epicFriends: null
			};
			this.loadError = null;
			this.loadedSteamId = null;
			this.loadedEpicKey = null;
			this.loadedGamePass = false;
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

		const tasks: Array<Promise<void>> = [];

		// Steam: start immediately once localReady without waiting for /api/me
		if (!steamId) {
			if (
				this.loadedSteamId !== null ||
				this.loadingSteam ||
				this.loadingSteamFriends ||
				this.steamGames.length > 0 ||
				this.loadedSteamFriends.length > 0
			) {
				this.steamSeq += 1;
				this.loadedSteamId = null;
				this.steamGames = [];
				this.loadedSteamFriends = [];
				this.ownSteamPrivate = false;
				this.ownSteamFriendsPrivate = false;
				this.loadingSteam = false;
				this.loadingSteamFriends = false;
				this.steamIndexingProgress = null;
				this.providerErrors.steam = null;
				this.providerErrors.steamFriends = null;
				this.syncLoadError();
				this.rebuildFriends();
			}
		} else if (
			force ||
			steamId !== this.loadedSteamId ||
			(!this.loadingSteam && this.providerErrors.steam !== null) ||
			(!this.loadingSteamFriends && this.providerErrors.steamFriends !== null)
		) {
			this.loadedSteamId = steamId;
			const seq = ++this.steamSeq;
			tasks.push(this.loadSteam(steamId, seq));
		}

		// Game Pass: start immediately once localReady without waiting for /api/me
		if (!hasGamePass) {
			if (this.loadedGamePass || this.loadingGamePass || this.gamePassGames.length > 0) {
				this.gamePassSeq += 1;
				this.loadedGamePass = false;
				this.gamePassGames = [];
				this.loadingGamePass = false;
				this.providerErrors.gamepass = null;
				this.syncLoadError();
			}
		} else if (
			force ||
			!this.loadedGamePass ||
			(!this.loadingGamePass && this.providerErrors.gamepass !== null)
		) {
			this.loadedGamePass = true;
			const seq = ++this.gamePassSeq;
			tasks.push(this.loadGamePass(seq));
		}

		// Epic: wait for /api/me hydration so stale localStorage IDs never trigger 401s
		if (sessionStore.hydrated) {
			if (!epicKey || !epicAccountId) {
				if (
					this.loadedEpicKey !== null ||
					this.loadingEpic ||
					this.loadingEpicFriends ||
					this.epicGames.length > 0 ||
					this.loadedEpicFriends.length > 0
				) {
					this.epicSeq += 1;
					this.loadedEpicKey = null;
					this.epicGames = [];
					this.loadedEpicFriends = [];
					this.epicFriendsNeedResync = false;
					this.loadingEpic = false;
					this.loadingEpicFriends = false;
					this.epicIndexingProgress = null;
					this.providerErrors.epic = null;
					this.providerErrors.epicFriends = null;
					this.syncLoadError();
					this.rebuildFriends();
				}
			} else if (
				force ||
				epicKey !== this.loadedEpicKey ||
				(!this.loadingEpic && this.providerErrors.epic !== null) ||
				(!this.loadingEpicFriends && this.providerErrors.epicFriends !== null)
			) {
				if (epicKey !== this.loadedEpicKey) {
					const nextIdentityLibs: Record<string, FriendLibrarySnapshot> = {};
					for (const [k, v] of Object.entries(this.identityLibraries)) {
						if (!k.startsWith('epic:')) nextIdentityLibs[k] = v;
					}
					this.identityLibraries = nextIdentityLibs;
				}
				this.loadedEpicKey = epicKey;
				const seq = ++this.epicSeq;
				tasks.push(this.loadEpic(epicAccountId, seq));
			}
		}

		if (tasks.length === 0) {
			this.maybeTriggerRecommendations(force);
			return;
		}

		await Promise.all(tasks);
	}

	async loadCatalogRecommendations(tags: string[]): Promise<void> {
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
		await Promise.all(profile.identities.map((identity) => this.loadIdentityLibrary(identity)));
	}

	private async loadIdentityLibrary(identity: IdentityRef): Promise<void> {
		const key = identityKey(identity);
		if (this.identityLibraries[key] || this.loadingFriendIds[key]) {
			return;
		}

		if (identity.platform === 'steam') {
			this.loadingFriendIds = { ...this.loadingFriendIds, [key]: true };
			try {
				const res = await queryClient.fetchQuery({
					queryKey: queryKeys.steamFriendLibrary(identity.accountId),
					queryFn: () => apiClient.steamLibrary(identity.accountId, { enrich: false }),
					staleTime: 10 * 60_000
				});
				const snapshot = toLibrarySnapshot(res.games);
				if (res.isPrivate) {
					snapshot.isPrivate = true;
					this.markIdentityPrivate(key);
				}
				if (this.friendNotices[key]) {
					const nextNotices = { ...this.friendNotices };
					delete nextNotices[key];
					this.friendNotices = nextNotices;
				}
				this.identityLibraries = { ...this.identityLibraries, [key]: snapshot };
			} catch (err: unknown) {
				this.friendNotices = {
					...this.friendNotices,
					[key]: err instanceof Error ? err.message : 'Could not load Steam library.'
				};
			} finally {
				const nextLoading = { ...this.loadingFriendIds };
				delete nextLoading[key];
				this.loadingFriendIds = nextLoading;
			}
			return;
		}

		if (identity.platform === 'epic') {
			if (!identity.qcoopUserId) return;

			this.loadingFriendIds = { ...this.loadingFriendIds, [key]: true };
			try {
				const res = await queryClient.fetchQuery({
					queryKey: queryKeys.epicFriendLibrary(identity.qcoopUserId),
					queryFn: () => apiClient.epicFriendLibrary(identity.qcoopUserId!),
					staleTime: 10 * 60_000
				});
				const snapshot = toLibrarySnapshot(res.games);
				if (this.friendNotices[key]) {
					const nextNotices = { ...this.friendNotices };
					delete nextNotices[key];
					this.friendNotices = nextNotices;
				}
				this.identityLibraries = { ...this.identityLibraries, [key]: snapshot };
			} catch (err: unknown) {
				if (err instanceof ApiError && err.status === 401) {
					this.friendNotices = {
						...this.friendNotices,
						[key]: 'Sync your Epic Games account first to compare Epic friend libraries.'
					};
				} else {
					this.friendNotices = {
						...this.friendNotices,
						[key]: err instanceof Error ? err.message : 'Could not load Epic friend library.'
					};
				}
			} finally {
				const nextLoading = { ...this.loadingFriendIds };
				delete nextLoading[key];
				this.loadingFriendIds = nextLoading;
			}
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
			if (result.reason) this.mergeNotice = result.reason;
			return false;
		}
		this.friends = result.friends;
		this.persistMergedGroups();
		this.mergeNotice = `Linked ${result.linked} ${result.linked === 1 ? 'account' : 'accounts'} to ${getProfileDisplayName(result.merged)}.`;
		if (result.merged.selected) void this.ensureFriendLibrariesLoaded(result.merged);
		return true;
	}

	/** Splits one account the player linked by hand back into its own friend. */
	unlinkAccount(profileId: string, accountKey: string): void {
		const result = unlinkFriendAccount(this.friends, profileId, accountKey);
		if (!result) return;
		this.friends = result.friends;
		this.persistMergedGroups();
		this.mergeNotice = `Unlinked ${result.account.displayName} from ${getProfileDisplayName(result.kept)}.`;
	}

	clearMergeNotice(): void {
		this.mergeNotice = null;
	}

	private persistMergedGroups(): void {
		// Account links are rebuilt from QuickCoop accounts on every load; only manual links are kept.
		const mergedFriendGroups: MergedFriendGroup[] = this.friends
			.filter((profile) => hasLocalLinks(profile))
			.map((profile) => ({
				profileId: profile.profileId,
				identities: profile.identities
			}));
		saveLocalState({ mergedFriendGroups });
	}

	toggleCategory(category: string): void {
		const normalized = category.trim().toLowerCase();
		const exists = this.selectedCategories.some((c) => c.trim().toLowerCase() === normalized);
		if (exists) {
			this.selectedCategories = this.selectedCategories.filter(
				(c) => c.trim().toLowerCase() !== normalized
			);
		} else {
			this.selectedCategories = [...this.selectedCategories, category];
		}
	}

	setCategoryFilterMode(mode: CategoryFilterMode): void {
		this.categoryFilterMode = mode;
	}

	toggleCoopOnly(): void {
		this.coopOnly = !this.coopOnly;
	}

	clearCategoryFilters(): void {
		this.selectedCategories = [];
		this.coopOnly = false;
	}

	getSpecs(participantId: string): PlayerSystemSpecs {
		if (participantId === 'self') {
			return sessionStore.playerSpecs ?? DEFAULT_PLAYER_SPECS;
		}
		return this.playerSpecsById[participantId] ?? DEFAULT_PLAYER_SPECS;
	}

	updateParticipantSpecs(participantId: string, specs: PlayerSystemSpecs): void {
		const cleanSpecs = sanitizePlayerSpecs(specs);
		if (!cleanSpecs) return;
		if (participantId === 'self') {
			sessionStore.setPlayerSpecs(cleanSpecs);
			return;
		}
		this.playerSpecsById = {
			...this.playerSpecsById,
			[participantId]: cleanSpecs
		};
	}

	getCachedRequirements(game: GameCard): ParsedRequirements | null {
		if (hasRequirementDetails(game.requirements)) {
			return game.requirements;
		}
		return this.requirementsCache[game.storeGameId] ?? null;
	}

	async loadRequirements(game: GameCard): Promise<ParsedRequirements | null> {
		this.requirementsError = null;
		const existing = this.getCachedRequirements(game);
		if (existing) {
			this.loadingRequirementsFor = null;
			return existing;
		}

		this.loadingRequirementsFor = game.storeGameId;
		try {
			const steamAppId = game.platform === 'steam' ? game.appId : 0;
			const res = await queryClient.fetchQuery({
				queryKey: queryKeys.requirements(game.storeGameId),
				queryFn: () => apiClient.steamRequirements(steamAppId, game.name),
				staleTime: 30 * 60_000
			});
			this.requirementsCache = {
				...this.requirementsCache,
				[game.storeGameId]: res.requirements
			};
			return res.requirements;
		} catch (err: unknown) {
			if (this.loadingRequirementsFor === game.storeGameId) {
				this.requirementsError =
					err instanceof Error ? err.message : 'Unable to fetch PC requirements.';
			}
			return null;
		} finally {
			if (this.loadingRequirementsFor === game.storeGameId) {
				this.loadingRequirementsFor = null;
			}
		}
	}
}

export const matchingStore = new MatchingStore();
