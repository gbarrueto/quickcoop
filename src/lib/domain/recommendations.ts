import type { FriendLibrarySnapshot, GameCard, GamePrice, RecommendedGame } from '../types';
import {
	dedupeGameCards,
	formatGamePrice,
	gameMatchKey,
	isCoopOrMultiplayerLabel,
	isFreePrice,
	libraryHasGame,
	mergeUniqueStrings,
	normalizeGameName,
	rankGameLabels,
	toLibrarySnapshot
} from './matching';
import { checkPlayTogether, type MatchPlayer } from './steam-family';

function validRating(rating: number | null | undefined): number | null {
	if (typeof rating !== 'number' || !Number.isFinite(rating)) return null;
	return Math.min(100, Math.max(0, rating));
}

function validPlaytime(minutes: number | undefined): number {
	return typeof minutes === 'number' && Number.isFinite(minutes) && minutes > 0 ? minutes : 0;
}

function isPaidPrice(price: GamePrice | null | undefined): boolean {
	if (!price) return false;
	if (!Number.isFinite(price.initial) || !Number.isFinite(price.final)) return false;
	if (price.initial < 0 || price.final < 0) return false;
	return !isFreePrice(price) && (price.final > 0 || price.initial > 0);
}

function isCoopOrMultiplayerGame(game: Pick<GameCard, 'tags' | 'coopModes'>): boolean {
	const labels = [...game.tags, ...(game.coopModes ?? [])];
	return labels.some(isCoopOrMultiplayerLabel);
}

export function getTopPlayedTags(userGames: GameCard[], limit = 6): string[] {
	return rankGameLabels(
		userGames,
		(game) => {
			const minutes = validPlaytime(game.playtimeMinutes);
			return minutes > 0 ? 1 + Math.log2(1 + minutes) : 1;
		},
		limit
	);
}

/**
 * Maps ranked tags (highest priority first) to descending weights from 1.0 down to a 0.4 floor,
 * keyed by lowercase tag name.
 */
export function buildTagWeights(rankedTags: ReadonlyArray<string>): Map<string, number> {
	const weights = new Map<string, number>();
	mergeUniqueStrings([...rankedTags]).forEach((tag, index) => {
		weights.set(tag.toLowerCase(), Math.max(0.4, 1 - index * 0.05));
	});
	return weights;
}

/**
 * Scores a recommendation candidate from its tags/categories against ranked target tags, plus a
 * normalized rating bonus (0 to 2). Used identically by server catalog selection and client ranking.
 */
export function scoreRecommendationCandidate(
	candidateTags: ReadonlyArray<string>,
	targetTags: ReadonlyArray<string> | ReadonlyMap<string, number>,
	rating?: number | null
): number {
	const weights = 'get' in targetTags ? targetTags : buildTagWeights(targetTags);

	let tagScore = 0;
	for (const tag of mergeUniqueStrings([...candidateTags])) {
		tagScore += weights.get(tag.toLowerCase()) ?? 0;
	}

	const normalizedRating = validRating(rating);
	const ratingBonus = normalizedRating !== null ? (normalizedRating / 100) * 2 : 0;
	return tagScore + ratingBonus;
}

function toOwnedRecommendation(game: GameCard): RecommendedGame {
	return {
		appId: game.appId,
		steamAppId: game.platform === 'steam' ? game.appId : null,
		name: game.name,
		imageUrl: game.imageUrl,
		categories: mergeUniqueStrings(game.tags, game.coopModes),
		rating: game.rating,
		description: game.description?.trim() ?? '',
		price: formatGamePrice(game.price) ?? 'Owned'
	};
}

export function buildUserRecommendations(
	userGames: GameCard[],
	catalogCandidates: RecommendedGame[]
): RecommendedGame[] {
	const owned = toLibrarySnapshot(userGames);

	const ownedPicks = [...userGames]
		.toSorted(
			(a, b) =>
				validPlaytime(b.playtimeMinutes) - validPlaytime(a.playtimeMinutes) ||
				(validRating(b.rating) ?? -1) - (validRating(a.rating) ?? -1) ||
				a.name.localeCompare(b.name)
		)
		.slice(0, 3)
		.map(toOwnedRecommendation);

	const tagWeights = buildTagWeights(getTopPlayedTags(userGames, 12));

	const seen: FriendLibrarySnapshot = { appIds: new Set(), nameKeys: new Set() };
	const scoredCandidates: Array<{ candidate: RecommendedGame; score: number }> = [];

	for (const candidate of catalogCandidates) {
		const nameKey = normalizeGameName(candidate.name);
		if (libraryHasGame(owned, candidate, nameKey) || libraryHasGame(seen, candidate, nameKey)) {
			continue;
		}
		if (candidate.appId > 0) seen.appIds.add(candidate.appId);
		if (nameKey) seen.nameKeys.add(nameKey);

		const score = scoreRecommendationCandidate(candidate.categories, tagWeights, candidate.rating);
		scoredCandidates.push({ candidate, score });
	}

	const candidatePicks = scoredCandidates
		.toSorted(
			(a, b) =>
				b.score - a.score ||
				(validRating(b.candidate.rating) ?? -1) - (validRating(a.candidate.rating) ?? -1) ||
				a.candidate.name.localeCompare(b.candidate.name)
		)
		.slice(0, 7)
		.map((entry) => entry.candidate);

	return [...ownedPicks, ...candidatePicks];
}

