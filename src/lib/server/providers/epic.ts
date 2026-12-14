import type { ServerDeps } from '../deps';
import { hashIdFromString, isCoopOrMultiplayerLabel } from '$lib/domain/matching';
import type { GameCard, GameDlc } from '$lib/types';
import {
	getCachedListings,
	upsertListings,
	type CachedListing,
	type UpsertListingInput
} from '../db/catalog';
import { enrichGameMetadata, hasEnrichmentConfig, mergeEnrichedMetadata } from './enrichment';
import { listingToGameCard, mapWithConcurrency, type GameCardListingSource } from './utils';
import type { EpicLibraryRecord, EpicCatalogBulkItem } from './epic-account';
import {
	getProductMapping,
	fetchStoreContentProduct,
	parseEpicRequirements,
	mergeProductImages
} from './epic-store-content';

function toTitleCaseTag(raw: string): string {
	return raw
		.replace(/[_-]+/g, ' ')
		.trim()
		.replace(/\s+/g, ' ')
		.replace(/\b\w/g, (ch) => ch.toUpperCase());
}

function extractBasicImages(
	catalogItem: EpicCatalogBulkItem | undefined,
	record: EpicLibraryRecord
): { type: string; url: string }[] {
	const images: { type: string; url: string }[] = [];
	const seen = new Set<string>();
	const add = (type: string, url: string | undefined) => {
		if (!url || seen.has(url)) return;
		seen.add(url);
		images.push({ type, url });
	};

	for (const img of catalogItem?.keyImages ?? []) {
		add(img.type || 'keyImage', img.url);
	}
	for (const img of record.metadata?.keyImages ?? []) {
		add(img.type || 'keyImage', img.url);
	}
	return images;
}

/**
 * Post-revocation persistence step: writes ALL owned catalogItemIds into
 * `game_listings` (using already-fetched `bulkItems` so no live user token is
 * needed during DB writes). Items whose bulk chunk failed are marked
 * `bulkResolved: false` so a subsequent re-sync retries them.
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
			const images = extractBasicImages(catalogItem, rec);
			const rawTags = (rec.metadata?.tags ?? []).map((t) =>
				typeof t === 'string' ? t : (t.name ?? '')
			);
			const tags = [...new Set(rawTags.map(toTitleCaseTag).filter(Boolean))];
			const coopModes = tags.filter(isCoopOrMultiplayerLabel);

			return {
				storeGameId: rec.catalogItemId,
				title,
				description,
				images,
				requirements: null,
				tags,
				coopModes,
				rating: null,
				maxPlayers: null,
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

// ---------------------------------------------------------------------------
// Phase 2 (Zero-Token Public Enrichment): Store-Content + IGDB/ITAD
// ---------------------------------------------------------------------------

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

function readEpicNamespace(providerMeta: Record<string, unknown> | undefined): string {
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

function toEpicGameCard(source: GameCardListingSource, dlcs: GameDlc[]): GameCard {
	return listingToGameCard(source, {
		platform: 'epic',
		appId: hashIdFromString(source.storeGameId),
		dlcs
	});
}

/**
 * Phase 2 (zero user token): loads Epic GameCards from the synced storeGameIds,
 * enriching up to `maxEnrich` unenriched base games using public Epic
 * `store-content` + optional IGDB/ITAD adapters.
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
			product: await fetchStoreContentProduct(deps, slug)
		}));
		const productBySlug = new Map(productResults.map((r) => [r.slug, r.product]));

		const inputs: UpsertListingInput[] = pendingListings.map((cached) => {
			const ns = readEpicNamespace(cached.providerMeta);
			const slug = ns ? productMapping[ns] : undefined;
			const product = slug ? (productBySlug.get(slug) ?? null) : null;
			const mainPage = product?.pages?.find((p) => p.type === 'productHome') ?? product?.pages?.[0];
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
			const storeTags = (mainPage?.data?.meta?.tags ?? []).map(toTitleCaseTag).filter(Boolean);
			const tags = [...new Set([...cached.tags, ...storeTags])];
			const coopModes = [
				...new Set([...cached.coopModes, ...tags.filter(isCoopOrMultiplayerLabel)])
			];

			const input: UpsertListingInput = {
				storeGameId: cached.storeGameId,
				title,
				description,
				images,
				requirements,
				tags,
				coopModes,
				rating: cached.rating,
				maxPlayers: cached.maxPlayers,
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

		if (hasEnrichmentConfig()) {
			const adapterBatch = inputs.slice(0, 15);
			await mapWithConcurrency(adapterBatch, 4, async (input) => {
				const enriched = await enrichGameMetadata(deps, input.title, 'epic');
				if (!enriched) return;
				mergeEnrichedMetadata(input, enriched);
			});
		}

		await upsertListings(deps, 'epic', inputs, cachedMap);
	}

	// Group owned DLCs under their parent base game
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

		const updated = enrichedOverrides.get(id);
		const dlcs = dlcsByParent.get(id) ?? [];

		games.push(toEpicGameCard(updated ?? cached, dlcs));
	}

	return games;
}
