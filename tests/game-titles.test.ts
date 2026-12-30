import { expect, it } from 'vitest';
import { baseGameTitle, isSameGameTitle } from '../src/lib/domain/game-titles';

it('finds the game behind its editions and test builds, without joining a game to its sequel', () => {
	expect(isSameGameTitle('Control', 'CONTROL Ultimate Edition')).toBe(true);
	expect(baseGameTitle('Trine 4: Definitive Edition')).toBe('Trine 4');
	expect(baseGameTitle('Off The Grid - Early Access')).toBe('Off The Grid');
	expect(baseGameTitle('Rocket League®')).toBe('Rocket League');
	expect(isSameGameTitle('Ghostrunner', 'Ghostrunner 2')).toBe(false);
	expect(isSameGameTitle('The Evil Within', 'The Evil Within 2')).toBe(false);
	expect(baseGameTitle('Return to Monkey Island')).toBe('Return to Monkey Island');
});
