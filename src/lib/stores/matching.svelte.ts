import { friendLibraries } from '$lib/domain/friends';
import {
	countGamesBySource,
	dedupeGameCards,
	filterGamesByCategories,
	filterSharedGames,
	getAvailableCategories,
	mergeLibrarySnapshots,
	toLibrarySnapshot,
	type LibrarySource,
	type SourceLibrary
} from '$lib/domain/matching';
import { buildUserRecommendations } from '$lib/domain/recommendations';
import {
	familyOf,
	filterPlayableTogether,
	type MatchPlayer,
	type SteamFamily
} from '$lib/domain/steam-family';
import { familyStore } from '$lib/stores/family.svelte';
import { friendsStore } from '$lib/stores/friends.svelte';
import { libraryStore } from '$lib/stores/library.svelte';
import { secondAccountsStore } from '$lib/stores/second-accounts.svelte';
import { sessionStore } from '$lib/stores/session.svelte';
import type { CategoryFilterMode, FriendLibrarySnapshot, FriendProfile } from '$lib/types';

/** The games the party has in common, the filters on them and the picks to suggest. */
class MatchingStore {
	selectedCategories = $state<string[]>([]);
	categoryFilterMode = $state<CategoryFilterMode>('or');
	coopOnly = $state(false);

	constructor() {
		sessionStore.registerLogoutCleanup(() => this.reset());
	}

	reset(): void {
		this.selectedCategories = [];
		this.categoryFilterMode = 'or';
		this.coopOnly = false;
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

	private ownOffSteam = $derived(
		toLibrarySnapshot([
			...libraryStore.ownedGames.epic,
			...libraryStore.ownedGames.xbox,
			...libraryStore.importedGameCards
		])
	);

	/** The party for the family copy rules; friends whose library can't be read don't count. */
	private players = $derived.by<MatchPlayer[]>(() => {
		const players: MatchPlayer[] = [
			{
				library: toLibrarySnapshot(libraryStore.allUserGames),
				offSteam: this.ownOffSteam,
				family: familyStore.ownFamily ?? undefined
			}
		];
		friendsStore.selectedProfiles.forEach((profile, index) => {
			const library = friendsStore.selectedLibrarySets[index];
			if (!library || library.isPrivate) return;
			players.push({
				library,
				offSteam: mergeLibrarySnapshots(
					friendLibraries(profile, friendsStore.identityLibraries, friendsStore.secondLibraries)
						.filter((entry) => entry.source !== 'steam')
						.map((entry) => entry.library)
				),
				family: this.familyOfFriend(profile)
			});
		});
		return players;
	});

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
	sharedGames = $derived(
		this.families.length === 0
			? filterSharedGames(libraryStore.allUserGames, friendsStore.selectedLibrarySets)
			: filterPlayableTogether(this.playableGames, this.players)
	);

	/** How each party member owns the shared games, keyed by profileId ('self' for the user). */
	partySourceCounts = $derived.by<Record<string, Partial<Record<LibrarySource, number>>>>(() => {
		const own: SourceLibrary[] = [
			{ source: 'steam', library: toLibrarySnapshot(libraryStore.ownedGames.steam) },
			{ source: 'family', library: toLibrarySnapshot(familyStore.lendableGames) },
			{ source: 'epic', library: toLibrarySnapshot(libraryStore.ownedGames.epic) },
			{ source: 'import', library: toLibrarySnapshot(libraryStore.importedGameCards) },
			{ source: 'gamepass', library: this.gamePassSnapshot }
		];
		const counts: Record<string, Partial<Record<LibrarySource, number>>> = {
			self: countGamesBySource(this.sharedGames, own)
		};
		for (const profile of friendsStore.selectedProfiles) {
			const family = this.familyOfFriend(profile);
			counts[profile.profileId] = countGamesBySource(this.sharedGames, [
				...friendLibraries(profile, friendsStore.identityLibraries, friendsStore.secondLibraries),
				...(family ? [{ source: 'family' as const, library: familyLibrary(family) }] : [])
			]);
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
}

/** The games a family can lend, as a library. */
function familyLibrary(family: SteamFamily): FriendLibrarySnapshot {
	const appIds = new Set<number>();
	for (const [appId, app] of family.apps) if (app.shareable) appIds.add(appId);
	return { appIds, nameKeys: new Set() };
}

export const matchingStore = new MatchingStore();
