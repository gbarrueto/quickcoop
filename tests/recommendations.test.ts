import { describe, expect, it } from 'vitest';
import { toLibrarySnapshot } from '../src/lib/domain/matching';
import {
	almostOwnedPaidGames,
	buildTagWeights,
	buildUserRecommendations,
	maxMissingForAlmostOwned,
	scoreRecommendationCandidate,
	type PartyPlayer
} from '../src/lib/domain/recommendations';
import type { GameTag } from '../src/lib/domain/game-tags';
import type { SteamFamily } from '../src/lib/domain/steam-family';
import type { GameCard, GamePrice, RecommendedGame } from '../src/lib/types';

function owned(
	appId: number,
	name: string,
	tags: GameTag[],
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

function cand(appId: number, name: string, categories: GameTag[], rating: number): RecommendedGame {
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
			owned(10, 'Deep Rock Galactic', ['coop', 'shooter'], 1800, 95),
			owned(20, 'Portal 2', ['coop', 'puzzle'], 900, 98),
			owned(30, 'Left 4 Dead 2', ['coop', 'shooter'], 600, 90),
			owned(40, 'Short Indie', ['indie'], 15, 75)
		];

		const catalogCandidates = [
			cand(10, 'Deep Rock Galactic', ['coop', 'shooter'], 99),
			cand(999999, 'Portal 2™', ['coop', 'puzzle'], 99),
			cand(101, 'Helldivers 2', ['coop', 'shooter'], 92),
			cand(102, 'Payday 2', ['coop', 'shooter'], 70),
			cand(103, 'Farming Sim', ['simulation'], 60),
			cand(101, 'Helldivers 2', ['coop'], 92)
		];

		const recs = buildUserRecommendations(ownedGames, catalogCandidates);

		expect(recs.slice(0, 3).map((r) => r.name)).toEqual([
			'Deep Rock Galactic',
			'Portal 2',
			'Left 4 Dead 2'
		]);
		expect(recs.slice(3).map((r) => r.name)).toEqual(['Helldivers 2', 'Payday 2', 'Farming Sim']);
	});

	it('weights earlier ranked tags higher than later ones, deduplicates repeated candidate tags, and ignores invalid ratings', () => {
		const weights = buildTagWeights(['coop', 'coop', 'shooter', 'puzzle']);
		expect(weights.get('coop')).toBe(1);
		expect(weights.get('shooter')).toBe(0.95);
		expect(weights.get('puzzle')).toBe(0.9);

		const topTagMatch = scoreRecommendationCandidate(['coop', 'coop'], weights, 80);
		const lowerTagMatch = scoreRecommendationCandidate(['puzzle'], weights, 80);
		expect(topTagMatch).toBeGreaterThan(lowerTagMatch);

		// Repeated tags must not double-count, and NaN/negative ratings must not corrupt the score.
		expect(scoreRecommendationCandidate(['coop', 'coop'], weights, Number.NaN)).toBe(1);
		expect(scoreRecommendationCandidate(['coop'], weights, -50)).toBe(1);
		expect(scoreRecommendationCandidate(['coop'], weights, 250)).toBe(3);
	});
});

const PAID_PRICE: GamePrice = {
	currency: 'USD',
	initial: 1999,
	final: 1999,
	discountPercent: 0,
	formatted: '$19.99'
};

const FREE_PRICE: GamePrice = {
	currency: 'USD',
	initial: 0,
	final: 0,
	discountPercent: 0,
	formatted: 'Free'
};

function paidCard(appId: number, name: string, overrides: Partial<GameCard> = {}): GameCard {
	return {
		appId,
		storeGameId: String(appId),
		name,
		imageUrl: '',
		platform: 'steam',
		tags: ['coop'],
		rating: 85,
		price: PAID_PRICE,
		...overrides
	};
}

function partyPlayer(
	id: string,
	owns: GameCard[],
	options: { outsideFamily?: GameCard[]; family?: SteamFamily; isPrivate?: boolean } = {}
): PartyPlayer {
	const library = toLibrarySnapshot(owns);
	if (options.isPrivate) library.isPrivate = true;
	return {
		id,
		player: {
			library,
			outsideFamily: toLibrarySnapshot(options.outsideFamily ?? []),
			family: options.family
		}
	};
}

