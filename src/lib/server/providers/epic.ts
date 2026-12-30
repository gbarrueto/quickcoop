import type { ServerDeps } from '../deps';
import { hashIdFromString } from '$lib/domain/matching';
import type { GameCard, GameDlc, ParsedRequirements } from '$lib/types';
import {
	getCachedListings,
	upsertListings,
	type CachedListing,
	type UpsertListingInput
} from '../db/catalog';
import { getCache, setCache } from '../db/kv-cache';
import { enrichListingsBatch } from './enrichment';
import {
	EPIC_USER_AGENT,
	FETCH_TIMEOUT_MS,
	type EpicCatalogBulkItem,
	type EpicLibraryRecord
} from './epic-account';
import {
	buildParsedRequirements,
	fetchJson,
	listingToGameCard,
	mapWithConcurrency,
	normalizeTagsAndCoop
} from './utils';

const EPIC_PRODUCT_MAPPING_URL =
	'https://store-content.ak.epicgames.com/api/content/productmapping';
const EPIC_STORE_PRODUCT_BASE = 'https://store-content.ak.epicgames.com/api/en-US/content/products';
const PRODUCT_MAPPING_CACHE_KEY = 'epic:product_mapping';
const PRODUCT_MAPPING_TTL_SECONDS = 24 * 60 * 60;
const PRODUCT_MAPPING_REFRESH_GUARD_MS = 6 * 60 * 60 * 1000;

type EpicStoreContentProduct = {
	productName?: string;
	pages?: Array<{
		type?: string;
		offer?: { id?: string };
		data?: {
			about?: { description?: string; shortDescription?: string; image?: { src?: string } };
			hero?: { backgroundImageUrl?: string; portraitBackgroundImageUrl?: string };
			meta?: { tags?: string[] };
			requirements?: {
				systems?: Array<{
					systemType?: string;
					details?: Array<{ title?: string; minimum?: string; recommended?: string }>;
				}>;
			};
		};
	}>;
};

function toTitleCaseTag(raw: string): string {
	return raw
		.replace(/[_-]+/g, ' ')
		.trim()
		.replace(/\s+/g, ' ')
		.replace(/\b\w/g, (ch) => ch.toUpperCase());
}

function dedupeImages(
	entries: Array<{ type?: string; url?: string }>
): { type: string; url: string }[] {
	const images: { type: string; url: string }[] = [];
	const seen = new Set<string>();
	for (const { type, url } of entries) {
		if (!url || seen.has(url)) continue;
		seen.add(url);
		images.push({ type: type || 'keyImage', url });
	}
	return images;
}

function pickMainPage(product: EpicStoreContentProduct | null, withReqs = false) {
	const pages = product?.pages;
	return (
		pages?.find((p) => p.type === 'productHome') ??
		(withReqs ? pages?.find((p) => Boolean(p.data?.requirements?.systems?.length)) : pages?.[0])
	);
}

async function getProductMapping(
	deps: ServerDeps,
	missingNamespaces: string[]
): Promise<{ mapping: Record<string, string>; ok: boolean }> {
	const cached = await getCache<{ mapping: Record<string, string>; fetchedAt: number }>(
		deps,
		PRODUCT_MAPPING_CACHE_KEY
	);

	const hasUnknownNs = cached && missingNamespaces.some((ns) => Boolean(ns) && !cached.mapping[ns]);
	const refreshAllowed =
		!cached || Date.now() - cached.fetchedAt > PRODUCT_MAPPING_REFRESH_GUARD_MS;

	if (cached && (!hasUnknownNs || !refreshAllowed)) {
		return { mapping: cached.mapping, ok: Object.keys(cached.mapping).length > 0 };
	}

	const mapping = await fetchJson<Record<string, string>>(deps, EPIC_PRODUCT_MAPPING_URL, {
		headers: { 'User-Agent': EPIC_USER_AGENT },
		timeoutMs: FETCH_TIMEOUT_MS
	});
	if (!mapping) {
		const fallback = cached?.mapping ?? {};
		return { mapping: fallback, ok: Object.keys(fallback).length > 0 };
	}

	const ok = Object.keys(mapping).length > 0;
	if (ok) {
		await setCache(
			deps,
			PRODUCT_MAPPING_CACHE_KEY,
			{ mapping, fetchedAt: Date.now() },
			PRODUCT_MAPPING_TTL_SECONDS
		);
	}
	return { mapping, ok };
}

