import { browser } from '$app/environment';
import { api, unwrap } from '$lib/api-client';
import {
	friendLibraries,
	friendMatchPlayer,
	getInitials,
	getProfileAvatar,
	getProfileDisplayName
} from '$lib/domain/friends';
import {
	countGamesBySource,
	dedupeGameCards,
	filterGamesByCategories,
	filterGamesBySources,
	freeGamesNotShared,
	gameSources,
	rankGameLabels,
	sortGames,
	toLibrarySnapshot,
	type GameSort,
	type LibrarySource,
	type SourceLibrary
} from '$lib/domain/matching';
import { loadLocalState, saveLocalState } from '$lib/domain/local-state';
import { sortGamesByGroupPlaytime } from '$lib/domain/playtime';
import { almostOwnedPaidGames, buildUserRecommendations } from '$lib/domain/recommendations';
import {
	buildWishlistRecommendations,
	STEAM_WISHLIST_MAX_ACCOUNTS,
	type WishlistEntry
} from '$lib/domain/wishlists';
import {
	checkPlayTogether,
	familyOf,
	filterPlayableTogether,
	gamesLackingCopies,
	gamesOutsideFamily,
	playersBorrowing,
	type MatchPlayer,
	type SteamFamily
} from '$lib/domain/steam-family';
import * as m from '$lib/paraglide/messages.js';
import { SOURCE_META, type StoreId } from '$lib/platforms';
import { reactiveQuery } from '$lib/query-client.svelte';
import { familyStore } from '$lib/stores/family.svelte';
import { friendsStore } from '$lib/stores/friends.svelte';
import { gameVisibilityStore } from '$lib/stores/game-visibility.svelte';
import { libraryStore } from '$lib/stores/library.svelte';
import { secondAccountsStore } from '$lib/stores/second-accounts.svelte';
import { ratedGames } from '$lib/stores/ratings.svelte';
import { sessionStore } from '$lib/stores/session.svelte';
import type {
	CategoryFilterMode,
	FriendLibrarySnapshot,
	FriendProfile,
	GameCard,
	WishedGame
} from '$lib/types';

/** Someone in the party, as shown next to a game. */
export type PartyMember = {
	id: string;
	name: string;
	initials: string;
	avatar: string | null;
};

/** The games the party has in common, the filters on them and the picks to suggest. */
const ALMOST_OWNED_LIMIT = 6;
const WISHED_GAMES_LIMIT = 6;

class MatchingStore {
	selectedCategories = $state<string[]>([]);
	categoryFilterMode = $state<CategoryFilterMode>('or');
	coopOnly = $state(false);
	private selectedSources = $state<LibrarySource[]>([]);
	#sort = $state<GameSort>(browser ? loadLocalState().gameSort : 'library');

	constructor() {
		sessionStore.registerLogoutCleanup(() => {
			this.selectedCategories = [];
			this.categoryFilterMode = 'or';
			this.coopOnly = false;
			this.selectedSources = [];
			this.#sort = 'library';
		});
	}

	/** Every Steam family in play: the player's own first, then those of friends in the party. */
	private families = $derived<SteamFamily[]>([
		...(familyStore.ownFamily ? [familyStore.ownFamily] : []),
		...familyStore.partyFamilies
	]);

	private gamePassSnapshot = $derived(toLibrarySnapshot(libraryStore.games.xbox));

	/** Steam app ids of games the player plays through their family, not their own license. */
	borrowedAppIds = $derived(new Set(familyStore.lendableGames.map((game) => game.appId)));

	/**
	 * The second account each game comes from, keyed by platform and app id, for games the
	 * player's main accounts don't have.
	 */
	secondAccountOf = $derived.by<Map<string, string>>(() => {
		const main = new Set(
			[...libraryStore.games.steam, ...libraryStore.games.epic].map(
				(game) => `${game.platform}:${game.appId}`
			)
		);
		return new Map([...secondAccountsStore.sourceNames].filter(([key]) => !main.has(key)));
	});

