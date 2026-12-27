import type { GameCard } from '../types';
import { gameMatchKey, normalizeGameName } from './matching';

export type PlaytimeEntry = {
	appId: number;
	name: string;
	playtimeMinutes?: number;
};

/**
 * Playtime (5 hours) at which a single player reaches half of their maximum contribution (0.5 of 1).
 * Hyperbolic saturation caps any one player below 1, so one player with thousands of hours cannot
 * outrank two players with substantial playtime.
 */
const HALF_SATURATION_MINUTES = 300;

type IndexedPlayerPlaytime = {
	byAppId: Map<number, number>;
	byNameKey: Map<string, number>;
};

function validMinutes(value: number | undefined): number | undefined {
	return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined;
}

function validAppId(appId: number): number | undefined {
	return Number.isFinite(appId) && appId > 0 ? appId : undefined;
}

function validRating(rating: number | null | undefined): number {
	if (typeof rating !== 'number' || !Number.isFinite(rating)) return -1;
	return Math.min(100, Math.max(0, rating));
}

function setMax<K>(map: Map<K, number>, key: K, minutes: number): void {
	const current = map.get(key);
	if (current === undefined || minutes > current) {
		map.set(key, minutes);
	}
}

function indexPlayerLibrary(entries: ReadonlyArray<PlaytimeEntry>): IndexedPlayerPlaytime | null {
	// Steam returns 0 on every game when total playtime is private, and Epic omits playtime.
	// A player with no positive playtime anywhere provides no reliable playtime signal.
	let hasPositive = false;
	for (const entry of entries) {
		const minutes = validMinutes(entry.playtimeMinutes);
		if (minutes !== undefined && minutes > 0) {
			hasPositive = true;
			break;
		}
	}
	if (!hasPositive) return null;

	const byAppId = new Map<number, number>();
	const byNameKey = new Map<string, number>();

	for (const entry of entries) {
		const minutes = validMinutes(entry.playtimeMinutes);
		if (minutes === undefined) continue;

		const appId = validAppId(entry.appId);
		if (appId !== undefined) setMax(byAppId, appId, minutes);

		const nameKey = normalizeGameName(entry.name);
		if (nameKey) setMax(byNameKey, nameKey, minutes);
	}

	return { byAppId, byNameKey };
}

function lookupPlayerMinutes(
	player: IndexedPlayerPlaytime,
	appId: number | undefined,
	nameKey: string
): number | undefined {
	const fromAppId = appId !== undefined ? player.byAppId.get(appId) : undefined;
	const fromName = nameKey ? player.byNameKey.get(nameKey) : undefined;
	if (fromAppId === undefined) return fromName;
	if (fromName === undefined) return fromAppId;
	return Math.max(fromAppId, fromName);
}

/**
 * Returns a new array of `games` ordered by how much the group plays each game.
 * Players without playtime data (hidden Steam playtime, Epic-only, or empty library) are excluded
 * from a game's average so missing data never drags a game down. Per-player playtime uses
 * hyperbolic saturation so one player with thousands of hours cannot dominate the group ranking.
 */
export function sortGamesByGroupPlaytime(
	games: GameCard[],
	playerLibraries: ReadonlyArray<ReadonlyArray<PlaytimeEntry>>
): GameCard[] {
	if (games.length <= 1) return [...games];

	const indexedPlayers: IndexedPlayerPlaytime[] = [];
	for (const library of playerLibraries) {
		const indexed = indexPlayerLibrary(library);
		if (indexed) indexedPlayers.push(indexed);
	}

	const scored = games.map((game) => {
		const appId = validAppId(game.appId);
		const nameKey = gameMatchKey(game);

		let saturatedSum = 0;
		let knownCount = 0;
		let playersWhoPlayed = 0;
		let totalMinutes = 0;

		if (appId !== undefined || nameKey.length > 0) {
			for (const player of indexedPlayers) {
				const minutes = lookupPlayerMinutes(player, appId, nameKey);
				if (minutes === undefined) continue;
				knownCount += 1;
				if (minutes > 0) {
					playersWhoPlayed += 1;
					totalMinutes += minutes;
					saturatedSum += minutes / (minutes + HALF_SATURATION_MINUTES);
				}
			}
		}

		return {
			game,
			score: knownCount > 0 ? saturatedSum / knownCount : 0,
			playersWhoPlayed,
			totalMinutes,
			rating: validRating(game.rating),
			appId: appId ?? 0
		};
	});

	return scored
		.toSorted(
			(a, b) =>
				b.score - a.score ||
				b.playersWhoPlayed - a.playersWhoPlayed ||
				b.totalMinutes - a.totalMinutes ||
				b.rating - a.rating ||
				a.game.name.localeCompare(b.game.name, 'en') ||
				a.appId - b.appId
		)
		.map((entry) => entry.game);
}
