import { friendLibraries } from '$lib/domain/friends';
import {
	countGamesBySource,
	filterGamesByCategories,
	filterSharedGames,
	getAvailableCategories,
	toLibrarySnapshot,
	type LibrarySource,
	type SourceLibrary
} from '$lib/domain/matching';
import { buildUserRecommendations } from '$lib/domain/recommendations';
import { friendsStore } from '$lib/stores/friends.svelte';
import { libraryStore } from '$lib/stores/library.svelte';
import { sessionStore } from '$lib/stores/session.svelte';
import type { CategoryFilterMode } from '$lib/types';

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

	sharedGames = $derived(
		filterSharedGames(libraryStore.allUserGames, friendsStore.selectedLibrarySets)
	);

	private gamePassSnapshot = $derived(toLibrarySnapshot(libraryStore.games.xbox));

	/** How each party member owns the shared games, keyed by profileId ('self' for the user). */
	partySourceCounts = $derived.by<Record<string, Partial<Record<LibrarySource, number>>>>(() => {
		const own: SourceLibrary[] = [
			{ source: 'steam', library: toLibrarySnapshot(libraryStore.games.steam) },
			{ source: 'epic', library: toLibrarySnapshot(libraryStore.games.epic) },
			{ source: 'import', library: toLibrarySnapshot(libraryStore.importedGameCards) },
			{ source: 'gamepass', library: this.gamePassSnapshot }
		];
		const counts: Record<string, Partial<Record<LibrarySource, number>>> = {
			self: countGamesBySource(this.sharedGames, own)
		};
		for (const profile of friendsStore.selectedProfiles) {
			counts[profile.profileId] = countGamesBySource(
				this.sharedGames,
				friendLibraries(profile, friendsStore.identityLibraries)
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

export const matchingStore = new MatchingStore();
