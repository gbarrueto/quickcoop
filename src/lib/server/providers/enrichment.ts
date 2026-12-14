import type { ServerDeps } from '../deps';
import { formatGamePrice, isCoopOrMultiplayerLabel, normalizeGameName } from '$lib/domain/matching';
import type { GamePrice } from '$lib/types';
import { getOrFetchCached } from '../db/kv-cache';

const TWITCH_OAUTH_URL = 'https://id.twitch.tv/oauth2/token';
const IGDB_GAMES_URL = 'https://api.igdb.com/v4/games';
const ITAD_BASE_URL = 'https://api.isthereanydeal.com';
const IGDB_TOKEN_CACHE_KEY = 'igdb:oauth_token';
const ENRICH_TIMEOUT_MS = 5000;

const ITAD_SHOP_IDS: Record<'steam' | 'epic', number> = {
	steam: 61,
	epic: 16
};

export function hasIgdbConfig(): boolean {
	return Boolean(process.env.IGDB_CLIENT_ID?.trim() && process.env.IGDB_CLIENT_SECRET?.trim());
}

export function hasEnrichmentConfig(): boolean {
	return hasIgdbConfig() || Boolean(process.env.ITAD_API_KEY?.trim());
}

export type EnrichedMetadata = {
	tags: string[];
	coopModes: string[];
	rating: number | null;
	maxPlayers: string | null;
	price: GamePrice | null;
};

export type MergeableListingMetadata = {
	tags: string[];
	coopModes?: string[];
	rating?: number | null;
	maxPlayers?: string | null;
	price?: GamePrice | null;
};

/**
 * Merges external enrichment metadata into a listing in place: appends unique tags and co-op
 * modes, and fills rating, maxPlayers, and price only when missing.
 */
export function mergeEnrichedMetadata(
	target: MergeableListingMetadata,
	enriched: Partial<EnrichedMetadata>
): void {
	if (enriched.tags && enriched.tags.length > 0) {
		target.tags = [...new Set([...target.tags, ...enriched.tags])];
	}
	if (enriched.coopModes && enriched.coopModes.length > 0) {
		target.coopModes = [...new Set([...(target.coopModes ?? []), ...enriched.coopModes])];
	}
	if (enriched.rating != null) {
		target.rating = target.rating ?? enriched.rating;
	}
	if (enriched.maxPlayers != null) {
		target.maxPlayers = target.maxPlayers ?? enriched.maxPlayers;
	}
	if (enriched.price != null) {
		target.price = target.price ?? enriched.price;
	}
}

type IgdbGameRecord = {
	name?: string;
	total_rating?: number;
	genres?: Array<{ name?: string }>;
	game_modes?: Array<{ name?: string }>;
	multiplayer_modes?: Array<{
		onlinecoop?: boolean;
		offlinecoop?: boolean;
		splitscreen?: boolean;
		onlinecoopmax?: number;
		offlinecoopmax?: number;
		onlinemax?: number;
		offlinemax?: number;
	}>;
};

type ItadLookupResponse = {
	found?: boolean;
	game?: { id?: string; title?: string };
};

type ItadPriceEntry = {
	id?: string;
	deals?: Array<{
		shop?: { id?: number; name?: string };
		price?: { amount?: number; amountInt?: number; currency?: string };
		regular?: { amount?: number; amountInt?: number; currency?: string };
		cut?: number;
	}>;
};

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

			const res = await deps.fetch(url, {
				method: 'POST',
				signal: AbortSignal.timeout(ENRICH_TIMEOUT_MS)
			});
			if (!res.ok) return null;

			const data = (await res.json()) as { access_token?: string; expires_in?: number };
			if (!data.access_token) return null;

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

