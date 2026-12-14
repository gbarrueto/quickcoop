import { dedupeGameCards, libraryHasGame } from './matching';
import type { FriendLibrarySnapshot, GameCard } from '../types';

/** A game in a Steam family's shared library. */
export type FamilyApp = {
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
	/** The part of `library` that is not on Steam (Epic, Game Pass, imported list). */
	offSteam: FriendLibrarySnapshot;
	/** The player's Steam family, when QuickCoop knows it. */
	family?: SteamFamily;
};

export type PlayTogetherCheck =
	/** Every player can play the game at the same time. */
	| 'ok'
	/** At least one player has no way to play it. */
	| 'missing'
	/** Players of one family need more Steam copies at once than the family has. */
	| 'not-enough-copies';

/** Free games need no license, so any number of family members play them at once. */
function isFree(game: GameCard): boolean {
	return game.price != null && game.price.initial === 0 && game.price.final === 0;
}

/**
 * Whether every player can play `game` at the same time.
 *
 * Steam Families lends each license to one member at a time, so members of one family who all
 * play through Steam need as many copies as there are of them. A member who has the game on
 * another store plays from there and uses no family copy. A game Family Sharing excludes is
 * never lent: each member needs their own license.
 */
export function checkPlayTogether(game: GameCard, players: MatchPlayer[]): PlayTogetherCheck {
	const free = isFree(game);
	const families = new Map<string, { family: SteamFamily; players: MatchPlayer[] }>();

	for (const player of players) {
		if (!player.family) {
			if (!libraryHasGame(player.library, game)) return 'missing';
			continue;
		}
		const entry = families.get(player.family.id);
		if (entry) entry.players.push(player);
		else families.set(player.family.id, { family: player.family, players: [player] });
	}

	for (const { family, players: members } of families.values()) {
		const app = game.appId > 0 ? family.apps.get(game.appId) : undefined;
		let steamCopiesNeeded = 0;

		for (const member of members) {
			if (libraryHasGame(member.offSteam, game)) continue;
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

		if (steamCopiesNeeded > 0 && (app?.ownerSteamIds.length ?? 0) < steamCopiesNeeded) {
			return app && app.ownerSteamIds.length > 0 ? 'not-enough-copies' : 'missing';
		}
	}

	return 'ok';
}

/** One member's Steam library, or null when Steam keeps it private. */
export type FamilyMemberLibrary = {
	steamId: string;
	games: Array<Pick<GameCard, 'appId' | 'familySharing'>> | null;
};

/**
 * A family's shared library from its members' Steam libraries. A game counts as shareable unless
 * one of its cards says Family Sharing excludes it; listings saved before Steam's flag was read
 * don't say, and are treated as shareable.
 */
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

/** The family, among `families`, that holds any of a player's Steam accounts. */
export function familyOf(steamIds: string[], families: SteamFamily[]): SteamFamily | undefined {
	return families.find((family) => steamIds.some((id) => family.memberSteamIds.includes(id)));
}

/** The candidate games every player can play at the same time. */
export function filterPlayableTogether(candidates: GameCard[], players: MatchPlayer[]): GameCard[] {
	return candidates.filter((game) => checkPlayTogether(game, players) === 'ok');
}
