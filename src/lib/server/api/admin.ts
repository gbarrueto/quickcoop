import { Hono } from 'hono';
import { z } from 'zod';
import { STORE_IDS, isStoreId, type StoreId } from '$lib/platforms';
import {
	getCatalogCurationReport,
	patchListingCuration,
	type CurationMissingFilter
} from '../db/catalog';
import { enrichGameMetadata, mergeEnrichedMetadata } from '../providers/enrichment';
import { mapWithConcurrency } from '../providers/utils';
import { safeEqualStrings, type ApiEnv } from './shared';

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

const VALID_CURATE_MISSING = new Set<CurationMissingFilter>([
	'price',
	'rating',
	'tags',
	'image',
	'description',
	'any'
]);

export const admin = new Hono<ApiEnv>();

admin.use('/curate', async (c, next) => {
	const expectedSecret = process.env.CURATION_SECRET?.trim();
	const providedSecret = c.req.header('x-curation-secret') ?? '';
	if (!expectedSecret || !safeEqualStrings(providedSecret, expectedSecret)) {
		return c.json({ error: 'Unauthorized' }, 401);
	}
	await next();
});

admin.get('/curate', async (c) => {
	const deps = c.var.deps;
	const rawProvider = c.req.query('provider')?.trim() || 'epic';
	const provider = rawProvider === 'all' || isStoreId(rawProvider) ? rawProvider : 'epic';
	const rawMissing = c.req.query('missing')?.trim() || 'price';
	const missing: CurationMissingFilter = VALID_CURATE_MISSING.has(
		rawMissing as CurationMissingFilter
	)
		? (rawMissing as CurationMissingFilter)
		: 'price';
	const rawLimit = Number(c.req.query('limit') ?? 200);
	const limit = Math.min(500, Math.max(1, Number.isFinite(rawLimit) ? rawLimit : 200));

	const { summary, listings } = await getCatalogCurationReport(deps, { provider, missing, limit });

	return c.json({ provider, missing, count: listings.length, summary, listings });
});

admin.post('/curate', async (c) => {
	const deps = c.var.deps;
	const parsed = curatePayloadSchema.safeParse(await c.req.json().catch(() => null));
	if (!parsed.success) {
		return c.json({ error: 'Invalid curation payload', issues: parsed.error.issues }, 400);
	}

	const prepared = await mapWithConcurrency(parsed.data.items, 4, async (item) => {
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
			mergeEnrichedMetadata(Object.assign(metadata, { tags: metadata.tags ?? [] }), enriched);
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
		const ok = await patchListingCuration(deps, patch);
		if (ok) updated += 1;
		else notFound += 1;
	}

	return c.json({ updated, notFound });
});
