/** How a game is played with others, or alone. */
const PLAY_TAGS = [
	'coop',
	'online-coop',
	'local-coop',
	'split-screen',
	'pvp',
	'cross-platform',
	'multiplayer',
	'single-player'
] as const;

const GENRE_TAGS = [
	'action',
	'adventure',
	'rpg',
	'strategy',
	'turn-based',
	'simulation',
	'shooter',
	'mmo',
	'battle-royale',
	'moba',
	'puzzle',
	'platformer',
	'metroidvania',
	'racing',
	'sports',
	'fighting',
	'hack-and-slash',
	'arcade',
	'roguelike',
	'roguelite',
	'survival',
	'horror',
	'open-world',
	'exploration',
	'stealth',
	'city-builder',
	'tower-defense',
	'card-board',
	'party',
	'music',
	'visual-novel',
	'point-and-click',
	'mystery',
	'comedy',
	'casual',
	'indie'
] as const;

const OTHER_TAGS = ['free', 'early-access'] as const;

export type PlayTag = (typeof PLAY_TAGS)[number];
export type GenreTag = (typeof GENRE_TAGS)[number];
/** QuickCoop's own name for something that the stores label in many ways. */
export type GameTag = PlayTag | GenreTag | (typeof OTHER_TAGS)[number];

/** The ways to play together that a card can show; `multiplayer` stands for any other. */
export type PlayMode = Exclude<PlayTag, 'coop' | 'single-player'>;

/** What each store label means. Keys are as `labelKey` returns them. */
const LABEL_TAGS: Record<string, readonly GameTag[]> = {
	// Ways to play
	'co op': ['coop'],
	'co operative': ['coop'],
	'online co op': ['coop', 'online-coop'],
	'cross platform co op': ['coop', 'online-coop', 'cross-platform'],
	'local co op': ['coop', 'local-coop'],
	'lan co op': ['coop', 'local-coop'],
	'shared/split screen co op': ['coop', 'local-coop', 'split-screen'],
	'shared/split screen': ['split-screen'],
	'split screen': ['split-screen'],
	'shared/split screen pvp': ['split-screen', 'pvp'],
	pvp: ['pvp'],
	'online pvp': ['pvp'],
	'lan pvp': ['pvp'],
	competitive: ['pvp'],
	'cross platform': ['cross-platform'],
	'cross platform multiplayer': ['cross-platform', 'multiplayer'],
	'multi player': ['multiplayer'],
	multiplayer: ['multiplayer'],
	'online multiplayer': ['multiplayer'],
	'local multiplayer': ['multiplayer'],
	'single player': ['single-player'],
	singleplayer: ['single-player'],
	// Genres
	action: ['action'],
	'action adventure': ['action', 'adventure'],
	'action & adventure': ['action', 'adventure'],
	adventure: ['adventure'],
	rpg: ['rpg'],
	'role playing': ['rpg'],
	'role playing (rpg)': ['rpg'],
	'dungeon crawler': ['rpg'],
	strategy: ['strategy'],
	'turn based strategy': ['strategy', 'turn-based'],
	'turn based strategy (tbs)': ['strategy', 'turn-based'],
	'real time strategy (rts)': ['strategy'],
	rts: ['strategy'],
	'4x': ['strategy'],
	tactical: ['strategy'],
	'turn based': ['turn-based'],
	simulation: ['simulation'],
	simulator: ['simulation'],
	shooter: ['shooter'],
	fps: ['shooter'],
	mmo: ['mmo'],
	'massively multiplayer': ['mmo'],
	'massively multiplayer online (mmo)': ['mmo'],
	'battle royale': ['battle-royale'],
	moba: ['moba'],
	'multi player online battle arena': ['moba'],
	puzzle: ['puzzle'],
	'puzzle & trivia': ['puzzle'],
	platform: ['platformer'],
	platformer: ['platformer'],
	metroidvania: ['metroidvania'],
	racing: ['racing'],
	'racing & flying': ['racing'],
	sports: ['sports'],
	sport: ['sports'],
	fighting: ['fighting'],
	"hack and slash/beat 'em up": ['hack-and-slash'],
	arcade: ['arcade'],
	pinball: ['arcade'],
	'rogue like': ['roguelike'],
	'rogue lite': ['roguelite'],
	survival: ['survival'],
	horror: ['horror'],
	'open world': ['open-world'],
	exploration: ['exploration'],
	stealth: ['stealth'],
	'city builder': ['city-builder'],
	'base building': ['city-builder'],
	'tower defense': ['tower-defense'],
	'card & board game': ['card-board'],
	'card & board': ['card-board'],
	'card game': ['card-board'],
	party: ['party'],
	'quiz/trivia': ['party'],
	music: ['music'],
	'visual novel': ['visual-novel'],
	'point and click': ['point-and-click'],
	investigation: ['mystery'],
	comedy: ['comedy'],
	casual: ['casual'],
	indie: ['indie'],
	// Other
	'free to play': ['free'],
	'early access': ['early-access']
};

