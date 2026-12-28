import { dedupeGameCards, isFreePrice, libraryHasGame, toLibrarySnapshot } from './matching';
import type { FriendLibrarySnapshot, GameCard } from '../types';

/** A game in a Steam family's shared library. */
type FamilyApp = {
	/** Family members with a Steam license; each license is one copy the family can play at once. */
	ownerSteamIds: string[];
	/** False when the game cannot be lent through Family Sharing; each player then needs their own license. */
	shareable: boolean;
};

export type SteamFamily = {
	/** QuickCoop's id for the group; players with the same id share its copies. */
	id: string;
	memberSteamIds: string[];
	/** Shared library by Steam app id. */
	apps: Map<number, FamilyApp>;
};

/** One player in a match, seen by the family copy rules. */
export type MatchPlayer = {
	/** Every game the player owns on their own accounts, on any store. */
	library: FriendLibrarySnapshot;
	/** The part of `library` that uses no family copy: other stores and Steam accounts outside `family`. */
	outsideFamily: FriendLibrarySnapshot;
	/** The player's Steam family, when QuickCoop knows it. */
	family?: SteamFamily;
	/**
	 * Games a family lent the player, without saying who owns them. For a player without `family`
	 * only: the family's copies are the better answer.
	 */
	borrowed?: FriendLibrarySnapshot;
};

function hasBorrowed(player: MatchPlayer, game: GameCard): boolean {
	return Boolean(
		!player.family &&
		player.borrowed &&
		libraryHasGame(player.borrowed, game) &&
		!libraryHasGame(player.library, game)
	);
}

/**
 * The players who can play `game` only through a loan from an owner QuickCoop does not know. If
 * the owner is in the party, they cannot all play at once.
 */
export function playersBorrowing<T extends MatchPlayer>(game: GameCard, players: T[]): T[] {
	return isFreePrice(game.price) ? [] : players.filter((player) => hasBorrowed(player, game));
}

type PlayTogetherCheck =
	/** Every player can play the game at the same time. */
	| 'ok'
	/** At least one player has no way to play it. */
	| 'missing'
	/** Players of one family need more Steam copies at once than the family has. */
	| 'not-enough-copies';

/**
 * Whether every player can play `game` at the same time. Each family license is lent to one
 * member at a time unless the game is free, excluded from sharing, or owned outside the family.
 */
export function checkPlayTogether(game: GameCard, players: MatchPlayer[]): PlayTogetherCheck {
	const shortage = copyShortage(game, players);
	if (shortage === 'missing') return 'missing';
	return shortage ? 'not-enough-copies' : 'ok';
}

/** A Steam family's licenses for a game, and how many of the party's players need one at once. */
type CopyShortage = { copies: number; needed: number };

/** What stops the party from playing `game` together, or null when nothing does. */
function copyShortage(game: GameCard, players: MatchPlayer[]): CopyShortage | 'missing' | null {
	const free = isFreePrice(game.price);
	const families = new Map<string, { family: SteamFamily; players: MatchPlayer[] }>();

	for (const player of players) {
		if (!player.family) {
			if (!libraryHasGame(player.library, game) && !hasBorrowed(player, game)) return 'missing';
			continue;
		}
		const entry = families.get(player.family.id);
		if (entry) entry.players.push(player);
		else families.set(player.family.id, { family: player.family, players: [player] });
	}

	let shortage: CopyShortage | null = null;
	for (const { family, players: members } of families.values()) {
		const app = game.appId > 0 ? family.apps.get(game.appId) : undefined;
		let steamCopiesNeeded = 0;

		for (const member of members) {
			if (libraryHasGame(member.outsideFamily, game)) continue;
			if (free) {
				if (app || libraryHasGame(member.library, game)) continue;
				return 'missing';
			}
			// The card being checked may know the game is excluded even when the family's
			// libraries were read without that detail.
			if (!app?.shareable || game.familySharing === false) {
				if (!libraryHasGame(member.library, game)) return 'missing';
				continue;
			}
			steamCopiesNeeded += 1;
		}

		const copies = app?.ownerSteamIds.length ?? 0;
		if (steamCopiesNeeded > 0 && copies < steamCopiesNeeded) {
			if (copies === 0) return 'missing';
			shortage ??= { copies, needed: steamCopiesNeeded };
		}
	}

	return shortage;
}

/** One member's Steam library, or null when Steam keeps it private. */
type FamilyMemberLibrary = {
	steamId: string;
	games: Array<Pick<GameCard, 'appId' | 'familySharing'>> | null;
};

/** A family's shared library from its members' Steam libraries; games without `familySharing: false` count as shareable. */
export function buildSteamFamily(id: string, members: FamilyMemberLibrary[]): SteamFamily {
	const apps = new Map<number, FamilyApp>();
	for (const member of members) {
		for (const game of member.games ?? []) {
			if (!(game.appId > 0)) continue;
			const app = apps.get(game.appId) ?? { ownerSteamIds: [], shareable: true };
			if (!app.ownerSteamIds.includes(member.steamId)) app.ownerSteamIds.push(member.steamId);
			if (game.familySharing === false) app.shareable = false;
			apps.set(game.appId, app);
		}
	}
	return { id, memberSteamIds: members.map((m) => m.steamId), apps };
}

/** A family from the shared library Steam reported, which also covers private members. */
export function steamFamilyFromApps(
	id: string,
	memberSteamIds: string[],
	apps: Array<{ appId: number; ownerSteamIds: string[]; shareable: boolean }>
): SteamFamily {
	return {
		id,
		memberSteamIds,
		apps: new Map(
			apps.map((app) => [app.appId, { ownerSteamIds: app.ownerSteamIds, shareable: app.shareable }])
		)
	};
}

/** Games other members can lend: Steam games Family Sharing allows, minus those already owned. */
export function familyLendableGames(
	memberGames: GameCard[][],
	ownLibrary: FriendLibrarySnapshot
): GameCard[] {
	return dedupeGameCards(
		memberGames
			.flat()
			.filter(
				(game) =>
					game.platform === 'steam' &&
					game.familySharing !== false &&
					!libraryHasGame(ownLibrary, game)
			)
	);
}

/** The player's games that use no copy of `family`: other stores and Steam accounts not in it. */
export function gamesOutsideFamily(
	otherStores: GameCard[],
	steamAccounts: Array<{ steamId: string; games: GameCard[] }>,
	family: SteamFamily | null
): FriendLibrarySnapshot {
	return toLibrarySnapshot([
		...otherStores,
		...steamAccounts
			.filter((account) => !family?.memberSteamIds.includes(account.steamId))
			.flatMap((account) => account.games)
	]);
}

/** The family, among `families`, that holds any of a player's Steam accounts. */
export function familyOf(steamIds: string[], families: SteamFamily[]): SteamFamily | undefined {
	return families.find((family) => steamIds.some((id) => family.memberSteamIds.includes(id)));
}

/** The candidate games every player can play at the same time. */
export function filterPlayableTogether(candidates: GameCard[], players: MatchPlayer[]): GameCard[] {
	return candidates.filter((game) => checkPlayTogether(game, players) === 'ok');
}

/** A game every player has access to, but not all at the same time. */
export type UnavailableGame = CopyShortage & { game: GameCard };

/** The candidate games the party cannot play together only for lack of family copies. */
export function gamesLackingCopies(
	candidates: GameCard[],
	players: MatchPlayer[]
): UnavailableGame[] {
	return candidates.flatMap((game) => {
		const shortage = copyShortage(game, players);
		return shortage && shortage !== 'missing' ? [{ game, ...shortage }] : [];
	});
}
