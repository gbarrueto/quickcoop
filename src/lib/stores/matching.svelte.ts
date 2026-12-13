import { apiClient, ApiError, type LibraryLoadProgress } from '$lib/api-client';
import { loadLocalState, saveLocalState, type MergedFriendGroup } from '$lib/domain/local-state';
import { queryClient, queryKeys } from '$lib/query-client';
import {
	buildSelectedLibrarySets,
	canMergeProfiles,
	combineFriendProfiles,
	countGamesBySource,
	dedupeGameCards,
	filterGamesByCategories,
	filterSharedGames,
	getAvailableCategories,
	hashIdFromString,
	identityKey,
	isAccountLinked,
	mergeProfileIdentities,
	toLibrarySnapshot,
	type LibrarySource,
	type SourceLibrary
} from '$lib/domain/matching';
import { buildUserRecommendations, getTopPlayedTags } from '$lib/domain/recommendations';
import { DEFAULT_PLAYER_SPECS, HARDWARE_TIER_PRESETS } from '$lib/domain/specs';
import { sessionStore } from '$lib/stores/session.svelte';
import type {
	CategoryFilterMode,
	ConnectedAccounts,
	FriendLibrarySnapshot,
	FriendProfile,
	GameCard,
	IdentityRef,
	ParsedRequirements,
	PlayerSystemSpecs,
	RecommendedGame
} from '$lib/types';

export function getProfileDisplayName(profile: FriendProfile): string {
	return profile.identities[0]?.displayName || 'Unknown player';
}

export function getInitials(name: string): string {
	const parts = name.trim().split(/\s+/).filter(Boolean);
	if (parts.length === 0) return '?';
	if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
	return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
}

export function getProfileAvatar(profile: FriendProfile): string | null {
	for (const id of profile.identities) {
		if (id.avatar) return id.avatar;
	}
	return null;
}

function hasRequirementDetails(
	req: ParsedRequirements | null | undefined
): req is ParsedRequirements {
	if (!req) return false;
	return Boolean(
		req.os ||
		req.processor ||
		req.graphics ||
		req.memoryGb ||
		req.storageGb ||
		req.vramGb ||
		req.rawText
	);
}