function parseEpicRequirements(product: EpicStoreContentProduct | null): ParsedRequirements | null {
	const mainPage = pickMainPage(product, true);
	const systems = mainPage?.data?.requirements?.systems ?? [];
	const winSystem = systems.find((s) => /win|pc/i.test(s.systemType ?? '')) ?? systems[0];
	const entries: Array<[string, string]> = (winSystem?.details ?? []).map((d) => [
		d.title ?? '',
		d.minimum || d.recommended || ''
	]);
	return buildParsedRequirements(entries);
}

function mergeProductImages(
	product: EpicStoreContentProduct | null,
	existingImages: { type: string; url: string }[]
): { type: string; url: string }[] {
	const mainPage = pickMainPage(product);
	return dedupeImages([
		{ type: 'portrait', url: mainPage?.data?.hero?.portraitBackgroundImageUrl },
		{ type: 'header', url: mainPage?.data?.about?.image?.src },
		{ type: 'hero', url: mainPage?.data?.hero?.backgroundImageUrl },
		...existingImages
	]);
}

/**
 * Writes every owned catalogItemId into `game_listings` from the already-fetched
 * `bulkItems`. Items whose bulk chunk failed are marked `bulkResolved: false`
 * so a later sync retries them.
 */
export async function persistEpicBasicListings(
	deps: ServerDeps,
	records: EpicLibraryRecord[],
	prefetched: {
		cachedMap: Map<string, CachedListing>;
		bulkItems: Map<string, EpicCatalogBulkItem>;
		failedBulkIds: Set<string>;
	}
): Promise<{ storeGameIds: string[]; listingIds: string[]; gamesCount: number }> {
	if (records.length === 0) {
		return { storeGameIds: [], listingIds: [], gamesCount: 0 };
	}

	const { cachedMap, bulkItems, failedBulkIds } = prefetched;
	const allStoreIds = records.map((r) => r.catalogItemId);
	const recordsToUpsert = records.filter((r) => {
		const cached = cachedMap.get(r.catalogItemId);
		return (
			!cached ||
			(cached.providerMeta?.bulkResolved === false && !failedBulkIds.has(r.catalogItemId))
		);
	});

	let upsertedListingIds = new Map<string, string>();
	const resolvedKind = new Map<string, 'game' | 'dlc'>();

	if (recordsToUpsert.length > 0) {
		const inputs: UpsertListingInput[] = recordsToUpsert.map((rec) => {
			const cached = cachedMap.get(rec.catalogItemId);
			const catalogItem = bulkItems.get(rec.catalogItemId);
			const bulkFailed = failedBulkIds.has(rec.catalogItemId);
			const parentId = catalogItem?.mainGameItem?.id ?? null;
			const kind: 'game' | 'dlc' = parentId ? 'dlc' : 'game';
			resolvedKind.set(rec.catalogItemId, kind);

			const title =
				catalogItem?.title?.trim() || rec.metadata?.title?.trim() || cached?.title || rec.appName;
			const description =
				catalogItem?.description?.trim() ||
				rec.metadata?.description?.trim() ||
				cached?.description ||
				null;
			const images = dedupeImages([
				...(catalogItem?.keyImages ?? []),
				...(rec.metadata?.keyImages ?? [])
			]);
			const rawTags = (rec.metadata?.tags ?? []).map((t) =>
				toTitleCaseTag(typeof t === 'string' ? t : (t.name ?? ''))
			);
			const { tags, coopModes } = normalizeTagsAndCoop(rawTags, rawTags);

			return {
				storeGameId: rec.catalogItemId,
				title,
				description,
				images,
				requirements: null,
				tags,
				coopModes,
				rating: null,
				price: null,
				providerMeta: {
					epicNamespace: rec.namespace,
					appName: rec.appName,
					kind,
					parentStoreGameId: parentId,
					bulkResolved: !bulkFailed,
					publicEnriched: cached?.providerMeta?.publicEnriched ?? false
				},
				kind,
				parentStoreGameId: parentId
			};
		});

		upsertedListingIds = await upsertListings(deps, 'epic', inputs, cachedMap);
	}

	const listingIds: string[] = [];
	let gamesCount = 0;

	for (const rec of records) {
		const cached = cachedMap.get(rec.catalogItemId);
		const lid = upsertedListingIds.get(rec.catalogItemId) ?? cached?.listingId;
		if (lid) listingIds.push(lid);

		const nextKind = resolvedKind.get(rec.catalogItemId);
		const isDlc = nextKind ? nextKind === 'dlc' : cached ? isEpicDlc(cached) : false;
		if (!isDlc) gamesCount += 1;
	}

	return { storeGameIds: allStoreIds, listingIds, gamesCount };
}

