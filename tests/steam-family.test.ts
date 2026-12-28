import { describe, expect, it } from 'vitest';
import { friendMatchPlayer } from '../src/lib/domain/friends';
import { toLibrarySnapshot } from '../src/lib/domain/matching';
import {
	buildSteamFamily,
	checkPlayTogether,
	gamesLackingCopies,
	gamesOutsideFamily,
	playersBorrowing,
	type MatchPlayer,
	type SteamFamily
} from '../src/lib/domain/steam-family';
import type { FriendProfile, GameCard } from '../src/lib/types';

const PAID: GameCard = {
	appId: 620,
	storeGameId: '620',
	name: 'Portal 2',
	imageUrl: '',
	platform: 'steam',
	tags: [],
	rating: null,
	price: { currency: 'USD', initial: 999, final: 999, discountPercent: 0, formatted: '$9.99' }
};
const FREE: GameCard = {
	...PAID,
	appId: 570,
	storeGameId: '570',
	name: 'Dota 2',
	price: { currency: 'USD', initial: 0, final: 0, discountPercent: 0, formatted: 'Free' }
};

const none = toLibrarySnapshot([]);

function family(apps: Record<number, { owners: string[]; shareable?: boolean }>): SteamFamily {
	return {
		id: 'fam-1',
		memberSteamIds: ['ana', 'beto', 'caro'],
		apps: new Map(
			Object.entries(apps).map(([appId, app]) => [
				Number(appId),
				{ ownerSteamIds: app.owners, shareable: app.shareable ?? true }
			])
		)
	};
}

function member(
	fam: SteamFamily,
	owns: GameCard[] = [],
	outsideFamily: GameCard[] = []
): MatchPlayer {
	return {
		library: toLibrarySnapshot([...owns, ...outsideFamily]),
		outsideFamily: toLibrarySnapshot(outsideFamily),
		family: fam
	};
}

describe('Steam family copies', () => {
	it('does not let two family members share one copy at the same time', () => {
		const fam = family({ 620: { owners: ['ana'] } });
		const players = [member(fam, [PAID]), member(fam)];

		expect(checkPlayTogether(PAID, players)).toBe('not-enough-copies');

		const twoCopies = family({ 620: { owners: ['ana', 'beto'] } });
		expect(checkPlayTogether(PAID, [member(twoCopies, [PAID]), member(twoCopies, [PAID])])).toBe(
			'ok'
		);
	});

	it('lets a member who has the game on another store play without using a family copy', () => {
		const fam = family({ 620: { owners: ['ana'] } });
		const players = [member(fam, [PAID]), member(fam, [], [PAID])];

		expect(checkPlayTogether(PAID, players)).toBe('ok');
	});

	it("counts a friend's copy on a Steam account outside the family, but not one inside it", () => {
		const fam = family({ 620: { owners: ['ana'] } });
		const beto: FriendProfile = {
			profileId: 'steam:beto',
			selected: true,
			identities: [
				{ platform: 'steam', accountId: 'beto', displayName: 'Beto', qcoopUserId: 'u-beto' }
			]
		};
		const owns = toLibrarySnapshot([PAID]);
		const checkWith = (
			libraries: Parameters<typeof friendMatchPlayer>[1],
			second: Parameters<typeof friendMatchPlayer>[2],
			profile = beto
		) =>
			checkPlayTogether(PAID, [
				member(fam, [PAID]),
				friendMatchPlayer(profile, libraries, second, fam)!
			]);

		expect(checkWith({ 'steam:beto': none }, { 'u-beto': { steam: owns } })).toBe('ok');
		expect(checkWith({ 'steam:beto': none }, { 'u-beto': { steamFamily: owns } })).toBe(
			'not-enough-copies'
		);

		const merged: FriendProfile = {
			...beto,
			identities: [
				...beto.identities,
				{ platform: 'steam', accountId: 'beto-alt', displayName: 'Beto alt' }
			]
		};
		expect(checkWith({ 'steam:beto': none, 'steam:beto-alt': owns }, {}, merged)).toBe('ok');
	});

	it("counts the player's copy on a second account outside the family, but not one inside it", () => {
		const fam = family({ 620: { owners: ['beto'] } });
		const checkWithSecond = (steamId: string) =>
			checkPlayTogether(PAID, [
				{
					library: toLibrarySnapshot([PAID]),
					outsideFamily: gamesOutsideFamily([], [{ steamId, games: [PAID] }], fam),
					family: fam
				},
				member(fam, [PAID])
			]);

		expect(checkWithSecond('ana-alt')).toBe('ok');
		expect(checkWithSecond('caro')).toBe('not-enough-copies');
	});

	it('reports a lack of copies only when every player has access to the game', () => {
		const fam = family({ 620: { owners: ['ana'] } });
		const pair = [member(fam, [PAID]), member(fam)];
		expect(gamesLackingCopies([PAID], pair)).toEqual([{ game: PAID, copies: 1, needed: 2 }]);

		// Their own family has no copy at all, so one more copy in the first would not be enough.
		const otherFamily: SteamFamily = { ...family({}), id: 'fam-2', memberSteamIds: ['dani'] };
		expect(gamesLackingCopies([PAID], [...pair, member(otherFamily)])).toEqual([]);
	});

	it('lends one copy to a single member playing with friends outside the family', () => {
		const fam = family({ 620: { owners: ['ana'] } });
		const outsider: MatchPlayer = { library: toLibrarySnapshot([PAID]), outsideFamily: none };
		const outsiderWithout: MatchPlayer = { library: none, outsideFamily: none };

		expect(checkPlayTogether(PAID, [member(fam), outsider])).toBe('ok');
		expect(checkPlayTogether(PAID, [member(fam), outsiderWithout])).toBe('missing');
	});

	it('never lends a game Family Sharing excludes', () => {
		const fam = family({ 620: { owners: ['ana', 'beto'], shareable: false } });

		expect(checkPlayTogether(PAID, [member(fam, [PAID]), member(fam)])).toBe('missing');
	});

	it('lets any number of members play a free game', () => {
		const fam = family({ 570: { owners: ['ana'] } });

		expect(checkPlayTogether(FREE, [member(fam, [FREE]), member(fam), member(fam)])).toBe('ok');
	});

	it('does not lend a game the checked card says is excluded, even if member libraries did not say', () => {
		// Friend libraries are read without store details, so the family can't tell on its own.
		const basic = buildSteamFamily('fam', [
			{ steamId: 'owner', games: [{ appId: PAID.appId }] },
			{ steamId: 'me', games: [] }
		]);
		const me: MatchPlayer = { library: none, outsideFamily: none, family: basic };
		expect(checkPlayTogether(PAID, [me])).toBe('ok');
		expect(checkPlayTogether({ ...PAID, familySharing: false }, [me])).toBe('missing');
	});
});

it('a game on loan from an unknown owner can be played, marked, and never counts as a copy', () => {
	const owner: MatchPlayer = { library: toLibrarySnapshot([PAID]), outsideFamily: none };
	const borrower: MatchPlayer = {
		library: none,
		outsideFamily: none,
		borrowed: toLibrarySnapshot([PAID])
	};
	expect(checkPlayTogether(PAID, [owner, borrower])).toBe('ok');
	expect(playersBorrowing(PAID, [owner, borrower])).toEqual([borrower]);

	// Once the family is known, its single copy decides.
	const fam = family({ 620: { owners: ['ana'] } });
	const known = [member(fam, [PAID]), { ...borrower, family: fam }];
	expect(checkPlayTogether(PAID, known)).toBe('not-enough-copies');
	expect(playersBorrowing(PAID, known)).toEqual([]);
});
