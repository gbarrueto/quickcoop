import { z } from 'zod';
import type { ServerDeps } from '../deps';
import { baseGameTitle, isSameGameTitle } from '$lib/domain/game-titles';
import type { GamePrice } from '$lib/types';
import type { UpsertListingInput } from '../db/catalog';
import { getOrFetchCached } from '../db/kv-cache';
import { fetchPlayerReviews, fetchStorePrices, hasItadConfig } from './itad';
import { fetchJson, mapWithConcurrency, normalizeTagsAndCoop } from './utils';

const TWITCH_OAUTH_URL = 'https://id.twitch.tv/oauth2/token';
const IGDB_GAMES_URL = 'https://api.igdb.com/v4/games';
const IGDB_TOKEN_CACHE_KEY = 'igdb:oauth_token';
const ENRICH_TIMEOUT_MS = 5000;
/** The most games of one load that IGDB is asked about: it takes four requests per second. */
const IGDB_BATCH = 15;

function hasIgdbConfig(): boolean {
	return Boolean(process.env.IGDB_CLIENT_ID?.trim() && process.env.IGDB_CLIENT_SECRET?.trim());
}

type EnrichedMetadata = {
	tags: string[];
	coopModes: string[];
	rating: number | null;
	price: GamePrice | null;
};

type MergeableListingMetadata = Partial<EnrichedMetadata> & { tags: string[] };

/**
 * Merges external enrichment metadata into a listing in place: appends unique tags and co-op
 * modes, and fills rating and price only when missing.
 */
export function mergeEnrichedMetadata(
	target: MergeableListingMetadata,
	enriched: Partial<EnrichedMetadata>
): void {
	if (enriched.tags?.length) {
		target.tags = [...new Set([...target.tags, ...enriched.tags])];
	}
	if (enriched.coopModes?.length) {
		target.coopModes = [...new Set([...(target.coopModes ?? []), ...enriched.coopModes])];
	}
	if (enriched.rating != null) target.rating ??= enriched.rating;
	if (enriched.price != null) target.price ??= enriched.price;
}

const optStr = z.string().optional().catch(undefined);
const optNum = z.number().optional().catch(undefined);
const optBool = z.boolean().optional().catch(undefined);

const igdbResponseSchema = z.array(
	z.object({
		name: optStr,
		rating: optNum,
		rating_count: optNum,
		genres: z
			.array(z.object({ name: optStr }))
			.optional()
			.catch(undefined),
		game_modes: z
			.array(z.object({ name: optStr }))
			.optional()
			.catch(undefined),
		multiplayer_modes: z
			.array(
				z.object({
					onlinecoop: optBool,
					offlinecoop: optBool,
					splitscreen: optBool
				})
			)
			.optional()
			.catch(undefined)
	})
);

async function getIgdbAccessToken(
	deps: ServerDeps,
	clientId: string,
	clientSecret: string
): Promise<string | null> {
	let ttlSeconds = 3300;
	const { value } = await getOrFetchCached<string | null>(
		deps,
		IGDB_TOKEN_CACHE_KEY,
		async () => {
			const url = new URL(TWITCH_OAUTH_URL);
			url.searchParams.set('client_id', clientId);
			url.searchParams.set('client_secret', clientSecret);
			url.searchParams.set('grant_type', 'client_credentials');

			const data = await fetchJson<{ access_token?: string; expires_in?: number }>(deps, url, {
				method: 'POST',
				timeoutMs: ENRICH_TIMEOUT_MS
			});
			if (!data?.access_token) return null;

			ttlSeconds = Math.max(60, (data.expires_in ?? 3600) - 300);
			return data.access_token;
		},
		{
			ttlSeconds: () => ttlSeconds,
			isValid: (token) => Boolean(token),
			ignoreCacheErrors: true
		}
	);
	return value;
}

/** With fewer players than this, one opinion moves the rating too much. */
const MIN_PLAYER_RATINGS = 20;

/** What IGDB's players say; `total_rating` would mix in the critics. */
function igdbRating(game: z.infer<typeof igdbResponseSchema>[number] | undefined): number | null {
	const rating = game?.rating;
	return rating != null &&
		Number.isFinite(rating) &&
		(game?.rating_count ?? 0) >= MIN_PLAYER_RATINGS
		? Math.max(0, Math.min(100, Math.round(rating)))
		: null;
}

/** The result with that title that most players rated: IGDB lists several games with a common one. */
function mostRated(results: z.infer<typeof igdbResponseSchema>, title: string) {
	return results
		.filter((game) => game.name && isSameGameTitle(game.name, title))
		.toSorted((a, b) => (b.rating_count ?? 0) - (a.rating_count ?? 0))
		.at(0);
}

/** IGDB refuses a fifth request within a second, and a refusal looks like a game without data. */
const IGDB_SPACING_MS = 260;
let nextIgdbSlot = 0;

async function waitForIgdb(): Promise<void> {
	const now = Date.now();
	const slot = Math.max(now, nextIgdbSlot);
	nextIgdbSlot = slot + IGDB_SPACING_MS;
	if (slot > now) await new Promise((resolve) => setTimeout(resolve, slot - now));
}

