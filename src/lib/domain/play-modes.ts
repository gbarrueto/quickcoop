import type { GameCard } from '../types';
import { isCoopOrMultiplayerLabel, mergeUniqueStrings } from './matching';

export type PlayMode = 'online' | 'local' | 'split' | 'pvp' | 'cross' | 'multi';

/** How each store's labels name a way to play together. */
const MODE_LABELS: Array<[Exclude<PlayMode, 'multi'>, RegExp]> = [
	['online', /online co-?op/i],
	['local', /\b(local|lan|couch|shared)\b.*co-?op/i],
	['split', /split.?screen/i],
	['pvp', /\bpvp\b/i],
	['cross', /cross-?platform/i]
];

type Labelled = Pick<GameCard, 'tags' | 'coopModes'>;

/** The ways to play a game together; `multi` when its labels only say that there is one. */
export function playModes(game: Labelled): PlayMode[] {
	const labels = mergeUniqueStrings(game.tags, game.coopModes);
	const modes = MODE_LABELS.filter(([, pattern]) => labels.some((label) => pattern.test(label)));
	if (modes.length > 0) return modes.map(([mode]) => mode);
	return labels.some(isCoopOrMultiplayerLabel) ? ['multi'] : [];
}

/** The game's labels that do not say how many play. */
export function genres({ tags }: Pick<GameCard, 'tags'>): string[] {
	return tags.filter((tag) => !isCoopOrMultiplayerLabel(tag) && !/single.?player/i.test(tag));
}
