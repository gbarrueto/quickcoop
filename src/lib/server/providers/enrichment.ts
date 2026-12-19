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
	maxPlayers: string | null;
	price: GamePrice | null;
};

type MergeableListingMetadata = Partial<EnrichedMetadata> & { tags: string[] };

/**
 * Merges external enrichment metadata into a listing in place: appends unique tags and co-op
 * modes, and fills rating, maxPlayers, and price only when missing.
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
	if (enriched.maxPlayers != null) target.maxPlayers ??= enriched.maxPlayers;
	if (enriched.price != null) target.price ??= enriched.price;
}

const optStr = z.string().optional().catch(undefined);
const optNum = z.number().optional().catch(undefined);
const optBool = z.boolean().optional().catch(undefined);

const igdbResponseSchema = z.array(
	z.object({
		name: optStr,
		total_rating: optNum,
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
					splitscreen: optBool,
					onlinecoopmax: optNum,
					offlinecoopmax: optNum,
					onlinemax: optNum,
					offlinemax: optNum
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
			isValidCached: (token) => Boolean(token),
			shouldCache: (token) => Boolean(token),
			ignoreCacheErrors: true
		}
	);
	return value;
}

async function fetchIgdbMetadata(
	deps: ServerDeps,
	title: string
): Promise<Omit<EnrichedMetadata, 'price'> | null> {
	const clientId = process.env.IGDB_CLIENT_ID?.trim();
	const clientSecret = process.env.IGDB_CLIENT_SECRET?.trim();
	const sanitized = title.replace(/["\\]/g, ' ').trim();
	if (!clientId || !clientSecret || !sanitized) return null;

	const token = await getIgdbAccessToken(deps, clientId, clientSecret);
	if (!token) return null;

	const query = [
		`search "${sanitized}";`,
		'fields name,genres.name,game_modes.name,total_rating,multiplayer_modes.onlinecoop,multiplayer_modes.offlinecoop,multiplayer_modes.splitscreen,multiplayer_modes.onlinecoopmax,multiplayer_modes.offlinecoopmax,multiplayer_modes.onlinemax,multiplayer_modes.offlinemax;',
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
	if (!parsed.success || parsed.data.length === 0) return null;

	const targetNorm = normalizeGameName(title);
	const match =
		parsed.data.find((r) => r.name && normalizeGameName(r.name) === targetNorm) ?? parsed.data[0];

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

	let maxCoop = 0;
	let maxOnline = 0;
	for (const mp of mps) {
		maxCoop = Math.max(maxCoop, mp.onlinecoopmax ?? 0, mp.offlinecoopmax ?? 0);
		maxOnline = Math.max(maxOnline, mp.onlinemax ?? 0, mp.offlinemax ?? 0);
	}

	const bestMax = maxCoop > 1 ? maxCoop : maxOnline > 1 ? maxOnline : 0;
	const maxPlayers = bestMax > 0 ? `Up to ${bestMax} players` : null;
	const rating =
		match.total_rating != null && Number.isFinite(match.total_rating)
			? Math.max(0, Math.min(100, Math.round(match.total_rating)))
			: null;

	return { tags, coopModes, rating, maxPlayers };
}

function toCents(amount?: { amount?: number; amountInt?: number }): number | undefined {
	return (
		amount?.amountInt ?? (amount?.amount != null ? Math.round(amount.amount * 100) : undefined)
	);
}

async function fetchItadPrice(
	deps: ServerDeps,
	title: string,
	provider: 'steam' | 'epic'
): Promise<GamePrice | null> {
	const apiKey = process.env.ITAD_API_KEY?.trim();
	const trimmed = title.trim();
	if (!apiKey || !trimmed) return null;

	const lookupUrl = new URL(`${ITAD_BASE_URL}/games/lookup/v1`);
	lookupUrl.searchParams.set('key', apiKey);
	lookupUrl.searchParams.set('title', trimmed);

	const lookupRaw = await fetchJson<unknown>(deps, lookupUrl, { timeoutMs: ENRICH_TIMEOUT_MS });
	const lookup = itadLookupSchema.safeParse(lookupRaw);
	const gameId = lookup.success && lookup.data.found ? lookup.data.game?.id : undefined;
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
		maxPlayers: igdb?.maxPlayers ?? null,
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
