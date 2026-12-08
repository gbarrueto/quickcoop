import { describe, expect, it } from 'vitest';
import { buildUserRecommendations } from '../src/lib/domain/recommendations';
import type { GameCard, RecommendedGame } from '../src/lib/types';

function makeOwned(overrides: Partial<GameCard> = {}): GameCard {
	return {
		appId: 100,
		storeGameId: '100',
		name: 'Owned Game',
		imageUrl: 'https://example.com/owned.jpg',
		platform: 'steam',
		tags: ['Action'],
		rating: 80,
		players: null,
		playtimeMinutes: 60,
		...overrides
	};
}

function makeCandidate(overrides: Partial<RecommendedGame> = {}): RecommendedGame {
	return {
		appId: 500,
		name: 'Catalog Candidate',
		imageUrl: 'https://example.com/cand.jpg',
		categories: ['Action'],
		rating: 80,
		description: 'A great game',
		price: '$19.99',
		...overrides
	};
}

describe('recommendations domain logic', () => {
	it('prioritizes top-played owned games, excludes owned cross-store titles, deduplicates candidates, and ranks by tag overlap + real rating', () => {
		const ownedGames: GameCard[] = [
			makeOwned({
				appId: 10,
				name: 'Deep Rock Galactic',
				tags: ['Co-op', 'FPS', 'Sci-Fi'],
				playtimeMinutes: 1800,
				rating: 95
			}),
			makeOwned({
				appId: 20,
				name: 'Portal 2',
				tags: ['Co-op', 'Puzzle'],
				playtimeMinutes: 900,
				rating: 98
			}),
			makeOwned({
				appId: 30,
				name: 'Left 4 Dead 2',
				tags: ['Co-op', 'FPS'],
				playtimeMinutes: 600,
				rating: 90
			}),
			makeOwned({
				appId: 40,
				name: 'Short Indie',
				tags: ['Indie'],
				playtimeMinutes: 15,
				rating: 75
			})
		];

		const catalogCandidates: RecommendedGame[] = [
			makeCandidate({
				appId: 10,
				name: 'Deep Rock Galactic',
				categories: ['Co-op', 'FPS'],
				rating: 99
			}),
			makeCandidate({
				appId: 999999,
				name: 'Portal 2™',
				categories: ['Co-op', 'Puzzle'],
				rating: 99
			}),
			makeCandidate({
				appId: 101,
				name: 'Helldivers 2',
				categories: ['Co-op', 'FPS', 'Sci-Fi'],
				rating: 92
			}),
			makeCandidate({
				appId: 102,
				name: 'Payday 2',
				categories: ['Co-op', 'FPS'],
				rating: 70
			}),
			makeCandidate({
				appId: 103,
				name: 'Farming Sim',
				categories: ['Simulation'],
				rating: 60
			}),
			makeCandidate({
				appId: 101,
				name: 'Helldivers 2',
				categories: ['Co-op'],
				rating: 92
			})
		];

		const recs = buildUserRecommendations(ownedGames, catalogCandidates);

		expect(recs.slice(0, 3).map((r) => r.name)).toEqual([
			'Deep Rock Galactic',
			'Portal 2',
			'Left 4 Dead 2'
		]);
		expect(recs.slice(3).map((r) => r.name)).toEqual(['Helldivers 2', 'Payday 2', 'Farming Sim']);
	});
});
