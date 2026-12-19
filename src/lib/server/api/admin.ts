import { Hono } from 'hono';
import { z } from 'zod';
import { STORE_IDS, type StoreId } from '$lib/platforms';
import { getCatalogCurationReport, patchListingCuration } from '../db/catalog';
import { enrichGameMetadata, mergeEnrichedMetadata } from '../providers/enrichment';
import { mapWithConcurrency } from '../providers/utils';
import { safeEqualStrings, zodJson, zodQuery, type ApiEnv } from './shared';

const curateItemSchema = z.object({
	provider: z.enum(STORE_IDS as [StoreId, ...StoreId[]]),
	storeGameId: z.string().min(1),
	title: z.string().optional(),
	enrichFromAdapters: z.boolean().optional(),
	tags: z.array(z.string()).optional(),
	coopModes: z.array(z.string()).optional(),
	description: z.string().nullable().optional(),
	rating: z.number().min(0).max(100).nullable().optional(),
	maxPlayers: z.string().nullable().optional(),
	images: z.array(z.object({ type: z.string(), url: z.string().url() })).optional(),
	price: z
		.object({
			currency: z.string(),
			initial: z.number(),
			final: z.number(),
			discountPercent: z.number(),
			formatted: z.string()
		})
		.nullable()
		.optional()
});

const curatePayloadSchema = z.object({
	items: z.array(curateItemSchema).min(1).max(200)
});

const curateQuerySchema = z.object({
	provider: z.enum(['all', ...(STORE_IDS as [StoreId, ...StoreId[]])]).catch('epic'),
	missing: z.enum(['price', 'rating', 'tags', 'image', 'description', 'any']).catch('price'),
	limit: z.coerce
		.number()
		.finite()
		.catch(200)
		.transform((n) => Math.min(500, Math.max(1, n)))
});

export const admin = new Hono<ApiEnv>()
	.use('/curate', async (c, next) => {
		const expectedSecret = process.env.CURATION_SECRET?.trim();
		const providedSecret = c.req.header('x-curation-secret') ?? '';
		if (!expectedSecret || !safeEqualStrings(providedSecret, expectedSecret)) {
			return c.json({ error: 'Unauthorized' }, 401);
		}
		await next();
	})
	.get('/curate', zodQuery(curateQuerySchema, { error: 'Invalid query' }), async (c) => {
		const { provider, missing, limit } = c.req.valid('query');
		const { summary, listings } = await getCatalogCurationReport(c.var.deps, {
			provider,
			missing,
			limit
		});
		return c.json({ provider, missing, count: listings.length, summary, listings });
	})
	.post(
		'/curate',
		zodJson(curatePayloadSchema, (issues) => ({ error: 'Invalid curation payload', issues })),
		async (c) => {
			const deps = c.var.deps;
			const { items } = c.req.valid('json');

			const prepared = await mapWithConcurrency(items, 4, async (item) => {
				const metadata = {
					tags: item.tags,
					coopModes: item.coopModes,
					rating: item.rating,
					maxPlayers: item.maxPlayers,
					price: item.price
				};

				const enriched =
					item.enrichFromAdapters &&
					item.title &&
					(item.provider === 'steam' || item.provider === 'epic')
						? await enrichGameMetadata(deps, item.title, item.provider)
						: null;
				if (enriched) {
					const merged = { ...metadata, tags: metadata.tags ?? [] };
					mergeEnrichedMetadata(merged, enriched);
					return {
						provider: item.provider,
						storeGameId: item.storeGameId,
						description: item.description,
						images: item.images,
						...merged
					};
				}

				return {
					provider: item.provider,
					storeGameId: item.storeGameId,
					description: item.description,
					images: item.images,
					...metadata
				};
			});

			let updated = 0;
			let notFound = 0;
			for (const patch of prepared) {
				if (await patchListingCuration(deps, patch)) updated += 1;
				else notFound += 1;
			}

			return c.json({ updated, notFound });
		}
	);
