import { Hono } from 'hono';
import { getCatalogRecommendations } from '../db/catalog';
import { fetchGamePassCatalog } from '../providers/gamepass';
import { fetchTrendingMultiplayer } from '../providers/steam';
import { onFailure, type ApiEnv } from './shared';

const PUBLIC_CACHE_CONTROL = 'public, max-age=300, s-maxage=3600, stale-while-revalidate=86400';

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
	.get('/catalog/recommendations', async (c) => {
		const tags = (c.req.query('tags') ?? '')
			.split(',')
			.map((t) => t.trim())
			.filter(Boolean);
		const candidates = await getCatalogRecommendations(c.var.deps, tags, 20);
		return c.json({ candidates });
	});