	private ownOutsideFamily = $derived(
		gamesOutsideFamily(
			[
				...libraryStore.ownedGames.epic,
				...libraryStore.ownedGames.xbox,
				...libraryStore.importedGameCards
			],
			secondAccountsStore.of('steam').map((account) => ({
				steamId: account.accountId,
				games: secondAccountsStore.libraries[account.id] ?? []
			})),
			familyStore.ownFamily
		)
	);

	/** The player and the selected friends whose library can be read. */
	private party = $derived.by<
		Array<{ member: PartyMember; player: MatchPlayer; steamIds: string[] }>
	>(() => {
		const party: Array<{ member: PartyMember; player: MatchPlayer; steamIds: string[] }> = [
			{
				member: {
					id: 'self',
					name: m.common_you(),
					initials: getInitials(sessionStore.user?.name ?? m.common_you()),
					avatar: sessionStore.user?.profileImage ?? null
				},
				player: {
					library: libraryStore.ownLibrarySnapshot,
					outsideFamily: this.ownOutsideFamily,
					family: familyStore.ownFamily ?? undefined,
					borrowed: familyStore.borrowedSnapshot
				},
				steamIds: sessionStore.steamId ? [sessionStore.steamId] : []
			}
		];
		for (const profile of friendsStore.selectedProfiles) {
			const player = friendMatchPlayer(
				profile,
				friendsStore.identityLibraries,
				friendsStore.secondLibraries,
				this.familyOfFriend(profile),
				friendsStore.borrowedBy(profile)
			);
			if (!player) continue;
			const name = getProfileDisplayName(profile);
			party.push({
				member: {
					id: profile.profileId,
					name,
					initials: getInitials(name),
					avatar: getProfileAvatar(profile)
				},
				player,
				steamIds: friendsStore.steamIdsOf(profile)
			});
		}
		return party;
	});
	private players = $derived(this.party.map((entry) => entry.player));

	partyMembers = $derived(this.party.map((entry) => entry.member));

	/** Everyone in the party, always in the same order, with whether they have `game`. */
	partyFor(game: GameCard): Array<{ member: PartyMember; has: boolean }> {
		return this.party.map(({ member, player }) => ({
			member,
			has: checkPlayTogether(game, [player]) === 'ok'
		}));
	}

	/** Who plays `game` on a loan whose owner is unknown, and may be in the party. */
	borrowersOf(game: GameCard): PartyMember[] {
		const borrowing = new Set(playersBorrowing(game, this.players));
		return this.party.filter((entry) => borrowing.has(entry.player)).map((entry) => entry.member);
	}

	private familyOfFriend(profile: FriendProfile): SteamFamily | undefined {
		const steamIds = profile.identities
			.filter((identity) => identity.platform === 'steam')
			.map((identity) => identity.accountId);
		return familyOf(steamIds, this.families);
	}

	/** Every game the player can play: their own and those their Steam family lends them. */
	playableGames = $derived(
		dedupeGameCards([...libraryStore.allUserGames, ...familyStore.lendableGames])
	);

	/**
	 * Games the whole party can play at once. With a Steam family in play, borrowed games count
	 * and each family can only play as many copies as it holds.
	 */
	sharedGames = $derived(filterPlayableTogether(this.playableGames, this.players));

