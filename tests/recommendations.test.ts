import { describe, expect, it } from 'vitest';
import { buildUserRecommendations } from '../src/lib/domain/recommendations';
import type { GameCard, RecommendedGame } from '../src/lib/types';

function owned(
	appId: number,
	name: string,
	tags: string[],
	playtimeMinutes: number,
	rating: number
): GameCard {
	return {
		appId,
		storeGameId: String(appId),
		name,
		imageUrl: 'https://example.com/owned.jpg',
		platform: 'steam',
		tags,
		rating,
		playtimeMinutes
	};
}

function cand(appId: number, name: string, categories: string[], rating: number): RecommendedGame {
	return {
		appId,
		name,
		imageUrl: 'https://example.com/cand.jpg',
		categories,
		rating,
		description: 'A great game',
		price: '$19.99'
	};
}

describe('recommendations domain logic', () => {
	it('prioritizes top-played owned games, excludes owned cross-store titles, deduplicates candidates, and ranks by tag overlap + real rating', () => {
		const ownedGames = [
			owned(10, 'Deep Rock Galactic', ['Co-op', 'FPS', 'Sci-Fi'], 1800, 95),
			owned(20, 'Portal 2', ['Co-op', 'Puzzle'], 900, 98),
			owned(30, 'Left 4 Dead 2', ['Co-op', 'FPS'], 600, 90),
			owned(40, 'Short Indie', ['Indie'], 15, 75)
		];

		const catalogCandidates = [
			cand(10, 'Deep Rock Galactic', ['Co-op', 'FPS'], 99),
			cand(999999, 'Portal 2™', ['Co-op', 'Puzzle'], 99),
			cand(101, 'Helldivers 2', ['Co-op', 'FPS', 'Sci-Fi'], 92),
			cand(102, 'Payday 2', ['Co-op', 'FPS'], 70),
			cand(103, 'Farming Sim', ['Simulation'], 60),
			cand(101, 'Helldivers 2', ['Co-op'], 92)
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
