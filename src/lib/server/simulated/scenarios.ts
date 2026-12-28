/**
 * Who Steam shows an account's games and friend list to. Its owner's session always sees them.
 */
export type SimulatedVisibility = 'public' | 'friends' | 'private';

export type SimulatedGame = {
	name: string;
	/** Price in US cents; 0 for a free game. */
	price: number;
	/** False when Family Sharing cannot lend it. */
	shareable?: boolean;
};

export type SimulatedWishlistEntry =
	| number
	| { appId: number; priority?: number; dateAdded?: number };

export type SimulatedAccount = {
	name: string;
	games: number[];
	/** Played on loan from a Steam family; only a public read that asks for them lists them. */
	borrowed?: number[];
	wishlist?: SimulatedWishlistEntry[];
	visibility?: SimulatedVisibility;
};

/** One case to try by hand, with its own QuickCoop user so that cases do not affect each other. */
export type Scenario = {
	title: string;
	/** What `/matching` shows with the friend selected. */
	expected: string;
	/** The Steam account linked to the scenario's user. */
	main: SimulatedAccount;
	/** An additional account of the same user. */
	second?: SimulatedAccount;
	/** A Steam friend of `main`, without a QuickCoop user. */
	friend: SimulatedAccount;
	/** Which of the accounts are in one Steam family. */
	family?: Array<'main' | 'second' | 'friend'>;
};

/** Real Steam app ids, so the browser can load their covers; every other detail is made up. */
const PORTAL = 620;
const DEEP_ROCK = 548430;
const DOTA = 570;
const STARDEW = 413150;
const VALHEIM = 892970;

export const GAMES: Record<number, SimulatedGame> = {
	[PORTAL]: { name: 'Portal 2', price: 999 },
	[DEEP_ROCK]: { name: 'Deep Rock Galactic', price: 2999 },
	[DOTA]: { name: 'Dota 2', price: 0 },
	[STARDEW]: { name: 'Stardew Valley', price: 1499 },
	[VALHEIM]: { name: 'Valheim', price: 1999 }
};

/** Portal 2 belongs to both players in every scenario: if it is missing, the scenario did not load. */
export const SCENARIOS: Scenario[] = [
	{
		title: 'Copia propia en una secundaria fuera de la familia',
		expected: 'Portal 2 y Deep Rock Galactic',
		main: { name: 'Ana', games: [PORTAL] },
		second: { name: 'Ana secundaria', games: [DEEP_ROCK] },
		friend: { name: 'Beto', games: [PORTAL, DEEP_ROCK] },
		family: ['main', 'friend']
	},
	{
		title: 'El amigo tiene la única copia de la familia',
		expected: 'Portal 2; Deep Rock Galactic en "No disponible"',
		main: { name: 'Ana', games: [PORTAL] },
		friend: { name: 'Beto', games: [PORTAL, DEEP_ROCK] },
		family: ['main', 'friend']
	},
	{
		title: 'La secundaria está en la familia y tiene la única copia',
		expected: 'Portal 2; Deep Rock Galactic en "No disponible"',
		main: { name: 'Ana', games: [PORTAL] },
		second: { name: 'Ana secundaria', games: [DEEP_ROCK] },
		friend: { name: 'Beto', games: [PORTAL] },
		family: ['main', 'second', 'friend']
	},
	{
		title: 'Juego gratuito que solo tiene un miembro de la familia',
		expected: 'Portal 2 y Dota 2',
		main: { name: 'Ana', games: [PORTAL] },
		friend: { name: 'Beto', games: [PORTAL, DOTA] },
		family: ['main', 'friend']
	},
	{
		title: 'Secundaria con biblioteca privada',
		expected:
			'Portal 2; al actualizar la secundaria en /account con su sesión, también Deep Rock Galactic',
		main: { name: 'Ana', games: [PORTAL] },
		second: { name: 'Ana secundaria', games: [DEEP_ROCK], visibility: 'private' },
		friend: { name: 'Beto', games: [PORTAL, DEEP_ROCK] }
	},
	{
		title: 'Amigo con biblioteca en "solo amigos"',
		expected: 'Beto sale como privado; con acceso completo de Ana, Portal 2 y Deep Rock Galactic',
		main: { name: 'Ana', games: [PORTAL, DEEP_ROCK] },
		friend: { name: 'Beto', games: [PORTAL, DEEP_ROCK], visibility: 'friends' }
	},
	{
		title: 'Juego gratuito que solo tiene el amigo, sin familia',
		expected: 'Portal 2; Dota 2 en "Juegos gratis"',
		main: { name: 'Ana', games: [PORTAL] },
		friend: { name: 'Beto', games: [PORTAL, DEEP_ROCK, DOTA] }
	},
	{
		title: 'Amigo con un juego prestado por una familia que QuickCoop no conoce',
		expected: 'Portal 2 y Deep Rock Galactic, este con la marca "Beto" de juego prestado',
		main: { name: 'Ana', games: [PORTAL, DEEP_ROCK] },
		friend: { name: 'Beto', games: [PORTAL], borrowed: [DEEP_ROCK] }
	},
	{
		title: 'Juegos en la lista de deseados del grupo',
		expected:
			'Portal 2; en recomendaciones por deseados, Stardew Valley (ambos) antes que Valheim (solo Beto)',
		main: {
			name: 'Ana',
			games: [PORTAL],
			wishlist: [{ appId: STARDEW, priority: 2 }, DOTA]
		},
		friend: {
			name: 'Beto',
			games: [PORTAL],
			wishlist: [
				{ appId: STARDEW, priority: 1 },
				{ appId: VALHEIM, priority: 3 }
			]
		}
	}
];
