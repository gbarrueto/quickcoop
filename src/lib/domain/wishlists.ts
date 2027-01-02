import type { GameCard, WishedGame } from '../types';
import {
	dedupeGameCards,
	gameMatchKey,
	isFreePrice,
	libraryHasGame,
	toLibrarySnapshot
} from './matching';
import { isMultiplayer } from './game-tags';
import { checkPlayTogether, type MatchPlayer } from './steam-family';

/** Maximum number of Steam accounts accepted in one wishlist lookup. */
export const STEAM_WISHLIST_MAX_ACCOUNTS = 20;

export type WishlistEntry = {
	appId: number;
	/** Steam wishlist rank: positive integers are ordered (1 = top), 0 means unranked. */
	priority: number;
	dateAdded?: number;
};

export type WishlistPartyMember = {
	id: string;
	player: MatchPlayer;
	/** SteamID64 accounts belonging to this member (empty when the member has no Steam account). */
	steamIds: ReadonlyArray<string>;
};

function validRating(rating: number | null | undefined): number | null {
	if (typeof rating !== 'number' || !Number.isFinite(rating)) return null;
	return Math.min(100, Math.max(0, rating));
}

function priorityRank(priority: number): number {
	return Number.isFinite(priority) && priority > 0 ? priority : Number.POSITIVE_INFINITY;
}

function comparePriority(a: number, b: number): number {
	if (a === b) return 0;
	return a < b ? -1 : 1;
}

/**
 * Merges the party's Steam wishlists into co-op recommendations with the ids of the interested
 * members. Returns empty for a party of one, excludes games the whole party can already play,
 * non-co-op titles, free games, Steam Family copy shortages and `excludedGames`, and counts a
 * member with multiple Steam accounts once using their best wishlist priority.
 */
export function buildWishlistRecommendations(input: {
	games: ReadonlyArray<GameCard>;
	wishlistsBySteamId: Readonly<Record<string, ReadonlyArray<WishlistEntry>>>;
	party: ReadonlyArray<WishlistPartyMember>;
	excludedGames?: ReadonlyArray<Pick<GameCard, 'appId' | 'name'>>;
}): WishedGame[] {
	const activeParty = input.party.filter((entry) => !entry.player.library.isPrivate);
	if (activeParty.length < 2 || input.games.length === 0) return [];

	const gameByAppId = new Map<number, GameCard>();
	for (const game of dedupeGameCards([...input.games])) {
		if (Number.isInteger(game.appId) && game.appId > 0 && game.name.trim().length > 0) {
			gameByAppId.set(game.appId, game);
		}
	}
	if (gameByAppId.size === 0) return [];

	const interestByAppId = new Map<
		number,
		{ game: GameCard; interestedMemberIds: string[]; bestPriority: number }
	>();

	for (const member of activeParty) {
		const memberBestByAppId = new Map<number, number>();
		for (const steamId of member.steamIds) {
			for (const entry of input.wishlistsBySteamId[steamId] ?? []) {
				if (!gameByAppId.has(entry.appId)) continue;
				const rank = priorityRank(entry.priority);
				const prev = memberBestByAppId.get(entry.appId);
				if (prev === undefined || rank < prev) {
					memberBestByAppId.set(entry.appId, rank);
				}
			}
		}

		for (const [appId, memberRank] of memberBestByAppId) {
			const existing = interestByAppId.get(appId);
			if (existing) {
				existing.interestedMemberIds.push(member.id);
				if (memberRank < existing.bestPriority) existing.bestPriority = memberRank;
			} else {
				interestByAppId.set(appId, {
					game: gameByAppId.get(appId)!,
					interestedMemberIds: [member.id],
					bestPriority: memberRank
				});
			}
		}
	}

	const excluded = toLibrarySnapshot([...(input.excludedGames ?? [])]);
	const matchPlayers = activeParty.map((member) => member.player);
	const candidates: Array<{
		game: GameCard;
		interestedMemberIds: string[];
		bestPriority: number;
	}> = [];

	for (const entry of interestByAppId.values()) {
		const { game } = entry;
		if (!isMultiplayer(game.tags) || isFreePrice(game.price)) continue;
		const nameKey = gameMatchKey(game);
		if (libraryHasGame(excluded, game, nameKey)) continue;
		if (checkPlayTogether(game, matchPlayers) !== 'missing') continue;
		candidates.push(entry);
	}

	return candidates
		.toSorted(
			(a, b) =>
				b.interestedMemberIds.length - a.interestedMemberIds.length ||
				comparePriority(a.bestPriority, b.bestPriority) ||
				(validRating(b.game.rating) ?? -1) - (validRating(a.game.rating) ?? -1) ||
				a.game.name.localeCompare(b.game.name, 'en') ||
				a.game.appId - b.game.appId
		)
		.map(({ game, interestedMemberIds }) => ({ game, interestedMemberIds }));
}