/** IGDB's results for a title, or null when it did not answer. */
async function searchIgdb(deps: ServerDeps, title: string, limit = 5) {
	const clientId = process.env.IGDB_CLIENT_ID?.trim();
	const clientSecret = process.env.IGDB_CLIENT_SECRET?.trim();
	const sanitized = title.replace(/["\\]/g, ' ').trim();
	if (!clientId || !clientSecret || !sanitized) return null;

	const token = await getIgdbAccessToken(deps, clientId, clientSecret);
	if (!token) return null;

	const query = [
		`search "${sanitized}";`,
		'fields name,genres.name,game_modes.name,rating,rating_count,multiplayer_modes.onlinecoop,multiplayer_modes.offlinecoop,multiplayer_modes.splitscreen;',
		`limit ${limit};`
	].join(' ');

	await waitForIgdb();
	const raw = await fetchJson<unknown>(deps, IGDB_GAMES_URL, {
		method: 'POST',
		headers: {
			'Client-ID': clientId,
			Authorization: `Bearer ${token}`,
			Accept: 'application/json',
			'Content-Type': 'text/plain'
		},
		body: query,
		timeoutMs: ENRICH_TIMEOUT_MS
	});
	const parsed = igdbResponseSchema.safeParse(raw);
	return parsed.success ? parsed.data : null;
}

async function fetchIgdbMetadata(
	deps: ServerDeps,
	title: string
): Promise<Omit<EnrichedMetadata, 'price'> | null> {
	const results = await searchIgdb(deps, title);
	if (!results || results.length === 0) return null;

	const sameTitle = mostRated(results, title);
	const match = sameTitle ?? results[0];

	const mps = match.multiplayer_modes ?? [];
	const { tags, coopModes } = normalizeTagsAndCoop(
		(match.genres ?? []).map((g) => g.name),
		(match.game_modes ?? []).map((m) => m.name),
		[
			mps.some((m) => m.onlinecoop) && 'Online Co-op',
			mps.some((m) => m.offlinecoop) && 'Local Co-op',
			mps.some((m) => m.splitscreen) && 'Split Screen'
		]
	);

	// The closest search result can be another game: good enough for genres, not for a rating.
	return { tags, coopModes, rating: igdbRating(sameTitle) };
}

/** Whether a rating can be looked up at all. */
export function hasRatingSource(): boolean {
	return hasIgdbConfig() || hasItadConfig();
}

/**
 * What players think of a game, from 0 to 100: the share of positive reviews on Steam, or else
 * IGDB's players. `answered` is false when a source could not say and the other had nothing.
 */
export async function findPlayerRating(
	deps: ServerDeps,
	game: { title: string; steamAppId?: number | null }
): Promise<{ answered: boolean; rating: number | null }> {
	const reviews = await fetchPlayerReviews(deps, game, MIN_PLAYER_RATINGS);
	if (reviews) return { answered: true, rating: Math.min(100, Math.round(reviews.score)) };

	const results = hasIgdbConfig() ? await searchIgdb(deps, baseGameTitle(game.title), 20) : [];
	const rating = results ? igdbRating(mostRated(results, game.title)) : null;
	return { answered: rating !== null || (reviews === null && results !== null), rating };
}

export async function enrichGameMetadata(
	deps: ServerDeps,
	title: string,
	provider: 'steam' | 'epic'
): Promise<EnrichedMetadata | null> {
	const hasIgdb = hasIgdbConfig();
	if (!hasIgdb && !hasItadConfig()) return null;

	const [igdb, prices] = await Promise.all([
		hasIgdb ? fetchIgdbMetadata(deps, title) : Promise.resolve(null),
		fetchStorePrices(deps, provider, [title])
	]);
	const price = prices?.get(title.trim()) ?? null;

	if (!igdb && !price) return null;

	return {
		tags: igdb?.tags ?? [],
		coopModes: igdb?.coopModes ?? [],
		rating: igdb?.rating ?? null,
		price
	};
}

export async function enrichListingsBatch(
	deps: ServerDeps,
	inputs: UpsertListingInput[],
	options: { provider: 'steam' | 'epic'; includePrice?: boolean }
): Promise<void> {
	if (options.includePrice) {
		const unpriced = inputs.filter((input) => input.price === null);
		const prices = await fetchStorePrices(
			deps,
			options.provider,
			unpriced.map((input) => input.title)
		);
		for (const input of unpriced) input.price = prices?.get(input.title.trim()) ?? null;
	}
	if (!hasIgdbConfig()) return;

	const candidates = (
		options.includePrice ? inputs : inputs.filter((i) => i.kind === 'game' && i.rating == null)
	).slice(0, IGDB_BATCH);
	await mapWithConcurrency(candidates, 4, async (input) => {
		const enriched = await fetchIgdbMetadata(deps, input.title);
		if (enriched) mergeEnrichedMetadata(input, enriched);
	});
}
