import { expect, it } from 'vitest';
import { genres, playModes } from '../src/lib/domain/play-modes';

it("reads Steam's combined labels as the ways to play they name, and leaves them out of the genres", () => {
	const game = {
		tags: ['Action', 'Single-player', 'Shared/Split Screen Co-op'],
		coopModes: ['Online Co-op', 'Cross-Platform Multiplayer']
	};
	expect(playModes(game)).toEqual(['online', 'local', 'split', 'cross']);
	expect(genres(game)).toEqual(['Action']);
	expect(playModes({ tags: ['MMO'] })).toEqual(['multi']);
});
