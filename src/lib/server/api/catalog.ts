import { toGameTags } from '$lib/domain/game-tags';
import { Hono } from 'hono';
import { z } from 'zod';
import { getCachedListings, getCatalogRecommendations } from '../db/catalog';
import { fetchGamePassCatalog } from '../providers/gamepass';
import { fetchTrendingMultiplayer } from '../providers/steam';
import { STEAM_PRICE_BATCH, parseSteamCurrency, type SteamCurrency } from '$lib/domain/currency';
import { fetchEpicRegionalPrices } from '../providers/epic-prices';
import { completeRatings } from '../providers/ratings';
import type { GamePrice } from '$lib/types';
import { PUBLIC_CACHE_CONTROL, onFailure, zodJson, type ApiEnv } from './shared';

const MAX_RATED_GAMES = 5000;
const ratingsSchema = z.object({
	provider: z.enum(['steam', 'epic']),
	storeGameIds: z.array(z.string().trim().min(1).max(100)).max(MAX_RATED_GAMES)
});

const storeGameIdSchema = z.string().trim().min(1).max(100);
const epicPricesSchema = z.object({
	currency: z
		.string()
		.transform((value) => parseSteamCurrency(value))
		.refine((value): value is SteamCurrency => value !== null, 'Unknown currency'),
	storeGameIds: z.array(storeGameIdSchema).min(1).max(STEAM_PRICE_BATCH)
});

export const catalog = new Hono<ApiEnv>()
	.get(
		'/gamepass',
		onFailure(502, 'gamepass_failed', 'Failed to load Game Pass catalog', { games: [] }),
		async (c) => {
			const games = await fetchGamePassCatalog(c.var.deps);
			if (games.length > 0) c.header('Cache-Control', PUBLIC_CACHE_CONTROL);
			return c.json({ games });
		}
	)
	.get(
		'/trending',
		onFailure(502, 'trending_failed', 'Failed to load trending games', { games: [] }),
		async (c) => {
			const payload = await fetchTrendingMultiplayer(c.var.deps);
			if (payload.games.length > 0) c.header('Cache-Control', PUBLIC_CACHE_CONTROL);
			return c.json(payload);
		}
	)
	.post(
		'/catalog/ratings',
		onFailure(502, 'ratings_failed', 'Failed to load ratings'),
		zodJson(ratingsSchema, { error: 'Send a store and its game ids.' }),
		async (c) => {
			const { provider, storeGameIds } = c.req.valid('json');
			const listings = await getCachedListings(c.var.deps, provider, [...new Set(storeGameIds)]);
			return c.json(await completeRatings(c.var.deps, provider, [...listings.values()]));
		}
	)
	.post(
		'/catalog/epic-prices',
		onFailure(502, 'epic_prices_failed', 'Failed to load Epic prices'),
		zodJson(epicPricesSchema, { error: 'Send a currency and a list of Epic game ids.' }),
		async (c) => {
			const { currency, storeGameIds } = c.req.valid('json');
			const prices = await fetchEpicRegionalPrices(c.var.deps, currency, storeGameIds);
			return c.json({ prices: Object.fromEntries(prices) as Record<string, GamePrice | null> });
		}
	)
	.get('/catalog/recommendations', async (c) => {
		const tags = toGameTags((c.req.query('tags') ?? '').split(','));
		const candidates = await getCatalogRecommendations(c.var.deps, tags, 20);
		if (candidates.length > 0) c.header('Cache-Control', PUBLIC_CACHE_CONTROL);
		return c.json({ candidates });
	});
