import { Hono } from 'hono';
import type { GameCard } from '$lib/types';
import { getCatalogRecommendations } from '../db/catalog';
import { fetchGamePassCatalog } from '../providers/gamepass';
import { fetchTrendingMultiplayer } from '../providers/steam';
import type { ApiEnv } from './shared';

export const catalog = new Hono<ApiEnv>();

catalog.get('/gamepass', async (c) => {
	try {
		const games = await fetchGamePassCatalog();
		if (games.length > 0) {
			c.header('Cache-Control', 'public, max-age=300, s-maxage=3600, stale-while-revalidate=86400');
		}
		return c.json({ games });
	} catch (err) {
		console.error('[api/gamepass] failed:', err);
		return c.json({ error: 'Failed to load Game Pass catalog', games: [] as GameCard[] }, 502);
	}
});

catalog.get('/trending', async (c) => {
	try {
		const payload = await fetchTrendingMultiplayer();
		if (payload.games.length > 0) {
			c.header('Cache-Control', 'public, max-age=300, s-maxage=3600, stale-while-revalidate=86400');
		}
		return c.json(payload);
	} catch (err) {
		console.error('[api/trending] failed:', err);
		return c.json({ error: 'Failed to load trending games', games: [] }, 502);
	}
});

catalog.get('/catalog/recommendations', async (c) => {
	const rawTags = c.req.query('tags') ?? '';
	const tags = rawTags
		.split(',')
		.map((t) => t.trim())
		.filter(Boolean);

	const candidates = await getCatalogRecommendations(tags, 20);
	return c.json({ candidates });
});