export function isEpicDlc(listing: {
	kind?: string | null;
	parentListingId: string | null;
	providerMeta?: Record<string, unknown>;
}): boolean {
	return (
		listing.kind === 'dlc' ||
		listing.providerMeta?.kind === 'dlc' ||
		Boolean(listing.parentListingId)
	);
}

export function readEpicNamespace(providerMeta: Record<string, unknown> | undefined): string {
	if (typeof providerMeta?.epicNamespace === 'string') return providerMeta.epicNamespace;
	if (typeof providerMeta?.namespace === 'string') return providerMeta.namespace;
	return '';
}

function needsPublicEnrichment(cached: CachedListing): boolean {
	return !isEpicDlc(cached) && cached.providerMeta?.publicEnriched === false;
}

export function countPendingEpicPublicEnrichment(
	storeGameIds: string[],
	cachedMap: Map<string, CachedListing>
): number {
	let count = 0;
	for (const id of storeGameIds) {
		const cached = cachedMap.get(id);
		if (cached && needsPublicEnrichment(cached)) count += 1;
	}
	return count;
}

/**
 * Loads Epic GameCards from the synced storeGameIds, enriching up to `maxEnrich` unenriched base
 * games using public Epic `store-content` and optional IGDB/ITAD enrichment.
 */