function deriveConnectionsFromIdentities(
	identities: IdentityRef[],
	hasGamePass = false
): ConnectedAccounts {
	return {
		steamId: identities.find((id) => id.platform === 'steam')?.accountId ?? null,
		epicAccountId: identities.find((id) => id.platform === 'epic')?.accountId ?? null,
		hasGamePass
	};
}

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

	importedGameCards = $derived.by<GameCard[]>(() =>
		sessionStore.importedGames.map((item) => {
			const appId =
				item.appId && item.appId > 0 ? item.appId : hashIdFromString(`import:${item.title}`);
			return {
				appId,
				storeGameId: item.appId ? String(item.appId) : `import:${appId}`,
				name: item.title,
				imageUrl: item.imageUrl ?? '',
				platform: 'import',
				tags: item.tags ?? [],
				rating: null,
				players: null
			};
		})
	);

	connectedPlatformCount = $derived(
		(sessionStore.steamId ? 1 : 0) +
			(sessionStore.epicAccountId ? 1 : 0) +
			(sessionStore.hasGamePass ? 1 : 0)
	);

	canMergePlatforms = $derived(Boolean(sessionStore.steamId && sessionStore.epicAccountId));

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
		buildSelectedLibrarySets(this.selectedProfiles, this.identityLibraries, this.gamePassGames)
	);

	sharedGames = $derived(filterSharedGames(this.allUserGames, this.selectedLibrarySets));

	/** Selected friends whose libraries can't be read, so they don't narrow the shared games. */
	hiddenProfileIds = $derived(
		new Set(
			this.selectedProfiles
				.filter((_, index) => this.selectedLibrarySets[index]?.isPrivate)
				.map((profile) => profile.profileId)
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
			const sources: SourceLibrary[] = [];
			for (const identity of profile.identities) {
				const library = this.identityLibraries[identityKey(identity)];
				if (library && (identity.platform === 'steam' || identity.platform === 'epic')) {
					sources.push({ source: identity.platform, library });
				}
			}
			if (profile.connections.hasGamePass) {
				sources.push({ source: 'gamepass', library: this.gamePassSnapshot });
			}
			counts[profile.profileId] = countGamesBySource(this.sharedGames, sources);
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

	selectedFriendNotices = $derived.by<Array<{ profileId: string; name: string; message: string }>>(
		() => {
			const notices: Array<{ profileId: string; name: string; message: string }> = [];
			for (const profile of this.selectedProfiles) {
				const name = getProfileDisplayName(profile);
				for (const id of profile.identities) {
					const key = identityKey(id);
					const explicit = this.friendNotices[key];
					if (explicit) {
						notices.push({ profileId: profile.profileId, name, message: explicit });
					} else if (id.platform === 'steam' && id.isPrivate) {
						notices.push({
							profileId: profile.profileId,
							name,
							message: 'Private Steam profile — game library is hidden.'
						});
					} else if (id.platform === 'epic' && !id.qcoopUserId) {
						notices.push({
							profileId: profile.profileId,
							name,
							message: 'Has not joined QuickCoop yet — Epic library cannot be matched.'
						});
					}
				}
			}
			return notices;
		}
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
		const incomingKeys = new Set<string>();
		for (const profile of incomingFriends) {
			for (const id of profile.identities) {
				incomingKeys.add(identityKey(id));
			}
		}

		const connectedFriendPlatforms = new Set<'steam' | 'epic'>();
		if (sessionStore.steamId) connectedFriendPlatforms.add('steam');
		if (sessionStore.epicAccountId) connectedFriendPlatforms.add('epic');

		// Restore persisted cross-platform merged friend groups that match current connected platforms
		const local = loadLocalState();
		const restoredGroups: FriendProfile[] = local.mergedFriendGroups
			.map((group) => ({
				profileId: group.profileId,
				identities: group.identities.filter(
					(id) =>
						(id.platform === 'steam' || id.platform === 'epic') &&
						connectedFriendPlatforms.has(id.platform)
				)
			}))
			.filter(
				(group) =>
					group.identities.length > 1 &&
					group.identities.some((id) => incomingKeys.has(identityKey(id)))
			)
			.map((group) => ({
				profileId: group.profileId,
				identities: group.identities,
				connections: deriveConnectionsFromIdentities(group.identities),
				selected: false,
				expanded: false
			}));

		// Preserve selection and expansion state across progressive provider arrivals and reloads
		const previouslySelectedProfiles = new Set<string>();
		const previouslySelectedIdentities = new Set<string>();
		const previouslyExpandedProfiles = new Set<string>();
		for (const friend of this.friends) {
			if (friend.selected) {
				previouslySelectedProfiles.add(friend.profileId);
				for (const id of friend.identities) {
					previouslySelectedIdentities.add(identityKey(id));
				}
			}
			if (friend.expanded) {
				previouslyExpandedProfiles.add(friend.profileId);
			}
		}

		this.friends = combineFriendProfiles(restoredGroups, incomingFriends).map((profile) => ({
			...profile,
			selected:
				previouslySelectedProfiles.has(profile.profileId) ||
				profile.identities.some((id) => previouslySelectedIdentities.has(identityKey(id))),
			expanded: previouslyExpandedProfiles.has(profile.profileId)
		}));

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
				this.loadedSteamFriends = res.friends.map((friend) => {
					const identity: IdentityRef = {
						platform: 'steam',
						accountId: friend.steamId,
						displayName: friend.name,
						avatar: friend.avatar,
						isPrivate: friend.isPrivate,
						qcoopUserId: friend.qcoopUserId ?? null,
						qcoopUsername: friend.qcoopUsername ?? null
					};
					return {
						profileId: `steam:${friend.steamId}`,
						identities: [identity],
						connections: deriveConnectionsFromIdentities([identity]),
						selected: false,
						expanded: false
					};
				});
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
				this.loadedEpicFriends = (res.synced ? res.friends : []).map((friend) => {
					const identity: IdentityRef = {
						platform: 'epic',
						accountId: friend.accountId,
						displayName: friend.displayName,
						avatar: null,
						qcoopUserId: friend.qcoopUserId,
						qcoopUsername: friend.qcoopUsername
					};
					return {
						profileId: `epic:${friend.accountId}`,
						identities: [identity],
						connections: deriveConnectionsFromIdentities([identity]),
						selected: false,
						expanded: false
					};
				});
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

	async loadCatalogRecommendations(tagsArg?: string[]): Promise<void> {
		const tags = tagsArg ?? getTopPlayedTags(this.allUserGames, 6);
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

	toggleFriendExpanded(profileId: string): void {
		this.friends = this.friends.map((profile) =>
			profile.profileId === profileId ? { ...profile, expanded: !profile.expanded } : profile
		);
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
					this.friendNotices = {
						...this.friendNotices,
						[key]: 'Private Steam profile — game library is hidden.'
					};
					this.markIdentityPrivate(key);
				} else if (this.friendNotices[key]) {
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
			if (!identity.qcoopUserId) {
				this.friendNotices = {
					...this.friendNotices,
					[key]: 'Not on QuickCoop yet — ask them to sign in to share their Epic library.'
				};
				this.identityLibraries = {
					...this.identityLibraries,
					[key]: { appIds: new Set(), nameKeys: new Set() }
				};
				return;
			}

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

	mergeFriends(sourceProfileId: string, targetProfileId: string): boolean {
		const source = this.friends.find((f) => f.profileId === sourceProfileId);
		const target = this.friends.find((f) => f.profileId === targetProfileId);
		if (!source || !target) return false;

		if (!this.canMergePlatforms) {
			this.mergeNotice = 'Connect both Steam and Epic Games to merge friend profiles.';
			return false;
		}

		const check = canMergeProfiles(source, target, 2);
		if (!check.ok) {
			this.mergeNotice = check.reason;
			return false;
		}

		const mergedIdentities = mergeProfileIdentities(source, target);
		const mergedProfile: FriendProfile = {
			profileId: target.profileId,
			identities: mergedIdentities,
			connections: deriveConnectionsFromIdentities(
				mergedIdentities,
				source.connections.hasGamePass || target.connections.hasGamePass
			),
			selected: source.selected || target.selected,
			expanded: true
		};

		this.friends = this.friends
			.filter((profile) => profile.profileId !== sourceProfileId)
			.map((profile) => (profile.profileId === targetProfileId ? mergedProfile : profile));

		this.persistMergedGroups();
		this.mergeNotice = `Merged ${getProfileDisplayName(source)} into ${getProfileDisplayName(target)}.`;

		if (mergedProfile.selected) {
			void this.ensureFriendLibrariesLoaded(mergedProfile);
		}
		return true;
	}

	unmergeFriend(profileId: string): void {
		const target = this.friends.find((f) => f.profileId === profileId);
		if (!target || target.identities.length <= 1 || isAccountLinked(target)) return;

		const splitProfiles: FriendProfile[] = target.identities.map((id) => ({
			profileId: `${id.platform}:${id.accountId}`,
			identities: [{ ...id }],
			connections: deriveConnectionsFromIdentities([id]),
			selected: false,
			expanded: false
		}));

		const next: FriendProfile[] = [];
		for (const profile of this.friends) {
			if (profile.profileId === profileId) {
				next.push(...splitProfiles);
			} else {
				next.push(profile);
			}
		}

		this.friends = next;
		this.persistMergedGroups();
		this.mergeNotice = 'Merged profile split back into separate accounts.';
	}

	clearMergeNotice(): void {
		this.mergeNotice = null;
	}

	private persistMergedGroups(): void {
		// Account links are rebuilt from QuickCoop accounts on every load; only manual links are kept.
		const mergedFriendGroups: MergedFriendGroup[] = this.friends
			.filter((profile) => profile.identities.length > 1 && !isAccountLinked(profile))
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
		const cleanSpecs: PlayerSystemSpecs = {
			os: specs.os,
			cpuTier: Math.max(1, Math.min(5, Math.round(specs.cpuTier))),
			gpuTier: Math.max(1, Math.min(5, Math.round(specs.gpuTier))),
			ramGb: Math.max(2, Math.round(specs.ramGb)),
			vramGb: Math.max(1, Math.round(specs.vramGb)),
			storageGb: Math.max(10, Math.round(specs.storageGb))
		};
		if (participantId === 'self') {
			sessionStore.setPlayerSpecs(cleanSpecs);
			return;
		}
		this.playerSpecsById = {
			...this.playerSpecsById,
			[participantId]: cleanSpecs
		};
	}

	applyHardwarePreset(tier: 'low' | 'mid' | 'high', participantId = 'self'): void {
		this.updateParticipantSpecs(participantId, { ...HARDWARE_TIER_PRESETS[tier] });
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
