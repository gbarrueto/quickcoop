import { normalizeGameName } from './matching';

const EDITION_WORDS =
	'complete|definitive|deluxe|ultimate|enhanced|game of the year|goty|standard|gold|premium|special|anniversary|collector\\W?s|celebration|digital|legacy';

/** What stores add after a title without it being another game. */
const SUFFIXES = [
	// "Trine 4: Definitive Edition", "Among the Sleep - Enhanced Edition"
	/\s*[:–—-]\s*[^:–—-]*\bedition$/i,
	// "CONTROL Ultimate Edition"
	new RegExp(`\\s+(?:${EDITION_WORDS})(?:\\s+edition)?$`, 'i'),
	/\s*[:–—(-]\s*(?:public testing|test branch|early access|legacy mode|beta)\)?$/i
];

/** The title without trademark signs, editions or test builds. */
export function baseGameTitle(title: string): string {
	let base = title.replace(/[®™©]/g, '').replace(/\s+/g, ' ').trim();
	for (const suffix of SUFFIXES) {
		const shorter = base.replace(suffix, '').trim();
		if (shorter) base = shorter;
	}
	return base;
}

/** Whether two titles name the same game, perhaps in other editions. */
export function isSameGameTitle(a: string, b: string): boolean {
	return normalizeGameName(baseGameTitle(a)) === normalizeGameName(baseGameTitle(b));
}
