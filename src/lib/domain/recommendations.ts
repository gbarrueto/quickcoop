import type { GameCard, RecommendedGame } from '../types';
import { formatGamePrice, gameMatchKey, normalizeGameName } from './matching';

export function getTopPlayedTags(userGames: GameCard[], limit = 6): string[] {
	if (limit <= 0 || userGames.length === 0) return [];

	const tagScores = new Map<string, { label: string; score: number }>();

	for (const game of userGames) {
		const minutes = Math.max(0, game.playtimeMinutes ?? 0);
		const weight = minutes > 0 ? 1 + Math.log2(1 + minutes) : 1;
		const seenInGame = new Set<string>();

		for (const raw of [...game.tags, ...(game.coopModes ?? [])]) {
			const label = raw.trim();
			if (!label) continue;
			const key = label.toLowerCase();
			if (seenInGame.has(key)) continue;
			seenInGame.add(key);

			const entry = tagScores.get(key);
			if (entry) {
				entry.score += weight;
			} else {
				tagScores.set(key, { label, score: weight });
			}
		}
	}

	return Array.from(tagScores.values())
		.toSorted((a, b) => b.score - a.score || a.label.localeCompare(b.label))
		.slice(0, limit)
		.map((entry) => entry.label);
}

function toOwnedRecommendation(game: GameCard): RecommendedGame {
	const seen = new Set<string>();
	const categories: string[] = [];
	for (const raw of [...game.tags, ...(game.coopModes ?? [])]) {
		const label = raw.trim();
		if (!label) continue;
		const key = label.toLowerCase();
		if (seen.has(key)) continue;
		seen.add(key);
		categories.push(label);
	}

	return {
		appId: game.appId,
		steamAppId: game.platform === 'steam' ? game.appId : null,
		name: game.name,
		imageUrl: game.imageUrl,
		categories,
		rating: game.rating,
		description: game.description?.trim() ?? '',
		price: formatGamePrice(game.price) ?? 'Owned'
	};
}

export function buildUserRecommendations(
	userGames: GameCard[],
	catalogCandidates: RecommendedGame[]
): RecommendedGame[] {
	const ownedAppIds = new Set<number>();
	const ownedNameKeys = new Set<string>();

	for (const game of userGames) {
		if (game.appId > 0) ownedAppIds.add(game.appId);
		const key = gameMatchKey(game);
		if (key) ownedNameKeys.add(key);
	}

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

	const seenCandidateAppIds = new Set<number>();
	const seenCandidateNames = new Set<string>();

	const scoredCandidates: Array<{ candidate: RecommendedGame; score: number }> = [];

	for (const candidate of catalogCandidates) {
		const nameKey = normalizeGameName(candidate.name);
		if (
			(candidate.appId > 0 &&
				(ownedAppIds.has(candidate.appId) || seenCandidateAppIds.has(candidate.appId))) ||
			(nameKey && (ownedNameKeys.has(nameKey) || seenCandidateNames.has(nameKey)))
		) {
			continue;
		}

		if (candidate.appId > 0) seenCandidateAppIds.add(candidate.appId);
		if (nameKey) seenCandidateNames.add(nameKey);

		const matchedTags = new Set<string>();
		let tagScore = 0;
		for (const raw of candidate.categories) {
			const key = raw.trim().toLowerCase();
			if (!key || matchedTags.has(key)) continue;
			matchedTags.add(key);
			tagScore += tagWeights.get(key) ?? 0;
		}

		const ratingBonus = typeof candidate.rating === 'number' ? (candidate.rating / 100) * 2 : 0;
		scoredCandidates.push({
			candidate,
			score: tagScore + ratingBonus
		});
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
