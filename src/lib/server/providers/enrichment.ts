import { z } from 'zod';
import type { ServerDeps } from '../deps';
import { formatGamePrice, normalizeGameName } from '$lib/domain/matching';
import type { GamePrice } from '$lib/types';
import type { UpsertListingInput } from '../db/catalog';
import { getOrFetchCached } from '../db/kv-cache';
import { fetchJson, mapWithConcurrency, normalizeTagsAndCoop } from './utils';

const TWITCH_OAUTH_URL = 'https://id.twitch.tv/oauth2/token';
const IGDB_GAMES_URL = 'https://api.igdb.com/v4/games';
const ITAD_BASE_URL = 'https://api.isthereanydeal.com';
const IGDB_TOKEN_CACHE_KEY = 'igdb:oauth_token';
const ENRICH_TIMEOUT_MS = 5000;

const ITAD_SHOP_IDS: Record<'steam' | 'epic', number> = {
	steam: 61,
	epic: 16
};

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

const itadLookupSchema = z.object({
	found: optBool,
	game: z.object({ id: optStr }).optional().catch(undefined)
});

const itadInfoSchema = z.object({
	reviews: z
		.array(
			z.object({
				score: z.number().nullish().catch(null),
				source: optStr,
				count: z.number().nullish().catch(null)
			})
		)
		.optional()
		.catch(undefined)
});

const itadAmountSchema = z
	.object({ amount: optNum, amountInt: optNum, currency: optStr })
	.optional()
	.catch(undefined);

