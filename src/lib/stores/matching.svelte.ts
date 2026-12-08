import { apiClient, ApiError } from '$lib/api-client';
import { loadLocalState, saveLocalState, type MergedFriendGroup } from '$lib/domain/local-state';
import { queryClient, queryKeys } from '$lib/query-client';
import {
	buildSelectedLibrarySets,
	canMergeProfiles,
	dedupeGameCards,
	filterGamesByCategories,
	filterSharedGames,
	getAvailableCategories,
	hashIdFromString,
	identityKey,
	mergeFriendProfiles,
	mergeProfileIdentities,
	toLibrarySnapshot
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

	loadingLibraries = $state(false);
	loadingFriends = $state(false);
	loadingRecommendations = $state(false);
	loadError = $state<string | null>(null);
	ownSteamPrivate = $state(false);
	ownSteamFriendsPrivate = $state(false);
	mergeNotice = $state<string | null>(null);

	selectedCategories = $state<string[]>([]);
	categoryFilterMode = $state<CategoryFilterMode>('or');
	coopOnly = $state(false);

	playerSpecsById = $state<Record<string, PlayerSystemSpecs>>({});
	requirementsCache = $state<Record<string, ParsedRequirements>>({});
	loadingRequirementsFor = $state<string | null>(null);
	requirementsError = $state<string | null>(null);

	private loadedSignature = '';
	private loadSeq = 0;

	constructor() {
		sessionStore.registerLogoutCleanup(() => this.reset());
	}

	reset(): void {
		this.loadSeq += 1;
		this.steamGames = [];
		this.epicGames = [];
		this.gamePassGames = [];
		this.catalogCandidates = [];
		this.friends = [];
		this.identityLibraries = {};
		this.loadingFriendIds = {};
		this.friendNotices = {};
		this.loadingLibraries = false;
		this.loadingFriends = false;
		this.loadingRecommendations = false;
		this.loadError = null;
		this.ownSteamPrivate = false;
		this.ownSteamFriendsPrivate = false;
		this.mergeNotice = null;
		this.selectedCategories = [];
		this.categoryFilterMode = 'or';
		this.coopOnly = false;
		this.playerSpecsById = {};
		this.requirementsCache = {};
		this.loadingRequirementsFor = null;
		this.requirementsError = null;
		this.loadedSignature = '';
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

	selectedProfiles = $derived(this.friends.filter((friend) => friend.selected));

	selectedLibrarySets = $derived(
		buildSelectedLibrarySets(this.selectedProfiles, this.identityLibraries, this.gamePassGames)
	);

	sharedGames = $derived(filterSharedGames(this.allUserGames, this.selectedLibrarySets));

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

	private currentAccountSignature(): string {
		const importedTitles = sessionStore.importedGames
			.map((game) => `${game.appId ?? ''}:${game.title.trim().toLowerCase()}`)
			.join('|');
		return JSON.stringify({
			userId: sessionStore.user?.id ?? 'guest',
			steamId: sessionStore.steamId,
			epicAccountId: sessionStore.epicAccountId,
			hasGamePass: sessionStore.hasGamePass,
			importedTitles
		});
	}

	async loadAll(force = false): Promise<void> {
		const signature = this.currentAccountSignature();
		if (!force && signature === this.loadedSignature) {
			return;
		}
		const seq = ++this.loadSeq;
		this.loadedSignature = signature;

		const steamId = sessionStore.steamId;
		const epicAccountId = sessionStore.epicAccountId;
		const hasGamePass = sessionStore.hasGamePass;

		if (force) {
			this.identityLibraries = {};
			this.friendNotices = {};
			await Promise.all([
				steamId ? queryClient.invalidateQueries({ queryKey: ['steam'] }) : Promise.resolve(),
				epicAccountId ? queryClient.invalidateQueries({ queryKey: ['epic'] }) : Promise.resolve(),
				hasGamePass
					? queryClient.invalidateQueries({ queryKey: queryKeys.gamepass })
					: Promise.resolve()
			]);
			if (seq !== this.loadSeq) return;
		}

		this.loadingLibraries = true;
		this.loadingFriends = true;
		this.loadError = null;
		this.ownSteamPrivate = false;
		this.ownSteamFriendsPrivate = false;

		const errors: string[] = [];
		let epicUnauthorized = false;

		const steamLibPromise = steamId
			? queryClient
					.fetchQuery({
						queryKey: queryKeys.steamLibrary(steamId),
						queryFn: () => apiClient.steamLibrary(steamId),
						staleTime: 10 * 60_000
					})
					.then((res) => ({ games: res.games, isPrivate: res.isPrivate }))
					.catch((err: unknown) => {
						errors.push(err instanceof Error ? err.message : 'Failed to load Steam library');
						return { games: [] as GameCard[], isPrivate: false };
					})
			: Promise.resolve({ games: [] as GameCard[], isPrivate: false });

		const epicLibPromise = epicAccountId
			? queryClient
					.fetchQuery({
						queryKey: queryKeys.epicLibrary(epicAccountId),
						queryFn: () => apiClient.epicLibrary(),
						staleTime: 10 * 60_000
					})
					.then((res) => res.games)
					.catch((err: unknown) => {
						if (err instanceof ApiError && err.status === 401) {
							if (!epicUnauthorized) {
								epicUnauthorized = true;
								errors.push(
									'Your Epic Games session expired. Reconnect Epic Games to load your library and friends.'
								);
							}
						} else {
							errors.push(err instanceof Error ? err.message : 'Failed to load Epic library');
						}
						return [] as GameCard[];
					})
			: Promise.resolve([] as GameCard[]);

		const gamePassPromise = hasGamePass
			? queryClient
					.fetchQuery({
						queryKey: queryKeys.gamepass,
						queryFn: () => apiClient.gamePassCatalog(),
						staleTime: 30 * 60_000
					})
					.then((res) => res.games)
					.catch((err: unknown) => {
						errors.push(err instanceof Error ? err.message : 'Failed to load Game Pass catalog');
						return [] as GameCard[];
					})
			: Promise.resolve([] as GameCard[]);

		const steamFriendsPromise = steamId
			? queryClient
					.fetchQuery({
						queryKey: queryKeys.steamFriends(steamId),
						queryFn: () => apiClient.steamFriends(steamId),
						staleTime: 10 * 60_000
					})
					.then((res): { friends: FriendProfile[]; isPrivate: boolean } => ({
						isPrivate: res.isPrivate,
						friends: res.friends.map((friend) => {
							const identity: IdentityRef = {
								platform: 'steam',
								accountId: friend.steamId,
								displayName: friend.name,
								avatar: friend.avatar,
								isPrivate: friend.isPrivate
							};
							return {
								profileId: `steam:${friend.steamId}`,
								identities: [identity],
								connections: deriveConnectionsFromIdentities([identity]),
								selected: false,
								expanded: false
							};
						})
					}))
					.catch((err: unknown): { friends: FriendProfile[]; isPrivate: boolean } => {
						errors.push(err instanceof Error ? err.message : 'Failed to load Steam friends');
						return { friends: [], isPrivate: false };
					})
			: Promise.resolve<{ friends: FriendProfile[]; isPrivate: boolean }>({
					friends: [],
					isPrivate: false
				});

		const epicFriendsPromise = epicAccountId
			? queryClient
					.fetchQuery({
						queryKey: queryKeys.epicFriends(epicAccountId),
						queryFn: () => apiClient.epicFriends(),
						staleTime: 10 * 60_000
					})
					.then((res): FriendProfile[] =>
						res.friends.map((friend) => {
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
						})
					)
					.catch((err: unknown): FriendProfile[] => {
						if (err instanceof ApiError && err.status === 401) {
							if (!epicUnauthorized) {
								epicUnauthorized = true;
								errors.push(
									'Your Epic Games session expired. Reconnect Epic Games to load your library and friends.'
								);
							}
						} else {
							errors.push(err instanceof Error ? err.message : 'Failed to load Epic friends');
						}
						return [];
					})
			: Promise.resolve<FriendProfile[]>([]);

		const [steamLibRes, epicGamesRes, gamePassGamesRes, steamFriendsRes, epicFriends] =
			await Promise.all([
				steamLibPromise,
				epicLibPromise,
				gamePassPromise,
				steamFriendsPromise,
				epicFriendsPromise
			]);

		if (seq !== this.loadSeq) {
			return;
		}

		this.steamGames = steamLibRes.games;
		this.ownSteamPrivate = steamLibRes.isPrivate;
		this.epicGames = epicGamesRes;
		this.gamePassGames = gamePassGamesRes;
		this.ownSteamFriendsPrivate = steamFriendsRes.isPrivate;
		this.loadingLibraries = false;

		if (epicUnauthorized) {
			sessionStore.setEpicAccountId(null);
		}

		const incomingFriends = [...steamFriendsRes.friends, ...epicFriends];
		const incomingKeys = new Set<string>();
		for (const profile of incomingFriends) {
			for (const id of profile.identities) {
				incomingKeys.add(identityKey(id));
			}
		}

		const connectedFriendPlatforms = new Set<'steam' | 'epic'>();
		if (steamId) connectedFriendPlatforms.add('steam');
		if (epicAccountId && !epicUnauthorized) connectedFriendPlatforms.add('epic');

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

		// Preserve selection state if loadAll(true) was called again
		const previouslySelected = new Set(
			this.friends.filter((f) => f.selected).map((f) => f.profileId)
		);

		this.friends = mergeFriendProfiles(restoredGroups, incomingFriends).map((profile) => ({
			...profile,
			selected: previouslySelected.has(profile.profileId)
		}));

		this.loadingFriends = false;

		for (const profile of this.friends) {
			if (profile.selected) {
				void this.ensureFriendLibrariesLoaded(profile);
			}
		}

		if (errors.length > 0) {
			this.loadError = errors[0];
			this.loadedSignature = '';
		}

		void this.loadCatalogRecommendations();
	}

	async loadCatalogRecommendations(): Promise<void> {
		const tags = getTopPlayedTags(this.allUserGames, 6);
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
					sessionStore.setEpicAccountId(null);
					this.friendNotices = {
						...this.friendNotices,
						[key]: 'Your Epic Games session expired. Reconnect Epic Games to load friend libraries.'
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
		if (!target || target.identities.length <= 1) return;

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
		const mergedFriendGroups: MergedFriendGroup[] = this.friends
			.filter((profile) => profile.identities.length > 1)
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
