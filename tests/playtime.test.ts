import { describe, expect, it } from 'vitest';
import { sortGamesByGroupPlaytime, type PlaytimeEntry } from '../src/lib/domain/playtime';
import type { GameCard } from '../src/lib/types';

function card(appId: number, name: string, rating: number | null = null): GameCard {
	return {
		appId,
		storeGameId: String(appId),
		name,
		imageUrl: '',
		platform: 'steam',
		tags: ['Co-op'],
		rating
	};
}

function entry(appId: number, name: string, playtimeMinutes?: number): PlaytimeEntry {
	return { appId, name, playtimeMinutes };
}

describe('sortGamesByGroupPlaytime', () => {
	it('prevents one player with thousands of hours from outranking a game the whole group plays', () => {
		const whaleGame = card(10, 'Solo Whale');
		const groupGame = card(20, 'Group Favorite');
		const duoGame = card(30, 'Duo Favorite');

		const players: PlaytimeEntry[][] = [
			[
				entry(10, 'Solo Whale', 180_000), // 3,000h
				entry(20, 'Group Favorite', 600), // 10h
				entry(30, 'Duo Favorite', 480) // 8h
			],
			[
				entry(10, 'Solo Whale', 0),
				entry(20, 'Group Favorite', 600),
				entry(30, 'Duo Favorite', 480)
			],
			[entry(10, 'Solo Whale', 0), entry(20, 'Group Favorite', 600), entry(30, 'Duo Favorite', 0)],
			[entry(10, 'Solo Whale', 0), entry(20, 'Group Favorite', 600), entry(30, 'Duo Favorite', 0)]
		];

		const ordered = sortGamesByGroupPlaytime([whaleGame, duoGame, groupGame], players);
		expect(ordered.map((g) => g.name)).toEqual(['Group Favorite', 'Duo Favorite', 'Solo Whale']);

		// Also holds for a 2-player group: [6h, 6h] beats [5000h, 0h].
		const twoPlayerWhale = card(100, 'Two Player Whale');
		const twoPlayerShared = card(200, 'Two Player Shared');
		const twoPlayers: PlaytimeEntry[][] = [
			[entry(100, 'Two Player Whale', 300_000), entry(200, 'Two Player Shared', 360)],
			[entry(100, 'Two Player Whale', 0), entry(200, 'Two Player Shared', 360)]
		];
		expect(
			sortGamesByGroupPlaytime([twoPlayerWhale, twoPlayerShared], twoPlayers).map((g) => g.name)
		).toEqual(['Two Player Shared', 'Two Player Whale']);
	});

	it('excludes players with hidden Steam playtime (all zeros) or Epic-only libraries from dragging a game down', () => {
		const epicCrossGame = card(10, 'Played On Steam By One');
		const unplayedBySecond = card(20, 'Known Zero By Second');

		const players: PlaytimeEntry[][] = [
			// Visible Steam playtime
			[
				entry(10, 'Played On Steam By One', 1200), // 20h
				entry(20, 'Known Zero By Second', 1200) // 20h
			],
			// Visible Steam playtime: owns game 10 only on Epic (no hours), game 20 on Steam with 0h
			[
				entry(999, 'Some Other Steam Game', 600),
				entry(1_000_000_010, 'Played On Steam By One', undefined),
				entry(20, 'Known Zero By Second', 0)
			],
			// Steam user with hidden total playtime (every game reports 0)
			[
				entry(10, 'Played On Steam By One', 0),
				entry(20, 'Known Zero By Second', 0),
				entry(999, 'Some Other Steam Game', 0)
			],
			// Epic-only user (no playtime anywhere)
			[entry(1_000_000_010, 'Played On Steam By One'), entry(1_000_000_020, 'Known Zero By Second')]
		];

		// Game 10 has [20h, no data, no data, no data] -> mean over known = s(20h).
		// Game 20 has [20h, 0h, no data, no data] -> mean over known = s(20h) / 2.
		const ordered = sortGamesByGroupPlaytime([unplayedBySecond, epicCrossGame], players);
		expect(ordered.map((g) => g.name)).toEqual(['Played On Steam By One', 'Known Zero By Second']);
	});

	it('matches cross-store titles by normalized name and takes max valid playtime per player without double-counting duplicates', () => {
		const portal = card(620, 'Portal 2');
		const borderlands = card(49520, 'Borderlands 2');

		const players: PlaytimeEntry[][] = [
			[
				// Same game across two Steam accounts + Epic copy without playtime: max is 600, not 1000
				entry(620, 'Portal 2', 400),
				entry(620, 'Portal 2', 600),
				entry(1_555_000_001, 'Portal 2™', undefined),
				// Higher single-account playtime (800 > 600, but 800 < 400+600)
				entry(49520, 'Borderlands 2', 800)
			],
			[
				// Matches Portal 2 only via normalized name (different store id)
				entry(1_555_000_002, 'Portal 2!', 500),
				entry(49520, 'Borderlands 2', 500)
			]
		];

		const ordered = sortGamesByGroupPlaytime([portal, borderlands], players);
		expect(ordered.map((g) => g.name)).toEqual(['Borderlands 2', 'Portal 2']);
	});

	it('handles solo groups, empty libraries, appId 0, empty names, negative/NaN minutes, and deterministic tiebreaks without mutating input', () => {
		const zeroIdNamed = card(0, 'Zero AppId Named', 80);
		const emptyNameWithId = card(777, '', 70);
		const bothInvalid = card(0, '   ', 99);
		const tieHighRating = card(300, 'Beta Game', 90);
		const tieLowRating = card(301, 'Alpha Game', 60);
		const tieSameRatingA = card(302, 'Delta Game', 60);

		const input = [
			tieLowRating,
			bothInvalid,
			zeroIdNamed,
			tieSameRatingA,
			emptyNameWithId,
			tieHighRating
		];
		const snapshot = [...input];

		// Solo player + empty/private player, with corrupt negative/NaN values mixed in.
		const players: PlaytimeEntry[][] = [
			[
				entry(0, 'Zero AppId Named', -500),
				entry(0, 'Zero AppId Named', 120),
				entry(777, '', Number.NaN),
				entry(777, '', 300),
				entry(0, '!!!', 9999), // must not collide with bothInvalid
				entry(300, 'Beta Game', Number.POSITIVE_INFINITY)
			],
			[]
		];

		const ordered = sortGamesByGroupPlaytime(input, players);
		expect(input).toEqual(snapshot);
		expect(ordered.map((g) => `${g.appId}:${g.name}`)).toEqual([
			'777:',
			'0:Zero AppId Named',
			'0:   ',
			'300:Beta Game',
			'301:Alpha Game',
			'302:Delta Game'
		]);
	});
});
