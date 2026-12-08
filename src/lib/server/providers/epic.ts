import { and, eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { hashIdFromString } from '$lib/domain/matching';
import type { GameCard, GameDlc, ParsedRequirements } from '$lib/types';
import { decryptToken, encryptToken } from '../crypto';
import {
	deleteUserGamesByProvider,
	getCachedListings,
	primaryImageUrl,
	upsertListings,
	type CachedListing,
	type UpsertListingInput
} from '../db/catalog';
import { ensureDbSchema, getDb } from '../db/client';
import { getCache, setCache } from '../db/kv-cache';
import { externalAccounts } from '../db/schema';
import { enrichGameMetadata, hasEnrichmentConfig } from './enrichment';

const EPIC_TOKEN_URL =
	'https://account-public-service-prod03.ol.epicgames.com/account/api/oauth/token';
const EPIC_ACCOUNT_URL =
	'https://account-public-service-prod03.ol.epicgames.com/account/api/public/account';
const EPIC_FRIENDS_BASE =
	'https://friends-public-service-prod.ol.epicgames.com/friends/api/public/friends';
const EPIC_LIBRARY_URL =
	'https://library-service.live.use1a.on.epicgames.com/library/api/public/items';
const EPIC_CATALOG_BULK_URL =
	'https://catalog-public-service-prod06.ol.epicgames.com/catalog/api/shared/bulk/items';
const EPIC_PRODUCT_MAPPING_URL =
	'https://store-content.ak.epicgames.com/api/content/productmapping';
const EPIC_STORE_PRODUCT_BASE = 'https://store-content.ak.epicgames.com/api/en-US/content/products';

const DEFAULT_EPIC_CLIENT_ID = '34a02cf8f4414e29b15921876da36f9a';
const DEFAULT_EPIC_CLIENT_SECRET = 'daafbccc737745039dffe53d94fc76cf';
const PRODUCT_MAPPING_CACHE_KEY = 'epic:product_mapping';
const PRODUCT_MAPPING_TTL_SECONDS = 24 * 60 * 60;
const PRODUCT_MAPPING_REFRESH_GUARD_MS = 6 * 60 * 60 * 1000;
const TOKEN_REFRESH_BUFFER_MS = 5 * 60 * 1000;
const FETCH_TIMEOUT_MS = 10_000;

export class DuplicateAccountLinkError extends Error {
	constructor(message = 'This Epic Games account is already linked to another user.') {
		super(message);
		this.name = 'DuplicateAccountLinkError';
	}
}

export class EpicUnauthorizedError extends Error {
	constructor(message = 'Epic API returned 401 Unauthorized') {
		super(message);
		this.name = 'EpicUnauthorizedError';
	}
}

const inFlightAccountRefresh = new Map<
	string,
	{ promise: Promise<ResolvedEpicAccount | null>; forceRefresh: boolean }
>();

export type EpicTokenResponse = {
	access_token: string;
	refresh_token: string;
	expires_in: number;
	expires_at?: string;
	account_id: string;
	displayName?: string;
};

export type ResolvedEpicAccount = {
	id: string;
	userId: string;
	accountId: string;
	displayName: string | null;
	accessToken: string;
	refreshToken: string;
	tokenExpiresAt: number;
};

export type EpicFriend = {
	accountId: string;
	displayName: string;
};

export type EpicLibraryRecord = {
	namespace: string;
	catalogItemId: string;
	appName: string;
	productId?: string;
	sandboxName?: string;
	metadata?: {
		title?: string;
		description?: string;
		keyImages?: Array<{ type: string; url: string }>;
		tags?: Array<{ id?: string; name?: string } | string>;
	};
};

type EpicCatalogBulkItem = {
	id?: string;
	namespace?: string;
	title?: string;
	description?: string;
	keyImages?: Array<{ type: string; url: string }>;
	mainGameItem?: { id?: string; namespace?: string; title?: string };
};

type EpicStoreContentProduct = {
	productName?: string;
	pages?: Array<{
		type?: string;
		offer?: {
			id?: string;
			hasOffer?: boolean;
		};
		data?: {
			about?: {
				description?: string;
				shortDescription?: string;
				image?: { src?: string };
			};
			hero?: {
				backgroundImageUrl?: string;
				portraitBackgroundImageUrl?: string;
			};
			meta?: {
				tags?: string[];
			};
			requirements?: {
				systems?: Array<{
					systemType?: string;
					details?: Array<{
						title?: string;
						minimum?: string;
						recommended?: string;
					}>;
				}>;
			};
		};
	}>;
};

function getEpicBasicAuth(): string {
	const clientId = process.env.EPIC_CLIENT_ID?.trim() || DEFAULT_EPIC_CLIENT_ID;
	const clientSecret = process.env.EPIC_CLIENT_SECRET?.trim() || DEFAULT_EPIC_CLIENT_SECRET;
	return `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`;
}

function toTitleCaseTag(raw: string): string {
	return raw
		.replace(/[_-]+/g, ' ')
		.trim()
		.replace(/\s+/g, ' ')
		.replace(/\b\w/g, (ch) => ch.toUpperCase());
}

function parseCapacityGb(value: string): number | undefined {
	const match = value.match(/(\d+(?:\.\d+)?)\s*(TB|GB|MB)/i);
	if (!match) return undefined;
	const amount = Number(match[1]);
	if (!Number.isFinite(amount)) return undefined;
	const unit = match[2].toUpperCase();
	if (unit === 'TB') return Math.round(amount * 1024);
	if (unit === 'MB') return Math.max(1, Math.round((amount / 1024) * 10) / 10);
	return Math.round(amount * 10) / 10;
}

function isUniqueConstraintError(err: unknown): boolean {
	if (!err || typeof err !== 'object') return false;
	const msg = [
		(err as { message?: string }).message,
		(err as { cause?: { message?: string } }).cause?.message
	]
		.filter(Boolean)
		.join(' ');
	return /unique constraint|ext_accounts_provider_id_uidx/i.test(msg);
}

async function mapWithConcurrency<T, R>(
	items: T[],
	concurrency: number,
	fn: (item: T) => Promise<R>
): Promise<R[]> {
	const results = Array.from<R>({ length: items.length });
	let nextIndex = 0;

	async function worker(): Promise<void> {
		while (nextIndex < items.length) {
			const idx = nextIndex++;
			results[idx] = await fn(items[idx]);
		}
	}

	const workers = Array.from({ length: Math.min(concurrency, items.length) }, () => worker());
	await Promise.all(workers);
	return results;
}

// ---------------------------------------------------------------------------
// OAuth Token Exchange, Refresh & Account Persistence
// ---------------------------------------------------------------------------

export async function exchangeEpicAuthCode(code: string): Promise<EpicTokenResponse> {
	const body = new URLSearchParams({
		grant_type: 'authorization_code',
		code: code.trim(),
		token_type: 'eg1'
	});

	const res = await fetch(EPIC_TOKEN_URL, {
		method: 'POST',
		headers: {
			Authorization: getEpicBasicAuth(),
			'Content-Type': 'application/x-www-form-urlencoded'
		},
		body: body.toString(),
		signal: AbortSignal.timeout(FETCH_TIMEOUT_MS)
	});

	if (!res.ok) {
		const text = await res.text().catch(() => '');
		console.error(`[epic] auth code exchange failed (${res.status}):`, text.slice(0, 500));
		throw new Error(`Epic auth code exchange failed (${res.status})`);
	}

	return (await res.json()) as EpicTokenResponse;
}

export async function refreshEpicAccessToken(refreshToken: string): Promise<EpicTokenResponse> {
	const body = new URLSearchParams({
		grant_type: 'refresh_token',
		refresh_token: refreshToken,
		token_type: 'eg1'
	});

	const res = await fetch(EPIC_TOKEN_URL, {
		method: 'POST',
		headers: {
			Authorization: getEpicBasicAuth(),
			'Content-Type': 'application/x-www-form-urlencoded'
		},
		body: body.toString(),
		signal: AbortSignal.timeout(FETCH_TIMEOUT_MS)
	});

	if (!res.ok) {
		const text = await res.text().catch(() => '');
		console.error(`[epic] token refresh failed (${res.status}):`, text.slice(0, 500));
		if (res.status === 400 || res.status === 401) {
			throw new EpicUnauthorizedError('Epic refresh token is invalid or expired');
		}
		throw new Error(`Epic token refresh failed (${res.status})`);
	}

	return (await res.json()) as EpicTokenResponse;
}

export async function saveEpicAccount(
	userId: string,
	tokens: EpicTokenResponse
): Promise<ResolvedEpicAccount> {
	await ensureDbSchema();
	const db = getDb();
	const now = Date.now();
	const expiresAt = tokens.expires_at
		? Date.parse(tokens.expires_at) || now + (tokens.expires_in || 7200) * 1000
		: now + (tokens.expires_in || 7200) * 1000;

	const existingByProvider = await db
		.select()
		.from(externalAccounts)
		.where(
			and(
				eq(externalAccounts.provider, 'epic'),
				eq(externalAccounts.providerAccountId, tokens.account_id)
			)
		)
		.get();

	if (existingByProvider && existingByProvider.userId !== userId) {
		throw new DuplicateAccountLinkError();
	}

	const encryptedAccessToken = encryptToken(tokens.access_token);
	const encryptedRefreshToken = encryptToken(tokens.refresh_token);
	const id = existingByProvider?.id ?? randomUUID();

	try {
		await db
			.insert(externalAccounts)
			.values({
				id,
				userId,
				provider: 'epic',
				providerAccountId: tokens.account_id,
				displayName: tokens.displayName ?? null,
				encryptedAccessToken,
				encryptedRefreshToken,
				tokenExpiresAt: expiresAt,
				lastSyncedAt: now,
				createdAt: now
			})
			.onConflictDoUpdate({
				target: [externalAccounts.userId, externalAccounts.provider],
				set: {
					providerAccountId: tokens.account_id,
					displayName: tokens.displayName ?? null,
					encryptedAccessToken,
					encryptedRefreshToken,
					tokenExpiresAt: expiresAt,
					lastSyncedAt: now
				}
			});
	} catch (err) {
		if (isUniqueConstraintError(err)) {
			throw new DuplicateAccountLinkError();
		}
		throw err;
	}

	return {
		id,
		userId,
		accountId: tokens.account_id,
		displayName: tokens.displayName ?? null,
		accessToken: tokens.access_token,
		refreshToken: tokens.refresh_token,
		tokenExpiresAt: expiresAt
	};
}

export async function resolveValidEpicAccount(
	userId: string,
	forceRefresh = false
): Promise<ResolvedEpicAccount | null> {
	const existingFlight = inFlightAccountRefresh.get(userId);
	if (existingFlight && (!forceRefresh || existingFlight.forceRefresh)) {
		return existingFlight.promise;
	}

	const run = (async (): Promise<ResolvedEpicAccount | null> => {
		await ensureDbSchema();
		const db = getDb();

		const row = await db
			.select()
			.from(externalAccounts)
			.where(and(eq(externalAccounts.userId, userId), eq(externalAccounts.provider, 'epic')))
			.get();

		if (!row?.encryptedAccessToken || !row.encryptedRefreshToken) {
			return null;
		}

		let accessToken = decryptToken(row.encryptedAccessToken);
		let refreshToken = decryptToken(row.encryptedRefreshToken);
		let tokenExpiresAt = row.tokenExpiresAt ?? 0;
		let displayName = row.displayName;

		if (forceRefresh || tokenExpiresAt <= Date.now() + TOKEN_REFRESH_BUFFER_MS) {
			let refreshed: EpicTokenResponse;
			try {
				refreshed = await refreshEpicAccessToken(refreshToken);
			} catch (err) {
				if (err instanceof EpicUnauthorizedError) {
					await db
						.delete(externalAccounts)
						.where(and(eq(externalAccounts.userId, userId), eq(externalAccounts.provider, 'epic')))
						.catch((delErr) => console.error('[epic] failed to delete stale account row:', delErr));
				}
				throw err;
			}

			const now = Date.now();
			accessToken = refreshed.access_token;
			refreshToken = refreshed.refresh_token || refreshToken;
			tokenExpiresAt = refreshed.expires_at
				? Date.parse(refreshed.expires_at) || now + (refreshed.expires_in || 7200) * 1000
				: now + (refreshed.expires_in || 7200) * 1000;
			displayName = refreshed.displayName ?? displayName;

			await db
				.update(externalAccounts)
				.set({
					displayName,
					encryptedAccessToken: encryptToken(accessToken),
					encryptedRefreshToken: encryptToken(refreshToken),
					tokenExpiresAt,
					lastSyncedAt: now
				})
				.where(eq(externalAccounts.id, row.id));
		}

		return {
			id: row.id,
			userId: row.userId,
			accountId: row.providerAccountId,
			displayName,
			accessToken,
			refreshToken,
			tokenExpiresAt
		};
	})();

	inFlightAccountRefresh.set(userId, { promise: run, forceRefresh });
	try {
		return await run;
	} finally {
		if (inFlightAccountRefresh.get(userId)?.promise === run) {
			inFlightAccountRefresh.delete(userId);
		}
	}
}

export async function deleteEpicAccount(userId: string): Promise<void> {
	await ensureDbSchema();
	const db = getDb();
	await db
		.delete(externalAccounts)
		.where(and(eq(externalAccounts.userId, userId), eq(externalAccounts.provider, 'epic')));
	await deleteUserGamesByProvider(userId, 'epic');
}

// ---------------------------------------------------------------------------
// Friends & Library Fetching
// ---------------------------------------------------------------------------

export async function fetchEpicFriends(
	accessToken: string,
	accountId: string
): Promise<EpicFriend[]> {
	const url = `${EPIC_FRIENDS_BASE}/${encodeURIComponent(accountId)}`;
	const res = await fetch(url, {
		headers: { Authorization: `Bearer ${accessToken}` },
		signal: AbortSignal.timeout(FETCH_TIMEOUT_MS)
	});
	if (res.status === 401) {
		throw new EpicUnauthorizedError();
	}
	if (!res.ok) {
		throw new Error(`Epic friends request failed (${res.status})`);
	}

	const payload = (await res.json()) as
		| Array<{ accountId?: string }>
		| { friends?: Array<{ accountId?: string }> };
	const rawFriends = Array.isArray(payload) ? payload : (payload.friends ?? []);
	const ids = rawFriends.map((f) => f.accountId).filter((id): id is string => Boolean(id));
	if (ids.length === 0) return [];

	const displayNames = new Map<string, string>();
	const chunks: string[][] = [];
	for (let i = 0; i < ids.length; i += 100) {
		chunks.push(ids.slice(i, i + 100));
	}

	const accountChunks = await mapWithConcurrency(chunks, 3, async (chunk) => {
		const params = new URLSearchParams();
		for (const id of chunk) params.append('accountId', id);

		const accRes = await fetch(`${EPIC_ACCOUNT_URL}?${params.toString()}`, {
			headers: { Authorization: `Bearer ${accessToken}` },
			signal: AbortSignal.timeout(FETCH_TIMEOUT_MS)
		});
		if (!accRes.ok) return [] as Array<{ id?: string; displayName?: string }>;
		return (await accRes.json()) as Array<{ id?: string; displayName?: string }>;
	});

	for (const acc of accountChunks.flat()) {
		if (acc.id && acc.displayName) {
			displayNames.set(acc.id, acc.displayName);
		}
	}

	return ids
		.map((id) => ({ accountId: id, displayName: displayNames.get(id) ?? id }))
		.toSorted((a, b) => a.displayName.localeCompare(b.displayName));
}

export async function fetchEpicLibraryRecords(accessToken: string): Promise<EpicLibraryRecord[]> {
	const records: EpicLibraryRecord[] = [];
	const seenIds = new Set<string>();
	let cursor: string | undefined;

	for (let page = 0; page < 25; page += 1) {
		const url = new URL(EPIC_LIBRARY_URL);
		url.searchParams.set('includeMetadata', 'true');
		url.searchParams.set('platform', 'Windows');
		if (cursor) url.searchParams.set('cursor', cursor);

		const res = await fetch(url, {
			headers: { Authorization: `Bearer ${accessToken}` },
			signal: AbortSignal.timeout(FETCH_TIMEOUT_MS)
		});
		if (res.status === 401) {
			throw new EpicUnauthorizedError();
		}
		if (!res.ok) {
			throw new Error(`Epic library fetch failed (${res.status})`);
		}

		const data = (await res.json()) as {
			records?: EpicLibraryRecord[];
			responseMetadata?: { nextCursor?: string };
		};

		for (const rec of data.records ?? []) {
			if (!rec.catalogItemId || rec.namespace === 'ue') continue;
			if (seenIds.has(rec.catalogItemId)) continue;
			seenIds.add(rec.catalogItemId);
			records.push(rec);
		}

		const next = data.responseMetadata?.nextCursor;
		if (!next || next === cursor) break;
		cursor = next;
	}

	return records;
}

// ---------------------------------------------------------------------------
// Catalog Bulk Metadata, Product Mapping & Store-Content Enrichment
// ---------------------------------------------------------------------------

async function getProductMapping(missingNamespaces: string[]): Promise<Record<string, string>> {
	const cached = await getCache<{ mapping: Record<string, string>; fetchedAt: number }>(
		PRODUCT_MAPPING_CACHE_KEY
	);

	const hasUnknownNs = cached && missingNamespaces.some((ns) => Boolean(ns) && !cached.mapping[ns]);
	const refreshAllowed =
		!cached || Date.now() - cached.fetchedAt > PRODUCT_MAPPING_REFRESH_GUARD_MS;

	if (cached && (!hasUnknownNs || !refreshAllowed)) {
		return cached.mapping;
	}

	try {
		const res = await fetch(EPIC_PRODUCT_MAPPING_URL, {
			signal: AbortSignal.timeout(FETCH_TIMEOUT_MS)
		});
		if (!res.ok) return cached?.mapping ?? {};

		const mapping = (await res.json()) as Record<string, string>;
		await setCache(
			PRODUCT_MAPPING_CACHE_KEY,
			{ mapping, fetchedAt: Date.now() },
			PRODUCT_MAPPING_TTL_SECONDS
		);
		return mapping;
	} catch {
		return cached?.mapping ?? {};
	}
}

async function fetchCatalogBulkItems(
	accessToken: string,
	catalogItemIds: string[]
): Promise<Map<string, EpicCatalogBulkItem>> {
	const result = new Map<string, EpicCatalogBulkItem>();
	const chunks: string[][] = [];
	for (let i = 0; i < catalogItemIds.length; i += 50) {
		chunks.push(catalogItemIds.slice(i, i + 50));
	}

	const chunkEntries = await mapWithConcurrency(chunks, 3, async (chunk) => {
		const params = new URLSearchParams({
			includeDLCDetails: 'true',
			includeMainGameDetails: 'true'
		});
		for (const id of chunk) params.append('id', id);

		try {
			const res = await fetch(`${EPIC_CATALOG_BULK_URL}?${params.toString()}`, {
				headers: { Authorization: `Bearer ${accessToken}` },
				signal: AbortSignal.timeout(FETCH_TIMEOUT_MS)
			});
			if (!res.ok) return [] as Array<[string, EpicCatalogBulkItem]>;

			const data = (await res.json()) as
				| Record<string, EpicCatalogBulkItem>
				| EpicCatalogBulkItem[];
			const entries: Array<[string, EpicCatalogBulkItem]> = [];
			if (Array.isArray(data)) {
				for (const item of data) {
					if (item?.id) entries.push([item.id, item]);
				}
			} else if (data && typeof data === 'object') {
				for (const [key, item] of Object.entries(data)) {
					if (item) entries.push([item.id ?? key, item]);
				}
			}
			return entries;
		} catch {
			// Non-fatal: continue with remaining chunks
			return [] as Array<[string, EpicCatalogBulkItem]>;
		}
	});

	for (const [id, item] of chunkEntries.flat()) {
		result.set(id, item);
	}
	return result;
}

async function fetchStoreContentProduct(slug: string): Promise<EpicStoreContentProduct | null> {
	try {
		const res = await fetch(`${EPIC_STORE_PRODUCT_BASE}/${encodeURIComponent(slug)}`, {
			signal: AbortSignal.timeout(FETCH_TIMEOUT_MS)
		});
		if (!res.ok) return null;
		return (await res.json()) as EpicStoreContentProduct;
	} catch {
		return null;
	}
}

function parseEpicRequirements(product: EpicStoreContentProduct | null): ParsedRequirements | null {
	const mainPage =
		product?.pages?.find((p) => p.type === 'productHome') ??
		product?.pages?.find((p) => Boolean(p.data?.requirements?.systems?.length));
	const systems = mainPage?.data?.requirements?.systems ?? [];
	const winSystem = systems.find((s) => /win|pc/i.test(s.systemType ?? '')) ?? systems[0];
	const details = winSystem?.details ?? [];
	if (details.length === 0) return null;

	const req: ParsedRequirements = {};
	const rawLines: string[] = [];

	for (const d of details) {
		const title = (d.title ?? '').trim();
		const value = (d.minimum || d.recommended || '').trim();
		if (!title || !value) continue;

		rawLines.push(`${title}: ${value}`);
		const key = title.toLowerCase();
		if (key.includes('os') || key.includes('operating')) {
			req.os = value;
		} else if (key.includes('cpu') || key.includes('processor')) {
			req.processor = value;
		} else if (key.includes('memory') || key.includes('ram')) {
			const gb = parseCapacityGb(value);
			if (gb !== undefined) req.memoryGb = gb;
		} else if (key.includes('gpu') || key.includes('graphics') || key.includes('video')) {
			req.graphics = value;
			const vram = parseCapacityGb(value);
			if (vram !== undefined) req.vramGb = vram;
		} else if (key.includes('storage') || key.includes('disk') || key.includes('drive')) {
			const gb = parseCapacityGb(value);
			if (gb !== undefined) req.storageGb = gb;
		}
	}

	if (rawLines.length > 0) req.rawText = rawLines.join('\n');
	return Object.keys(req).length > 0 ? req : null;
}

function extractProductImages(
	product: EpicStoreContentProduct | null,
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

	const mainPage = product?.pages?.find((p) => p.type === 'productHome') ?? product?.pages?.[0];
	add('portrait', mainPage?.data?.hero?.portraitBackgroundImageUrl);
	add('header', mainPage?.data?.about?.image?.src);
	add('hero', mainPage?.data?.hero?.backgroundImageUrl);

	for (const img of catalogItem?.keyImages ?? []) {
		add(img.type || 'keyImage', img.url);
	}
	for (const img of record.metadata?.keyImages ?? []) {
		add(img.type || 'keyImage', img.url);
	}

	return images;
}

function cachedEpicToGameCard(cached: CachedListing, dlcs: GameDlc[]): GameCard {
	return {
		appId: hashIdFromString(cached.storeGameId),
		storeGameId: cached.storeGameId,
		name: cached.title,
		imageUrl: primaryImageUrl(cached.images) ?? '',
		platform: 'epic',
		tags: cached.tags,
		coopModes: cached.coopModes,
		rating: cached.rating,
		players: cached.maxPlayers,
		description: cached.description,
		price: cached.price,
		requirements: cached.requirements,
		...(dlcs.length > 0 ? { dlcs } : {})
	};
}

export async function buildEpicGameDetails(
	accessToken: string,
	records: EpicLibraryRecord[],
	options?: { maxNew?: number }
): Promise<{ games: GameCard[]; listingIds: string[] }> {
	if (records.length === 0) return { games: [], listingIds: [] };

	const maxNew = options?.maxNew ?? 35;
	const allStoreIds = records.map((r) => r.catalogItemId);
	const cachedMap = await getCachedListings('epic', allStoreIds);
	const uncachedRecords = records
		.filter((r) => !cachedMap.has(r.catalogItemId))
		.slice(0, Math.max(0, maxNew));

	const newlyUpserted = new Map<string, UpsertListingInput>();
	let upsertedListingIds = new Map<string, string>();

	if (uncachedRecords.length > 0) {
		const bulkItems = await fetchCatalogBulkItems(
			accessToken,
			uncachedRecords.map((r) => r.catalogItemId)
		);

		const uniqueNamespaces = [...new Set(uncachedRecords.map((r) => r.namespace).filter(Boolean))];
		const productMapping = await getProductMapping(uniqueNamespaces);

		const slugEntries = [
			...new Set(uniqueNamespaces.map((ns) => productMapping[ns]).filter(Boolean))
		];
		const productResults = await mapWithConcurrency(slugEntries, 6, async (slug) => ({
			slug,
			product: await fetchStoreContentProduct(slug)
		}));
		const productBySlug = new Map(productResults.map((r) => [r.slug, r.product]));

		const inputs: UpsertListingInput[] = uncachedRecords.map((rec) => {
			const catalogItem = bulkItems.get(rec.catalogItemId);
			const slug = productMapping[rec.namespace];
			const product = slug ? (productBySlug.get(slug) ?? null) : null;
			const mainPage = product?.pages?.find((p) => p.type === 'productHome') ?? product?.pages?.[0];

			const parentId = catalogItem?.mainGameItem?.id ?? null;
			const kind: 'game' | 'dlc' = parentId ? 'dlc' : 'game';

			const title =
				catalogItem?.title?.trim() ||
				product?.productName?.trim() ||
				rec.metadata?.title?.trim() ||
				rec.appName;

			const description =
				mainPage?.data?.about?.shortDescription?.trim() ||
				mainPage?.data?.about?.description?.trim() ||
				catalogItem?.description?.trim() ||
				rec.metadata?.description?.trim() ||
				null;

			const images = extractProductImages(product, catalogItem, rec);
			const requirements = parseEpicRequirements(product);

			const rawTags: string[] = [
				...(mainPage?.data?.meta?.tags ?? []),
				...(rec.metadata?.tags ?? []).map((t) => (typeof t === 'string' ? t : (t.name ?? '')))
			];
			const tags = [...new Set(rawTags.map(toTitleCaseTag).filter(Boolean))];
			const coopModes = tags.filter((t) => /co-?op|multiplayer|cross-?platform|pvp|split/i.test(t));

			const input: UpsertListingInput = {
				storeGameId: rec.catalogItemId,
				title,
				description,
				images,
				requirements,
				tags,
				coopModes,
				rating: null,
				maxPlayers: null,
				price: null,
				providerMeta: {
					namespace: rec.namespace,
					epicNamespace: rec.namespace,
					offerId: mainPage?.offer?.id ?? null,
					appName: rec.appName,
					slug: slug ?? null,
					kind,
					parentStoreGameId: parentId
				},
				kind,
				parentStoreGameId: parentId
			};

			newlyUpserted.set(rec.catalogItemId, input);
			return input;
		});

		if (hasEnrichmentConfig()) {
			const baseGameInputs = inputs.filter((i) => i.kind === 'game').slice(0, 15);
			await mapWithConcurrency(baseGameInputs, 4, async (input) => {
				const enriched = await enrichGameMetadata(input.title, 'epic');
				if (!enriched) return;
				if (enriched.tags.length > 0) {
					input.tags = [...new Set([...input.tags, ...enriched.tags])];
				}
				if (enriched.coopModes.length > 0) {
					input.coopModes = [...new Set([...(input.coopModes ?? []), ...enriched.coopModes])];
				}
				if (enriched.rating !== null) {
					input.rating = input.rating ?? enriched.rating;
				}
				if (enriched.maxPlayers !== null) {
					input.maxPlayers = input.maxPlayers ?? enriched.maxPlayers;
				}
				if (enriched.price !== null) {
					input.price = input.price ?? enriched.price;
				}
			});
		}

		upsertedListingIds = await upsertListings('epic', inputs, cachedMap);
	}

	// Group owned DLCs under their parent base game
	const dlcsByParent = new Map<string, GameDlc[]>();
	const listingIds: string[] = [];

	for (const rec of records) {
		const cached = cachedMap.get(rec.catalogItemId);
		const fresh = newlyUpserted.get(rec.catalogItemId);
		const lid = cached?.listingId ?? upsertedListingIds.get(rec.catalogItemId);
		if (lid) listingIds.push(lid);

		const isDlc = cached
			? cached.providerMeta?.kind === 'dlc' || Boolean(cached.parentListingId)
			: fresh?.kind === 'dlc';
		const parentStoreId = cached
			? ((cached.providerMeta?.parentStoreGameId as string | null) ?? null)
			: (fresh?.parentStoreGameId ?? null);

		if (isDlc && parentStoreId) {
			const list = dlcsByParent.get(parentStoreId) ?? [];
			list.push({
				storeGameId: rec.catalogItemId,
				title: cached?.title ?? fresh?.title ?? rec.appName
			});
			dlcsByParent.set(parentStoreId, list);
		}
	}

	const games: GameCard[] = [];
	for (const rec of records) {
		const cached = cachedMap.get(rec.catalogItemId);
		if (cached) {
			if (cached.providerMeta?.kind === 'dlc' || cached.parentListingId) continue;
			games.push(cachedEpicToGameCard(cached, dlcsByParent.get(cached.storeGameId) ?? []));
			continue;
		}

		const fresh = newlyUpserted.get(rec.catalogItemId);
		if (fresh) {
			if (fresh.kind === 'dlc') continue;
			const dlcs = dlcsByParent.get(fresh.storeGameId) ?? [];
			games.push({
				appId: hashIdFromString(fresh.storeGameId),
				storeGameId: fresh.storeGameId,
				name: fresh.title,
				imageUrl: primaryImageUrl(fresh.images) ?? '',
				platform: 'epic',
				tags: fresh.tags,
				coopModes: fresh.coopModes ?? [],
				rating: fresh.rating ?? null,
				players: fresh.maxPlayers ?? null,
				description: fresh.description,
				price: fresh.price ?? null,
				requirements: fresh.requirements,
				...(dlcs.length > 0 ? { dlcs } : {})
			});
			continue;
		}

		// Remainder beyond maxNew: return a basic card from the library record without blocking
		const fallbackImages = (rec.metadata?.keyImages ?? [])
			.filter((img) => Boolean(img?.url))
			.map((img) => ({ type: img.type || 'keyImage', url: img.url }));
		const rawTags = (rec.metadata?.tags ?? []).map((t) =>
			typeof t === 'string' ? t : (t.name ?? '')
		);
		const tags = [...new Set(rawTags.map(toTitleCaseTag).filter(Boolean))];
		const dlcs = dlcsByParent.get(rec.catalogItemId) ?? [];

		games.push({
			appId: hashIdFromString(rec.catalogItemId),
			storeGameId: rec.catalogItemId,
			name: rec.metadata?.title?.trim() || rec.appName,
			imageUrl: primaryImageUrl(fallbackImages) ?? '',
			platform: 'epic',
			tags,
			coopModes: [],
			rating: null,
			players: null,
			description: rec.metadata?.description?.trim() || null,
			price: null,
			requirements: null,
			...(dlcs.length > 0 ? { dlcs } : {})
		});
	}

	return { games, listingIds };
}
