import { describe, expect, it } from 'vitest';
import { toLibrarySnapshot } from '../src/lib/domain/matching';
import {
	buildSteamFamily,
	checkPlayTogether,
	type MatchPlayer,
	type SteamFamily
} from '../src/lib/domain/steam-family';
import type { GameCard } from '../src/lib/types';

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

function member(fam: SteamFamily, owns: GameCard[] = [], offSteam: GameCard[] = []): MatchPlayer {
	return {
		library: toLibrarySnapshot([...owns, ...offSteam]),
		offSteam: toLibrarySnapshot(offSteam),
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

	it('lends one copy to a single member playing with friends outside the family', () => {
		const fam = family({ 620: { owners: ['ana'] } });
		const outsider: MatchPlayer = { library: toLibrarySnapshot([PAID]), offSteam: none };
		const outsiderWithout: MatchPlayer = { library: none, offSteam: none };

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
		const me: MatchPlayer = { library: none, offSteam: none, family: basic };
		expect(checkPlayTogether(PAID, [me])).toBe('ok');
		expect(checkPlayTogether({ ...PAID, familySharing: false }, [me])).toBe('missing');
	});
});