	/** The free Steam games of the selected friends, whose libraries come without prices. */
	#friendFreeQuery = reactiveQuery<GameCard[]>(() => {
		const appIds = friendsStore.isLoadingAnySelectedFriend ? [] : friendsStore.selectedSteamAppIds;
		return {
			queryKey: ['steam', 'free-games', sessionStore.user?.id ?? null, appIds],
			queryFn: async () =>
				(await unwrap(api.steam['free-games'].$post({ json: { appIds } }))).games,
			staleTime: 10 * 60_000,
			enabled: browser && appIds.length > 0
		};
	});

	private freeCandidates = $derived.by(() => {
		if (friendsStore.selectedProfiles.length === 0) return [];
		const friendGames = [
			...friendsStore.selectedDetailedGames,
			...(this.#friendFreeQuery.current.data ?? [])
		].filter((game) => gameVisibilityStore.isVisible(game));
		return freeGamesNotShared([...this.playableGames, ...friendGames], this.sharedGames);
	});
	#ratedFree = ratedGames(() => this.freeCandidates);

	/** Free games someone in the party has and someone else lacks; anyone can get them. */
	freeGames = $derived(this.#ratedFree.current);

	private unavailableGames = $derived(gamesLackingCopies(this.playableGames, this.players));

	/** The player's own libraries, by where the games come from. */
	private ownSources = $derived<SourceLibrary[]>([
		{ source: 'steam', library: toLibrarySnapshot(libraryStore.ownedGames.steam) },
		{ source: 'family', library: toLibrarySnapshot(familyStore.lendableGames) },
		{ source: 'epic', library: toLibrarySnapshot(libraryStore.ownedGames.epic) },
		{ source: 'import', library: toLibrarySnapshot(libraryStore.importedGameCards) },
		{ source: 'gamepass', library: this.gamePassSnapshot }
	]);

	/** The stores, besides the one on its card, where the player has the game too. */
	otherStoresOf(game: GameCard): StoreId[] {
		const stores = gameSources(game, this.ownSources).flatMap((source) => {
			if (source === 'import') return [];
			if (source === 'gamepass') return ['xbox' as const];
			return [source === 'family' ? ('steam' as const) : source];
		});
		return [...new Set<StoreId>(stores)].filter((store) => store !== game.platform);
	}

	/** The sources to filter by; empty when every game comes from the same one. */
	availableSources = $derived.by<LibrarySource[]>(() => {
		const found = new Set(
			[
				...this.sharedGames,
				...this.freeGames,
				...this.unavailableGames.map((entry) => entry.game)
			].flatMap((game) => gameSources(game, this.ownSources))
		);
		if (found.size < 2) return [];
		return (Object.keys(SOURCE_META) as LibrarySource[]).filter((source) => found.has(source));
	});

	/** The chosen sources that are still on offer. */
	activeSources = $derived(
		this.availableSources.filter((source) => this.selectedSources.includes(source))
	);

	hasActiveFilters = $derived(
		this.selectedCategories.length > 0 || this.activeSources.length > 0 || this.coopOnly
	);

	/** How each party member owns the shared games, keyed by profileId ('self' for the user). */
	partySourceCounts = $derived.by<Record<string, Partial<Record<LibrarySource, number>>>>(() => {
		const counts: Record<string, Partial<Record<LibrarySource, number>>> = {
			self: countGamesBySource(this.sharedGames, this.ownSources)
		};
		for (const profile of friendsStore.selectedProfiles) {
			const family = this.familyOfFriend(profile);
			counts[profile.profileId] = countGamesBySource(this.sharedGames, [
				...friendLibraries(profile, friendsStore.identityLibraries, friendsStore.secondLibraries),
				{
					source: 'family' as const,
					library: family ? familyLibrary(family) : friendsStore.borrowedBy(profile)
				}
			]);
		}
		return counts;
	});

	availableCategories = $derived(rankGameLabels(this.sharedGames));

	visibleGames = $derived(this.applyFilters(this.sharedGames));
	visibleFreeGames = $derived(this.applyFilters(this.freeGames));
	visibleUnavailableGames = $derived.by(() => {
		const entries = new Map(this.unavailableGames.map((entry) => [entry.game, entry]));
		return this.applyFilters([...entries.keys()]).map((game) => entries.get(game)!);
	});

	private applyFilters(games: GameCard[]): GameCard[] {
		const inCategories = filterGamesByCategories(
			games,
			this.selectedCategories,
			this.categoryFilterMode,
			this.coopOnly
		);
		const filtered = filterGamesBySources(inCategories, this.activeSources, this.ownSources);
		return this.#sort === 'playtime'
			? sortGamesByGroupPlaytime(filtered, this.playedLibraries)
			: sortGames(filtered, this.#sort);
	}

	/** Each party member's games with their hours. */
	private playedLibraries = $derived([
		libraryStore.allUserGames,
		...friendsStore.selectedProfiles.map((profile) => friendsStore.gamesOf(profile))
	]);

	/** Paid games of the player that all but a few of the party can already play. */
	almostOwnedGames = $derived.by<GameCard[]>(() => {
		const unavailable = new Set(this.unavailableGames.map((entry) => entry.game));
		return almostOwnedPaidGames(
			this.playableGames.filter((game) => !unavailable.has(game)),
			this.party.map(({ member, player }) => ({ id: member.id, player }))
		)
			.slice(0, ALMOST_OWNED_LIMIT)
			.map((entry) => entry.game);
	});

	private wishlistSteamIds = $derived.by<string[]>(() => {
		if (
			friendsStore.selectedProfiles.length === 0 ||
			friendsStore.isLoadingAnySelectedFriend ||
			this.party.length < 2 ||
			(!sessionStore.user && !sessionStore.steamId)
		) {
			return [];
		}
		const ids = new Set<string>();
		for (const entry of this.party) {
			for (const steamId of entry.steamIds) ids.add(steamId);
		}
		return [...ids].toSorted().slice(0, STEAM_WISHLIST_MAX_ACCOUNTS);
	});

	#wishlistsQuery = reactiveQuery<{
		games: GameCard[];
		wishlists: Record<string, WishlistEntry[]>;
	}>(() => {
		const steamIds = this.wishlistSteamIds;
		return {
			queryKey: [
				'steam',
				'wishlists',
				sessionStore.user?.id ?? null,
				sessionStore.steamId ?? null,
				steamIds
			],
			queryFn: () => unwrap(api.steam.wishlists.$post({ json: { steamIds } })),
			staleTime: 10 * 60_000,
			enabled: browser && steamIds.length > 0
		};
	});

	/** Co-op games on the Steam wishlists of people in the party, excluding already shown picks. */
	#ratedWished = ratedGames(() => this.#wishlistsQuery.current.data?.games ?? []);

	wishedGames = $derived.by<WishedGame[]>(() => {
		if (this.wishlistSteamIds.length === 0) return [];
		const data = this.#wishlistsQuery.current.data;
		if (!data) return [];
		return buildWishlistRecommendations({
			games: this.#ratedWished.current.filter((game) => gameVisibilityStore.isVisible(game)),
			wishlistsBySteamId: data.wishlists,
			party: this.party.map(({ member, player, steamIds }) => ({
				id: member.id,
				player,
				steamIds
			})),
			excludedGames: [...this.almostOwnedGames, ...this.unavailableGames.map((entry) => entry.game)]
		}).slice(0, WISHED_GAMES_LIMIT);
	});

	recommendedGames = $derived(
		buildUserRecommendations(libraryStore.allUserGames, libraryStore.catalogCandidates)
	);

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

	get sort(): GameSort {
		return this.#sort;
	}

	set sort(sort: GameSort) {
		this.#sort = sort;
		saveLocalState({ gameSort: sort });
	}

	toggleSource(source: LibrarySource): void {
		this.selectedSources = this.activeSources.includes(source)
			? this.activeSources.filter((active) => active !== source)
			: [...this.activeSources, source];
	}

	clearFilters(): void {
		this.selectedCategories = [];
		this.selectedSources = [];
		this.coopOnly = false;
	}
}

/** The games a family can lend, as a library. */
function familyLibrary(family: SteamFamily): FriendLibrarySnapshot {
	const appIds = new Set<number>();
	for (const [appId, app] of family.apps) if (app.shareable) appIds.add(appId);
	return { appIds, nameKeys: new Set() };
}

export const matchingStore = new MatchingStore();