export async function loadEpicGamesFromSnapshot(
	deps: ServerDeps,
	storeGameIds: string[],
	options?: { maxEnrich?: number; cachedMap?: Map<string, CachedListing> }
): Promise<GameCard[]> {
	if (storeGameIds.length === 0) return [];

	const maxEnrich = options?.maxEnrich ?? 35;
	const cachedMap = options?.cachedMap ?? (await getCachedListings(deps, 'epic', storeGameIds));

	const pendingListings = storeGameIds
		.map((id) => cachedMap.get(id))
		.filter((entry): entry is CachedListing => Boolean(entry && needsPublicEnrichment(entry)))
		.slice(0, Math.max(0, maxEnrich));

	const enrichedOverrides = new Map<string, UpsertListingInput>();

	if (pendingListings.length > 0) {
		const uniqueNamespaces = [
			...new Set(
				pendingListings.map((entry) => readEpicNamespace(entry.providerMeta)).filter(Boolean)
			)
		];

		const { mapping: productMapping, ok: mappingOk } = await getProductMapping(
			deps,
			uniqueNamespaces
		);
		const slugEntries = [
			...new Set(uniqueNamespaces.map((ns) => productMapping[ns]).filter(Boolean))
		];
		const productResults = await mapWithConcurrency(slugEntries, 6, async (slug) => ({
			slug,
			product: await fetchJson<EpicStoreContentProduct>(
				deps,
				`${EPIC_STORE_PRODUCT_BASE}/${encodeURIComponent(slug)}`,
				{ headers: { 'User-Agent': EPIC_USER_AGENT }, timeoutMs: FETCH_TIMEOUT_MS }
			)
		}));
		const productBySlug = new Map(productResults.map((r) => [r.slug, r.product]));

		const inputs: UpsertListingInput[] = pendingListings.map((cached) => {
			const ns = readEpicNamespace(cached.providerMeta);
			const slug = ns ? productMapping[ns] : undefined;
			const product = slug ? (productBySlug.get(slug) ?? null) : null;
			const mainPage = pickMainPage(product);
			const prevAttempts =
				typeof cached.providerMeta?.publicEnrichAttempts === 'number'
					? cached.providerMeta.publicEnrichAttempts
					: 0;
			const nextAttempts = prevAttempts + 1;
			// Mark enriched only when store-content succeeded, when a healthy mapping confirms no
			// store slug exists, or after 2 attempts so transiently unreachable endpoints retry once.
			const markEnriched = product !== null || (mappingOk && !slug) || nextAttempts >= 2;

			const appName =
				typeof cached.providerMeta?.appName === 'string' ? cached.providerMeta.appName : '';
			const isCodenameTitle = Boolean(appName && cached.title === appName);
			const title =
				(isCodenameTitle ? product?.productName?.trim() : null) ||
				cached.title ||
				product?.productName?.trim() ||
				cached.storeGameId;
			const description =
				mainPage?.data?.about?.shortDescription?.trim() ||
				mainPage?.data?.about?.description?.trim() ||
				cached.description;
			const images = mergeProductImages(product, cached.images);
			const requirements = parseEpicRequirements(product) ?? cached.requirements;
			const storeTags = (mainPage?.data?.meta?.tags ?? []).map(toTitleCaseTag);
			const { tags, coopModes } = normalizeTagsAndCoop(
				[...cached.tags, ...storeTags],
				[...cached.tags, ...storeTags],
				cached.coopModes
			);

			const input: UpsertListingInput = {
				storeGameId: cached.storeGameId,
				title,
				description,
				images,
				requirements,
				tags,
				coopModes,
				rating: cached.rating,
				price: cached.price,
				providerMeta: {
					...cached.providerMeta,
					offerId: mainPage?.offer?.id ?? cached.providerMeta?.offerId ?? null,
					slug: slug ?? cached.providerMeta?.slug ?? null,
					publicEnrichAttempts: nextAttempts,
					publicEnriched: markEnriched
				},
				kind: 'game',
				parentStoreGameId: null
			};

			enrichedOverrides.set(cached.storeGameId, input);
			return input;
		});

		await enrichListingsBatch(deps, inputs, { provider: 'epic', includePrice: true });
		await upsertListings(deps, 'epic', inputs, cachedMap);
	}

	const dlcsByParent = new Map<string, GameDlc[]>();
	for (const id of storeGameIds) {
		const cached = cachedMap.get(id);
		if (!cached || !isEpicDlc(cached)) continue;
		const parentStoreId =
			typeof cached.providerMeta?.parentStoreGameId === 'string'
				? cached.providerMeta.parentStoreGameId
				: null;
		if (!parentStoreId) continue;

		const list = dlcsByParent.get(parentStoreId) ?? [];
		list.push({ storeGameId: cached.storeGameId, title: cached.title });
		dlcsByParent.set(parentStoreId, list);
	}

	const games: GameCard[] = [];
	for (const id of storeGameIds) {
		const cached = cachedMap.get(id);
		if (!cached || isEpicDlc(cached)) continue;

		const dlcs = dlcsByParent.get(id) ?? [];
		const listing = enrichedOverrides.get(id) ?? cached;
		const slug = listing.providerMeta?.slug;
		games.push({
			...listingToGameCard(listing, { platform: 'epic', appId: hashIdFromString(id), dlcs }),
			storeSlug: typeof slug === 'string' && slug ? slug : undefined
		});
	}

	return games;
}