function makeFamily(
	id: string,
	members: string[],
	apps: Record<number, { owners: string[]; shareable?: boolean }>
): SteamFamily {
	return {
		id,
		memberSteamIds: members,
		apps: new Map(
			Object.entries(apps).map(([appId, app]) => [
				Number(appId),
				{ ownerSteamIds: app.owners, shareable: app.shareable ?? true }
			])
		)
	};
}

describe('almostOwnedPaidGames', () => {
	it('applies the 2/3 threshold for groups of 1, 2, 3, 4, 6, and 8 and orders by fewest missing then rating', () => {
		expect([1, 2, 3, 4, 6, 8].map(maxMissingForAlmostOwned)).toEqual([0, 0, 1, 1, 2, 2]);

		const gameA = paidCard(10, 'Missing One High Rating', { rating: 95 });
		const gameB = paidCard(20, 'Missing Two', { rating: 99 });
		const gameC = paidCard(30, 'Missing Three Too Many', { rating: 99 });

		// Group of 2: 1 of 2 is excluded (50% < 2/3)
		const duo = [partyPlayer('p1', [gameA]), partyPlayer('p2', [])];
		expect(almostOwnedPaidGames([gameA], duo)).toEqual([]);

		// Group of 6: allows up to 2 missing, excludes 3 missing, and puts 1 missing before 2 missing
		const sixPlayers = [
			partyPlayer('p1', [gameA, gameB, gameC]),
			partyPlayer('p2', [gameA, gameB, gameC]),
			partyPlayer('p3', [gameA, gameB, gameC]),
			partyPlayer('p4', [gameA, gameB]),
			partyPlayer('p5', [gameA]),
			partyPlayer('p6', [])
		];

		expect(almostOwnedPaidGames([gameC, gameB, gameA], sixPlayers)).toEqual([
			{ game: gameA, ownedCount: 5, missingPlayerIds: ['p6'] },
			{ game: gameB, ownedCount: 4, missingPlayerIds: ['p5', 'p6'] }
		]);

		// Group of 8: allows up to 2 missing (6/8) and rejects 3 missing (5/8)
		const eightPlayers = [
			...sixPlayers,
			partyPlayer('p7', [gameA, gameB]),
			partyPlayer('p8', [gameA, gameB])
		];
		expect(almostOwnedPaidGames([gameA, gameB, gameC], eightPlayers)).toEqual([
			{ game: gameA, ownedCount: 7, missingPlayerIds: ['p6'] },
			{ game: gameB, ownedCount: 6, missingPlayerIds: ['p5', 'p6'] }
		]);
	});

	it('excludes free, unpriced, invalid-price, single-player, and fully playable games, ignores private libraries, and merges cross-store duplicates', () => {
		const freeGame = paidCard(1, 'Dota 2', { price: FREE_PRICE });
		const noPriceGame = paidCard(2, 'Unknown Price Co-op', { price: null });
		const badPriceGame = paidCard(3, 'Corrupt Price', {
			price: { ...PAID_PRICE, final: Number.NaN }
		});
		const singlePlayer = paidCard(4, 'Hollow Knight', { tags: ['metroidvania'] });
		const alreadyShared = paidCard(5, 'Portal 2');
		const crossStoreSteam = paidCard(620, 'Left 4 Dead 2', { tags: ['shooter'] });
		const crossStoreEpic = paidCard(1_555_000_000, 'Left 4 Dead 2™', {
			platform: 'epic',
			price: null,
			tags: ['coop', 'online-coop']
		});
		const emptyInvalid = paidCard(0, '   ');

		const players = [
			partyPlayer('p1', [
				freeGame,
				noPriceGame,
				badPriceGame,
				singlePlayer,
				alreadyShared,
				crossStoreSteam
			]),
			partyPlayer('p2', [
				freeGame,
				noPriceGame,
				badPriceGame,
				singlePlayer,
				alreadyShared,
				crossStoreEpic
			]),
			partyPlayer('p3', [alreadyShared]),
			// Private friend must not count as missing or shrink ownership ratio
			partyPlayer('p4-private', [], { isPrivate: true })
		];

		const res = almostOwnedPaidGames(
			[
				freeGame,
				noPriceGame,
				badPriceGame,
				singlePlayer,
				alreadyShared,
				crossStoreSteam,
				crossStoreEpic,
				emptyInvalid
			],
			players
		);

		expect(res).toHaveLength(1);
		expect(res[0].game.name).toBe('Left 4 Dead 2');
		expect(res[0].ownedCount).toBe(2);
		expect(res[0].missingPlayerIds).toEqual(['p3']);
	});

	it('accounts for Steam Family copy shortages so borrowers who cannot play simultaneously are counted as missing', () => {
		const coOpGame = paidCard(620, 'Portal 2');
		const nonShareable = paidCard(730, 'Locked Co-op', { familySharing: false });

		// Case A: 3 family members with 2 copies -> each can play alone, NOT at once.
		// Borrower ('bob') must be reported as missing even when ordered before owners.
		const twoCopyFamily = makeFamily('fam-1', ['alice', 'bob', 'caro'], {
			620: { owners: ['alice', 'caro'] },
			730: { owners: ['alice', 'caro'], shareable: false }
		});
		const familyParty = [
			partyPlayer('bob', [], { family: twoCopyFamily }),
			partyPlayer('alice', [coOpGame, nonShareable], { family: twoCopyFamily }),
			partyPlayer('caro', [coOpGame, nonShareable], { family: twoCopyFamily })
		];
		expect(almostOwnedPaidGames([coOpGame, nonShareable], familyParty)).toEqual([
			{ game: nonShareable, ownedCount: 2, missingPlayerIds: ['bob'] },
			{ game: coOpGame, ownedCount: 2, missingPlayerIds: ['bob'] }
		]);

		// Case B: 2 family members sharing 1 copy + 1 outsider without the game.
		// Individually 2/3 can play, but only 1/3 can play simultaneously -> must be excluded (2 missing).
		const oneCopyFamily = makeFamily('fam-2', ['alice', 'bob'], {
			620: { owners: ['alice'] }
		});
		const mixedShortage = [
			partyPlayer('alice', [coOpGame], { family: oneCopyFamily }),
			partyPlayer('bob', [], { family: oneCopyFamily }),
			partyPlayer('dani', [])
		];
		expect(almostOwnedPaidGames([coOpGame], mixedShortage)).toEqual([]);

		// Case C: same 1-copy family, but Bob also owns outside the family (Epic) -> 2/3 can play together.
		const mixedWithEpic = [
			partyPlayer('alice', [coOpGame], { family: oneCopyFamily }),
			partyPlayer('bob', [coOpGame], { outsideFamily: [coOpGame], family: oneCopyFamily }),
			partyPlayer('dani', [])
		];
		expect(almostOwnedPaidGames([coOpGame], mixedWithEpic)).toEqual([
			{ game: coOpGame, ownedCount: 2, missingPlayerIds: ['dani'] }
		]);
	});

	it('handles 8 players with 2,000 games each accurately', () => {
		const sharedSix = paidCard(999_001, 'Planted Six Of Eight', { rating: 90 });
		const sharedSeven = paidCard(999_002, 'Planted Seven Of Eight', { rating: 88 });
		const allCandidates: GameCard[] = [sharedSix, sharedSeven];
		const players: PartyPlayer[] = [];

		for (let p = 0; p < 8; p += 1) {
			const ownedByPlayer: GameCard[] = [];
			for (let g = 0; g < 1998; g += 1) {
				const uniqueId = p * 10_000 + g + 1;
				const card = paidCard(uniqueId, `Unique Game ${uniqueId}`);
				ownedByPlayer.push(card);
				allCandidates.push(card);
			}
			if (p < 6) ownedByPlayer.push(sharedSix);
			if (p < 7) ownedByPlayer.push(sharedSeven);
			players.push(partyPlayer(`p${p + 1}`, ownedByPlayer));
		}

		const result = almostOwnedPaidGames(allCandidates, players);
		expect(result.map((r) => ({ name: r.game.name, missing: r.missingPlayerIds }))).toEqual([
			{ name: 'Planted Seven Of Eight', missing: ['p8'] },
			{ name: 'Planted Six Of Eight', missing: ['p7', 'p8'] }
		]);
	});
});
