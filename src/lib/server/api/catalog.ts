import { Hono } from 'hono';
import { z } from 'zod';
import { getCachedListings, getCatalogRecommendations } from '../db/catalog';
import { fetchGamePassCatalog } from '../providers/gamepass';
import { fetchTrendingMultiplayer } from '../providers/steam';
import { completeRatings } from '../providers/ratings';
import { PUBLIC_CACHE_CONTROL, onFailure, zodJson, type ApiEnv } from './shared';

const MAX_RATED_GAMES = 5000;
const ratingsSchema = z.object({
	provider: z.enum(['steam', 'epic']),
	storeGameIds: z.array(z.string().trim().min(1).max(100)).max(MAX_RATED_GAMES)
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
	.get('/catalog/recommendations', async (c) => {
		const tags = (c.req.query('tags') ?? '')
			.split(',')
			.map((t) => t.trim())
			.filter(Boolean);
		const candidates = await getCatalogRecommendations(c.var.deps, tags, 20);
		if (candidates.length > 0) c.header('Cache-Control', PUBLIC_CACHE_CONTROL);
		return c.json({ candidates });
	});
