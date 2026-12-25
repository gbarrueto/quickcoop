import type { FriendLibrarySnapshot, GameCard, RecommendedGame } from '../types';
import {
	formatGamePrice,
	libraryHasGame,
	mergeUniqueStrings,
	normalizeGameName,
	rankGameLabels,
	toLibrarySnapshot
} from './matching';

export function getTopPlayedTags(userGames: GameCard[], limit = 6): string[] {
	return rankGameLabels(
		userGames,
		(game) => {
			const minutes = Math.max(0, game.playtimeMinutes ?? 0);
			return minutes > 0 ? 1 + Math.log2(1 + minutes) : 1;
		},
		limit
	);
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
				(b.playtimeMinutes ?? 0) - (a.playtimeMinutes ?? 0) ||
				(b.rating ?? -1) - (a.rating ?? -1) ||
				a.name.localeCompare(b.name)
		)
		.slice(0, 3)
		.map(toOwnedRecommendation);

	const topTags = getTopPlayedTags(userGames, 12);
	const tagWeights = new Map<string, number>();
	topTags.forEach((tag, index) => {
		tagWeights.set(tag.toLowerCase(), Math.max(0.4, 1 - index * 0.05));
	});

	const seen: FriendLibrarySnapshot = { appIds: new Set(), nameKeys: new Set() };
	const scoredCandidates: Array<{ candidate: RecommendedGame; score: number }> = [];

	for (const candidate of catalogCandidates) {
		const nameKey = normalizeGameName(candidate.name);
		if (libraryHasGame(owned, candidate, nameKey) || libraryHasGame(seen, candidate, nameKey)) {
			continue;
		}
		if (candidate.appId > 0) seen.appIds.add(candidate.appId);
		if (nameKey) seen.nameKeys.add(nameKey);

		let tagScore = 0;
		for (const tag of mergeUniqueStrings(candidate.categories)) {
			tagScore += tagWeights.get(tag.toLowerCase()) ?? 0;
		}

		const ratingBonus = typeof candidate.rating === 'number' ? (candidate.rating / 100) * 2 : 0;
		scoredCandidates.push({ candidate, score: tagScore + ratingBonus });
	}

	const candidatePicks = scoredCandidates
		.toSorted(
			(a, b) =>
				b.score - a.score ||
				(b.candidate.rating ?? -1) - (a.candidate.rating ?? -1) ||
				a.candidate.name.localeCompare(b.candidate.name)
		)
		.slice(0, 7)
		.map((entry) => entry.candidate);

	return [...ownedPicks, ...candidatePicks];
}