const itadPricesSchema = z.array(
	z.object({
		id: optStr,
		deals: z
			.array(
				z.object({
					shop: z.object({ id: optNum }).optional().catch(undefined),
					price: itadAmountSchema,
					regular: itadAmountSchema,
					cut: optNum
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

/** IGDB's results for a title, or null when it did not answer. */
async function searchIgdb(deps: ServerDeps, title: string) {
	const clientId = process.env.IGDB_CLIENT_ID?.trim();
	const clientSecret = process.env.IGDB_CLIENT_SECRET?.trim();
	const sanitized = title.replace(/["\\]/g, ' ').trim();
	if (!clientId || !clientSecret || !sanitized) return null;

	const token = await getIgdbAccessToken(deps, clientId, clientSecret);
	if (!token) return null;

	const query = [
		`search "${sanitized}";`,
		'fields name,genres.name,game_modes.name,rating,rating_count,multiplayer_modes.onlinecoop,multiplayer_modes.offlinecoop,multiplayer_modes.splitscreen;',
		'limit 5;'
	].join(' ');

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

	const targetNorm = normalizeGameName(title);
	const sameTitle = results.find((r) => r.name && normalizeGameName(r.name) === targetNorm);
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

function toCents(amount?: { amount?: number; amountInt?: number }): number | undefined {
	return (
		amount?.amountInt ?? (amount?.amount != null ? Math.round(amount.amount * 100) : undefined)
	);
}

/** ITAD's id for a game: null when it has none, undefined when it did not answer. */
async function findItadGame(
	deps: ServerDeps,
	apiKey: string,
	game: { title: string; steamAppId?: number | null }
): Promise<string | null | undefined> {
	const url = new URL(`${ITAD_BASE_URL}/games/lookup/v1`);
	url.searchParams.set('key', apiKey);
	if (game.steamAppId) url.searchParams.set('appid', String(game.steamAppId));
	else url.searchParams.set('title', game.title.trim());

	const raw = await fetchJson<unknown>(deps, url, { timeoutMs: ENRICH_TIMEOUT_MS });
	const lookup = itadLookupSchema.safeParse(raw);
	if (!lookup.success || lookup.data.found === undefined) return undefined;
	return lookup.data.found ? (lookup.data.game?.id ?? null) : null;
}

/** Whether a rating can be looked up at all. */
export function hasRatingSource(): boolean {
	return hasIgdbConfig() || Boolean(process.env.ITAD_API_KEY?.trim());
}

/** A rating, or null; `answered` is false when the source could not say. */
type RatingLookup = { answered: boolean; rating: number | null };

/** The share of positive player reviews on Steam, also for a game of another store. */
export async function fetchItadRating(
	deps: ServerDeps,
	game: { title: string; steamAppId?: number | null }
): Promise<RatingLookup> {
	const apiKey = process.env.ITAD_API_KEY?.trim();
	if (!apiKey || !game.title.trim()) return { answered: true, rating: null };
	const id = await findItadGame(deps, apiKey, game);
	if (!id) return { answered: id === null, rating: null };

	const url = new URL(`${ITAD_BASE_URL}/games/info/v2`);
	url.searchParams.set('key', apiKey);
	url.searchParams.set('id', id);
	const info = itadInfoSchema.safeParse(
		await fetchJson<unknown>(deps, url, { timeoutMs: ENRICH_TIMEOUT_MS })
	);
	if (!info.success) return { answered: false, rating: null };

	const players = info.data.reviews?.find((review) => review.source === 'Steam');
	const score = (players?.count ?? 0) >= MIN_PLAYER_RATINGS ? (players?.score ?? null) : null;
	return {
		answered: true,
		rating: score !== null && score > 0 && score <= 100 ? Math.round(score) : null
	};
}

/** IGDB's rating for a game with exactly this title. */
export async function fetchIgdbRating(deps: ServerDeps, title: string): Promise<RatingLookup> {
	if (!hasIgdbConfig()) return { answered: true, rating: null };
	const results = await searchIgdb(deps, title);
	const target = normalizeGameName(title);
	const sameTitle = results?.find((game) => game.name && normalizeGameName(game.name) === target);
	return { answered: results !== null, rating: igdbRating(sameTitle) };
}

async function fetchItadPrice(
	deps: ServerDeps,
	title: string,
	provider: 'steam' | 'epic'
): Promise<GamePrice | null> {
	const apiKey = process.env.ITAD_API_KEY?.trim();
	if (!apiKey || !title.trim()) return null;
	const gameId = await findItadGame(deps, apiKey, { title });
	if (!gameId) return null;

	const shopId = ITAD_SHOP_IDS[provider];
	const pricesUrl = new URL(`${ITAD_BASE_URL}/games/prices/v3`);
	pricesUrl.searchParams.set('key', apiKey);
	pricesUrl.searchParams.set('country', 'US');
	pricesUrl.searchParams.set('shops', String(shopId));

	const pricesRaw = await fetchJson<unknown>(deps, pricesUrl, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify([gameId]),
		timeoutMs: ENRICH_TIMEOUT_MS
	});
	const entries = itadPricesSchema.safeParse(pricesRaw);
	if (!entries.success) return null;

	const entry = entries.data.find((e) => e.id === gameId) ?? entries.data[0];
	const deal = entry?.deals?.find((d) => d.shop?.id === shopId) ?? entry?.deals?.[0];
	if (!deal?.price) return null;

	const currency = deal.price.currency || deal.regular?.currency || 'USD';
	const finalCents = toCents(deal.price) ?? 0;
	const initialCents = toCents(deal.regular) ?? finalCents;
	const discountPercent =
		deal.cut != null
			? Math.max(0, Math.round(deal.cut))
			: initialCents > 0
				? Math.max(0, Math.round(((initialCents - finalCents) / initialCents) * 100))
				: 0;

	const basePrice: GamePrice = {
		currency,
		initial: initialCents,
		final: finalCents,
		discountPercent,
		formatted: ''
	};
	return { ...basePrice, formatted: formatGamePrice(basePrice) ?? '' };
}

export async function enrichGameMetadata(
	deps: ServerDeps,
	title: string,
	provider: 'steam' | 'epic'
): Promise<EnrichedMetadata | null> {
	const hasIgdb = hasIgdbConfig();
	const hasItad = Boolean(process.env.ITAD_API_KEY?.trim());
	if (!hasIgdb && !hasItad) return null;

	const [igdb, price] = await Promise.all([
		hasIgdb ? fetchIgdbMetadata(deps, title) : Promise.resolve(null),
		hasItad ? fetchItadPrice(deps, title, provider) : Promise.resolve(null)
	]);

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
	const hasIgdb = hasIgdbConfig();
	const hasItad = Boolean(options.includePrice && process.env.ITAD_API_KEY?.trim());
	if (!hasIgdb && !hasItad) return;

	const candidates = (
		options.includePrice ? inputs : inputs.filter((i) => i.kind === 'game' && i.rating == null)
	).slice(0, 15);

	await mapWithConcurrency(candidates, 4, async (input) => {
		const enriched = options.includePrice
			? await enrichGameMetadata(deps, input.title, options.provider)
			: await fetchIgdbMetadata(deps, input.title);
		if (enriched) mergeEnrichedMetadata(input, enriched);
	});
}