export type PartyPlayer = {
	id: string;
	player: MatchPlayer;
};

export type AlmostOwnedGame = {
	game: GameCard;
	/** Players who can play the game together at the same time. */
	ownedCount: number;
	/** Ids of the players who still need a copy so the whole party can play together. */
	missingPlayerIds: string[];
};

/**
 * Maximum number of players allowed to miss a game for it to count as "almost everyone owns".
 * Requires at least 2/3 of the party to be able to play simultaneously (0 for parties under 3).
 */
export function maxMissingForAlmostOwned(partySize: number): number {
	if (!Number.isFinite(partySize) || partySize < 3) return 0;
	return Math.floor(partySize / 3);
}

/**
 * Paid co-op/multiplayer games from `candidates` that most of `players` can already play together,
 * excluding free games, games with unknown price, games playable by everyone, and single-player
 * titles. Uses `checkPlayTogether` so Steam Family copy limits count simultaneous playability.
 */
export function almostOwnedPaidGames(
	candidates: GameCard[],
	players: ReadonlyArray<PartyPlayer>
): AlmostOwnedGame[] {
	const activePlayers = players.filter((entry) => !entry.player.library.isPrivate);
	const maxMissing = maxMissingForAlmostOwned(activePlayers.length);
	if (maxMissing <= 0 || candidates.length === 0) return [];

	const allMatchPlayers = activePlayers.map((entry) => entry.player);
	const uniqueCandidates = dedupeGameCards(candidates);
	const results: AlmostOwnedGame[] = [];

	for (const game of uniqueCandidates) {
		const validAppId = Number.isFinite(game.appId) && game.appId > 0;
		const nameKey = gameMatchKey(game);
		if (!validAppId && !nameKey) continue;
		if (!isPaidPrice(game.price) || !isCoopOrMultiplayerGame(game)) continue;

		// Fast upper bound: players without a Steam family cannot play unless their own library has it.
		let definitelyMissing = 0;
		for (const entry of activePlayers) {
			if (!entry.player.family && !libraryHasGame(entry.player.library, game, nameKey)) {
				definitelyMissing += 1;
				if (definitelyMissing > maxMissing) break;
			}
		}
		if (definitelyMissing > maxMissing) continue;

		if (checkPlayTogether(game, allMatchPlayers) === 'ok') continue;

		// Test direct owners before borrowers so limited family copies go to license owners first
		// and borrowers who need their own copy appear in `missingPlayerIds`.
		const ownerIndices: number[] = [];
		const otherIndices: number[] = [];
		for (let i = 0; i < activePlayers.length; i += 1) {
			if (libraryHasGame(activePlayers[i].player.library, game, nameKey)) {
				ownerIndices.push(i);
			} else {
				otherIndices.push(i);
			}
		}

		const playing: MatchPlayer[] = [];
		const missingIndices = new Set<number>();
		let exceeded = false;

		for (const index of [...ownerIndices, ...otherIndices]) {
			const candidate = activePlayers[index].player;
			playing.push(candidate);
			if (checkPlayTogether(game, playing) !== 'ok') {
				playing.pop();
				missingIndices.add(index);
				if (missingIndices.size > maxMissing) {
					exceeded = true;
					break;
				}
			}
		}

		if (exceeded || missingIndices.size === 0) continue;

		const missingPlayerIds: string[] = [];
		for (let i = 0; i < activePlayers.length; i += 1) {
			if (missingIndices.has(i)) missingPlayerIds.push(activePlayers[i].id);
		}

		results.push({
			game,
			ownedCount: playing.length,
			missingPlayerIds
		});
	}

	return results.toSorted(
		(a, b) =>
			a.missingPlayerIds.length - b.missingPlayerIds.length ||
			b.ownedCount - a.ownedCount ||
			(validRating(b.game.rating) ?? -1) - (validRating(a.game.rating) ?? -1) ||
			a.game.name.localeCompare(b.game.name, 'en') ||
			(Number.isFinite(a.game.appId) ? a.game.appId : 0) -
				(Number.isFinite(b.game.appId) ? b.game.appId : 0)
	);
}