/** Labels left out on purpose, so that they do not read as unknown. */
const IGNORED_LABELS = new Set([
	// Programs
	'animation & modeling',
	'audio production',
	'design & illustration',
	'education',
	'game development',
	'photo editing',
	'software training',
	'tools',
	'utilities',
	'video production',
	'web publishing',
	// Only one store gives them: as a filter they would hide the games of the others.
	'classics',
	'controller support',
	'family & kids',
	'first person',
	'other',
	'word',
	// Settings
	'fantasy',
	'narration',
	'retro',
	'space',
	'supernatural',
	// Content warnings
	'gore',
	'violent'
]);

const MULTIPLAYER_TAGS: ReadonlySet<GameTag> = new Set<GameTag>([
	'coop',
	'online-coop',
	'local-coop',
	'split-screen',
	'pvp',
	'multiplayer',
	'mmo',
	'battle-royale',
	'moba'
]);

const PLAY_MODES: PlayMode[] = [
	'online-coop',
	'local-coop',
	'split-screen',
	'pvp',
	'cross-platform'
];

/** So many games have them that they say little about one. */
const BROAD_GENRES: ReadonlySet<GameTag> = new Set<GameTag>(['indie', 'casual']);

const GENRES: ReadonlySet<GameTag> = new Set<GameTag>(GENRE_TAGS);
const ALL_TAGS: ReadonlySet<string> = new Set([...PLAY_TAGS, ...GENRE_TAGS, ...OTHER_TAGS]);

const isGameTag = (value: string): value is GameTag => ALL_TAGS.has(value);

/** A label without the differences in case and hyphens between stores. */
function labelKey(label: string): string {
	return label
		.toLowerCase()
		.replace(/[-_\s]+/g, ' ')
		.trim();
}

/** The tags that some store labels stand for, without repeats. Tags are accepted as they are. */
export function toGameTags(labels: ReadonlyArray<string>): GameTag[] {
	return [
		...new Set(
			labels.flatMap((label) => (isGameTag(label) ? [label] : (LABEL_TAGS[labelKey(label)] ?? [])))
		)
	];
}

/** Whether a store label has neither a tag nor a reason to be left out. */
export function isUnknownLabel(label: string): boolean {
	const key = labelKey(label);
	return key !== '' && !isGameTag(label) && !(key in LABEL_TAGS) && !IGNORED_LABELS.has(key);
}

/** Every store label that stands for a tag, as `labelKey` returns them. */
export function labelsOfTag(tag: GameTag): string[] {
	return Object.keys(LABEL_TAGS).filter((key) => LABEL_TAGS[key].includes(tag));
}

/** Whether the game can be played with other people. */
export function isMultiplayer(tags: ReadonlyArray<GameTag>): boolean {
	return tags.some((tag) => MULTIPLAYER_TAGS.has(tag));
}

/** The ways to play a game together; `multiplayer` when its tags only say that there is one. */
export function playModes(tags: ReadonlyArray<GameTag>): PlayMode[] {
	const modes = PLAY_MODES.filter((mode) => tags.includes(mode));
	if (modes.length > 0) return modes;
	return isMultiplayer(tags) ? ['multiplayer'] : [];
}

/** The game's genres, with the ones that say little at the end. */
export function genres(tags: ReadonlyArray<GameTag>): GenreTag[] {
	const own = tags.filter((tag): tag is GenreTag => GENRES.has(tag));
	return [
		...own.filter((tag) => !BROAD_GENRES.has(tag)),
		...own.filter((tag) => BROAD_GENRES.has(tag))
	];
}

/** The tags with a name on screen: that a game can be played alone is not worth showing. */
export type ShownTag = Exclude<GameTag, 'single-player'>;

export function isShownTag(tag: GameTag): tag is ShownTag {
	return tag !== 'single-player';
}

/** Whether a tag says something about what a player likes. */
export function tellsTaste(tag: GameTag): boolean {
	return !BROAD_GENRES.has(tag) && tag !== 'single-player';
}