export async function fetchIgdbMetadata(
	deps: ServerDeps,
	title: string
): Promise<Omit<EnrichedMetadata, 'price'> | null> {
	const clientId = process.env.IGDB_CLIENT_ID?.trim();
	const clientSecret = process.env.IGDB_CLIENT_SECRET?.trim();
	const sanitized = title.replace(/["\\]/g, ' ').trim();
	if (!clientId || !clientSecret || !sanitized) return null;

	try {
		const token = await getIgdbAccessToken(deps, clientId, clientSecret);
		if (!token) return null;

		const query = [
			`search "${sanitized}";`,
			'fields name,genres.name,game_modes.name,total_rating,multiplayer_modes.onlinecoop,multiplayer_modes.offlinecoop,multiplayer_modes.splitscreen,multiplayer_modes.onlinecoopmax,multiplayer_modes.offlinecoopmax,multiplayer_modes.onlinemax,multiplayer_modes.offlinemax;',
			'limit 5;'
		].join(' ');

		const res = await deps.fetch(IGDB_GAMES_URL, {
			method: 'POST',
			headers: {
				'Client-ID': clientId,
				Authorization: `Bearer ${token}`,
				Accept: 'application/json',
				'Content-Type': 'text/plain'
			},
			body: query,
			signal: AbortSignal.timeout(ENRICH_TIMEOUT_MS)
		});
		if (!res.ok) return null;

		const records = (await res.json()) as IgdbGameRecord[];
		if (!Array.isArray(records) || records.length === 0) return null;

		const targetNorm = normalizeGameName(title);
		const match =
			records.find((r) => r.name && normalizeGameName(r.name) === targetNorm) ?? records[0];

		const genreTags = (match.genres ?? [])
			.map((g) => g.name?.trim())
			.filter((n): n is string => Boolean(n));

		const modeNames = (match.game_modes ?? [])
			.map((m) => m.name?.trim())
			.filter((n): n is string => Boolean(n));

		const coopSet = new Set<string>();
		let maxCoop = 0;
		let maxOnline = 0;

		for (const mode of modeNames) {
			if (isCoopOrMultiplayerLabel(mode)) {
				coopSet.add(mode);
			}
		}

		for (const mp of match.multiplayer_modes ?? []) {
			if (mp.onlinecoop) coopSet.add('Online Co-op');
			if (mp.offlinecoop) coopSet.add('Local Co-op');
			if (mp.splitscreen) coopSet.add('Split Screen');
			if (typeof mp.onlinecoopmax === 'number' && mp.onlinecoopmax > maxCoop) {
				maxCoop = mp.onlinecoopmax;
			}
			if (typeof mp.offlinecoopmax === 'number' && mp.offlinecoopmax > maxCoop) {
				maxCoop = mp.offlinecoopmax;
			}
			if (typeof mp.onlinemax === 'number' && mp.onlinemax > maxOnline) {
				maxOnline = mp.onlinemax;
			}
			if (typeof mp.offlinemax === 'number' && mp.offlinemax > maxOnline) {
				maxOnline = mp.offlinemax;
			}
		}

		const bestMax = maxCoop > 1 ? maxCoop : maxOnline > 1 ? maxOnline : 0;
		const maxPlayers = bestMax > 0 ? `Up to ${bestMax} players` : null;
		const rating =
			typeof match.total_rating === 'number' && Number.isFinite(match.total_rating)
				? Math.max(0, Math.min(100, Math.round(match.total_rating)))
				: null;

		const coopModes = [...coopSet];
		const tags = [...new Set([...genreTags, ...coopModes])];

		return { tags, coopModes, rating, maxPlayers };
	} catch {
		return null;
	}
}

async function fetchItadPrice(
	deps: ServerDeps,
	title: string,
	provider: 'steam' | 'epic'
): Promise<GamePrice | null> {
	const apiKey = process.env.ITAD_API_KEY?.trim();
	const trimmed = title.trim();
	if (!apiKey || !trimmed) return null;

	try {
		const lookupUrl = new URL(`${ITAD_BASE_URL}/games/lookup/v1`);
		lookupUrl.searchParams.set('key', apiKey);
		lookupUrl.searchParams.set('title', trimmed);

		const lookupRes = await deps.fetch(lookupUrl, {
			signal: AbortSignal.timeout(ENRICH_TIMEOUT_MS)
		});
		if (!lookupRes.ok) return null;

		const lookup = (await lookupRes.json()) as ItadLookupResponse;
		const gameId = lookup.found ? lookup.game?.id : undefined;
		if (!gameId) return null;

		const shopId = ITAD_SHOP_IDS[provider];
		const pricesUrl = new URL(`${ITAD_BASE_URL}/games/prices/v3`);
		pricesUrl.searchParams.set('key', apiKey);
		pricesUrl.searchParams.set('country', 'US');
		pricesUrl.searchParams.set('shops', String(shopId));

		const pricesRes = await deps.fetch(pricesUrl, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify([gameId]),
			signal: AbortSignal.timeout(ENRICH_TIMEOUT_MS)
		});
		if (!pricesRes.ok) return null;

		const entries = (await pricesRes.json()) as ItadPriceEntry[];
		const entry = Array.isArray(entries)
			? (entries.find((e) => e.id === gameId) ?? entries[0])
			: null;
		const deal = entry?.deals?.find((d) => d.shop?.id === shopId) ?? entry?.deals?.[0];
		if (!deal?.price) return null;

		const currency = deal.price.currency || deal.regular?.currency || 'USD';
		const finalCents =
			typeof deal.price.amountInt === 'number'
				? deal.price.amountInt
				: Math.round((deal.price.amount ?? 0) * 100);
		const initialCents =
			typeof deal.regular?.amountInt === 'number'
				? deal.regular.amountInt
				: typeof deal.regular?.amount === 'number'
					? Math.round(deal.regular.amount * 100)
					: finalCents;
		const discountPercent =
			typeof deal.cut === 'number'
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
		return {
			...basePrice,
			formatted: formatGamePrice(basePrice) ?? ''
		};
	} catch {
		return null;
	}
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
