import { describe, expect, it } from 'vitest';
import { toLibrarySnapshot } from '../src/lib/domain/matching';
import { steamFamilyFromApps, type MatchPlayer } from '../src/lib/domain/steam-family';
import {
	buildWishlistRecommendations,
	type WishlistPartyMember
} from '../src/lib/domain/wishlists';
import type { GameCard } from '../src/lib/types';

function makeGame(appId: number, name: string, overrides: Partial<GameCard> = {}): GameCard {
	return {
		appId,
		storeGameId: String(appId),
		name,
		imageUrl: `https://steam.cdn/${appId}.jpg`,
		platform: 'steam',
		tags: ['Action', 'Online Co-op'],
		coopModes: ['Online Co-op'],
		rating: 85,
		price: {
			currency: 'USD',
			initial: 1999,
			final: 1999,
			discountPercent: 0,
			formatted: '$19.99'
		},
		...overrides
	};
}

function makePlayer(
	games: Array<{ appId: number; name: string }> = [],
	overrides: Partial<MatchPlayer> = {}
): MatchPlayer {
	const library = toLibrarySnapshot(games);
	return {
		library,
		outsideFamily: library,
		...overrides
	};
}

describe('buildWishlistRecommendations', () => {
	it('counts a merged friend with two Steam accounts once with their best priority and orders ranked before unranked (0)', () => {
		const gameA = makeGame(100, 'Alpha Co-op', { rating: 80 });
		const gameB = makeGame(200, 'Beta Co-op', { rating: 90 });
		const gameC = makeGame(300, 'Gamma Co-op', { rating: 95 });
		const gameD = makeGame(400, 'Delta Co-op', { rating: 75 });
		const gameE = makeGame(500, 'Epsilon Co-op', { rating: 75 });

		const party: WishlistPartyMember[] = [
			{ id: 'self', player: makePlayer(), steamIds: ['76561198000000001'] },
			{
				id: 'friend:merged',
				player: makePlayer(),
				steamIds: ['76561198000000002', '76561198000000003']
			}
		];

		const picks = buildWishlistRecommendations({
			games: [gameA, gameB, gameC, gameD, gameE],
			party,
			wishlistsBySteamId: {
				'76561198000000001': [{ appId: 100, priority: 0 }],
				// Merged friend has gameA on both accounts (0 and 4), gameB at 0 and 2, gameC only unranked (0).
				'76561198000000002': [
					{ appId: 100, priority: 0 },
					{ appId: 200, priority: 0 },
					{ appId: 300, priority: 0 },
					{ appId: 500, priority: 0 }
				],
				'76561198000000003': [
					{ appId: 100, priority: 4 },
					{ appId: 200, priority: 2 },
					{ appId: 400, priority: 0 }
				]
			}
		});

		// gameA has 2 distinct members (self + friend:merged, not 3).
		// Among 1-member games: gameB (priority 2) beats gameC (unranked 0 despite higher rating),
		// and among unranked ties, gameC (rating 95) beats Delta/Epsilon (rating 75, alphabetical tie-break).
		expect(picks.map((p) => [p.game.appId, p.interestedMemberIds])).toEqual([
			[100, ['self', 'friend:merged']],
			[200, ['friend:merged']],
			[300, ['friend:merged']],
			[400, ['friend:merged']],
			[500, ['friend:merged']]
		]);
	});

	it('excludes games everyone can play, non-co-op, free, almost-owned, family copy shortages and uncataloged appIds', () => {
		const shared = makeGame(10, 'Already Shared');
		const singlePlayer = makeGame(20, 'Solo Story', { tags: ['Singleplayer'], coopModes: [] });
		const freeCoop = makeGame(30, 'Free Arena', {
			price: { currency: 'USD', initial: 0, final: 0, discountPercent: 0, formatted: 'Free' }
		});
		const almostOwned = makeGame(40, 'Almost Owned');
		const lackingCopies = makeGame(50, 'Family Shortage');
		const kept = makeGame(60, 'Upcoming Co-op', { price: null });

		const family = steamFamilyFromApps(
			'fam-1',
			['76561198000000001', '76561198000000002'],
			[{ appId: 50, ownerSteamIds: ['76561198000000001'], shareable: true }]
		);

		const party: WishlistPartyMember[] = [
			{
				id: 'self',
				player: makePlayer([shared, lackingCopies], {
					outsideFamily: toLibrarySnapshot([shared]),
					family
				}),
				steamIds: ['76561198000000001']
			},
			{
				id: 'friend:1',
				player: makePlayer([shared], {
					outsideFamily: toLibrarySnapshot([shared]),
					family
				}),
				steamIds: ['76561198000000002']
			}
		];

		const picks = buildWishlistRecommendations({
			games: [shared, singlePlayer, freeCoop, almostOwned, lackingCopies, kept],
			party,
			excludedGames: [almostOwned],
			wishlistsBySteamId: {
				'76561198000000001': [
					{ appId: 10, priority: 1 },
					{ appId: 20, priority: 2 },
					{ appId: 30, priority: 3 },
					{ appId: 40, priority: 4 },
					{ appId: 50, priority: 5 },
					{ appId: 60, priority: 6 },
					{ appId: 999999, priority: 1 }
				]
			}
		});

		expect(picks.map((p) => p.game.appId)).toEqual([60]);
	});

	it('returns empty for a party of one, and still recommends a friend wishlist when the player has no Steam account', () => {
		const wanted = makeGame(413150, 'Stardew Valley');
		const ownedOnEpic = makeGame(548430, 'Deep Rock Galactic');

		const solo = buildWishlistRecommendations({
			games: [wanted],
			party: [{ id: 'self', player: makePlayer(), steamIds: ['76561198000000001'] }],
			wishlistsBySteamId: { '76561198000000001': [{ appId: 413150, priority: 1 }] }
		});
		expect(solo).toEqual([]);

		const noSteamSelf = buildWishlistRecommendations({
			games: [wanted, ownedOnEpic],
			party: [
				{
					id: 'self',
					player: makePlayer([{ appId: 1_123_456_789, name: 'Deep Rock Galactic' }]),
					steamIds: []
				},
				{
					id: 'qcoop:friend',
					player: makePlayer([ownedOnEpic]),
					steamIds: ['76561198000000002']
				}
			],
			wishlistsBySteamId: {
				'76561198000000002': [
					{ appId: 413150, priority: 1 },
					{ appId: 548430, priority: 2 }
				]
			}
		});

		expect(noSteamSelf).toEqual([{ game: wanted, interestedMemberIds: ['qcoop:friend'] }]);
	});
});
