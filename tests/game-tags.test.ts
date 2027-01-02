import { expect, it } from 'vitest';
import {
	genres,
	isMultiplayer,
	isUnknownLabel,
	playModes,
	toGameTags
} from '../src/lib/domain/game-tags';

it('gives one tag to the same thing that Steam, Epic, IGDB and Xbox write differently', () => {
	expect(toGameTags(['Role-playing (RPG)', 'RPG', 'Role playing'])).toEqual(['rpg']);
	expect(toGameTags(['TURN BASED', 'Turn-Based'])).toEqual(['turn-based']);
	expect(toGameTags(['ROGUE LIKE', 'Rogue-Lite'])).toEqual(['roguelike', 'roguelite']);
	expect(toGameTags(['Action & adventure', 'action'])).toEqual(['action', 'adventure']);
});

it('finds a game that only names how it is co-op under co-op too', () => {
	expect(toGameTags(['LAN Co-op'])).toEqual(['coop', 'local-coop']);
	expect(toGameTags(['Shared/Split Screen PvP'])).not.toContain('coop');
});

it('knows a multiplayer game by any label of IGDB or Steam, and not by where it is sold', () => {
	for (const label of ['Co-operative', 'Battle Royale', 'Multi-player', 'Massively Multiplayer']) {
		expect(isMultiplayer(toGameTags([label])), label).toBe(true);
	}
	expect(isMultiplayer(toGameTags(['Single Player', 'Cross Platform']))).toBe(false);
});

it('splits the tags of a card into ways to play and genres, with the broad genres last', () => {
	const tags = toGameTags(['Indie', 'Action', 'Single-player', 'Shared/Split Screen Co-op']);
	expect(playModes(tags)).toEqual(['local-coop', 'split-screen']);
	expect(genres(tags)).toEqual(['action', 'indie']);
	expect(playModes(toGameTags(['MMO']))).toEqual(['multiplayer']);
});

it('reports a label nobody has decided about, and not the ones left out on purpose', () => {
	expect(['Deckbuilder', 'Video Production', 'RPG', 'rpg'].filter(isUnknownLabel)).toEqual([
		'Deckbuilder'
	]);
});
