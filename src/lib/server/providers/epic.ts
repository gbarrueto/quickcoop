import { and, eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { hashIdFromString } from '$lib/domain/matching';
import type { GameCard, GameDlc, ParsedRequirements } from '$lib/types';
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
import { mapWithConcurrency, parseCapacityGb } from './utils';

const EPIC_TOKEN_URL =
	'https://account-public-service-prod03.ol.epicgames.com/account/api/oauth/token';
const EPIC_SESSION_KILL_BASE =
	'https://account-public-service-prod03.ol.epicgames.com/account/api/oauth/sessions/kill';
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
const EPIC_USER_AGENT =
	'UELauncher/14.6.2-24614850+++Portal+Release-Live Windows/10.0.19041.1.256.64bit';
const PRODUCT_MAPPING_CACHE_KEY = 'epic:product_mapping';
const PRODUCT_MAPPING_TTL_SECONDS = 24 * 60 * 60;
const PRODUCT_MAPPING_REFRESH_GUARD_MS = 6 * 60 * 60 * 1000;
const FETCH_TIMEOUT_MS = 10_000;
const REVOKE_TIMEOUT_MS = 5_000;

export class DuplicateAccountLinkError extends Error {
	constructor(message = 'This Epic Games account is already linked to another user.') {
		super(message);
		this.name = 'DuplicateAccountLinkError';
	}
}

export class EpicAuthCodeError extends Error {
	constructor(
		message = 'Authorization code is invalid, expired, or already used. Please try again.'
	) {
		super(message);
		this.name = 'EpicAuthCodeError';
	}
}

export type EpicTokenResponse = {
	access_token: string;
	refresh_token?: string;
	expires_in?: number;
	expires_at?: string;
	account_id: string;
	displayName?: string;
};

export type EpicFriend = {
	accountId: string;
	displayName: string;
};

export type EpicAccountSnapshot = {
	id: string;
	userId: string;
	accountId: string;
	displayName: string | null;
	friends: EpicFriend[] | null;
	lastSyncedAt: number | null;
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

export function parseEpicFriendsJson(raw: string | null | undefined): EpicFriend[] | null {
	if (!raw) return null;
	try {
		const parsed = JSON.parse(raw) as unknown;
		if (!Array.isArray(parsed)) return null;
		return parsed
			.filter((entry): entry is { accountId: string; displayName?: string } =>
				Boolean(
					entry &&
					typeof entry === 'object' &&
					typeof (entry as { accountId?: unknown }).accountId === 'string'
				)
			)
			.map((entry) => ({
				accountId: entry.accountId,
				displayName:
					typeof entry.displayName === 'string' && entry.displayName.trim()
						? entry.displayName.trim()
						: entry.accountId
			}));
	} catch {
		return null;
	}
}

// ---------------------------------------------------------------------------
// Transient OAuth Exchange, Active Revocation & Zero-Token Snapshot Persistence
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
			'Content-Type': 'application/x-www-form-urlencoded',
			'User-Agent': EPIC_USER_AGENT
		},
		body: body.toString(),
		signal: AbortSignal.timeout(FETCH_TIMEOUT_MS)
	});

	if (!res.ok) {
		const text = await res.text().catch(() => '');
		console.error(`[epic] auth code exchange failed (${res.status}):`, text.slice(0, 500));
		if (res.status === 400 || res.status === 401) {
			throw new EpicAuthCodeError();
		}
		throw new Error(`Epic auth code exchange failed (${res.status})`);
	}

	return (await res.json()) as EpicTokenResponse;
}

/**
 * Actively kills the single transient Epic OAuth session token after sync
 * completes (without touching the user's own Epic Games Launcher sessions).
 * Never throws so revocation errors cannot mask sync results.
 */
export async function revokeEpicAccessToken(accessToken: string): Promise<void> {
	if (!accessToken) return;
	try {
		const res = await fetch(`${EPIC_SESSION_KILL_BASE}/${encodeURIComponent(accessToken)}`, {
			method: 'DELETE',
			headers: {
				Authorization: `Bearer ${accessToken}`,
				'User-Agent': EPIC_USER_AGENT
			},
			signal: AbortSignal.timeout(REVOKE_TIMEOUT_MS)
		});
		if (!res.ok && res.status !== 204) {
			console.warn(`[epic] session kill returned status ${res.status}`);
		}
	} catch (err) {
		console.warn(
			'[epic] session kill failed:',
			err instanceof Error ? err.message : 'unknown error'
		);
	}
}

export async function assertEpicAccountAvailable(userId: string, accountId: string): Promise<void> {
	await ensureDbSchema();
	const db = getDb();
	const existing = await db
		.select({ userId: externalAccounts.userId })
		.from(externalAccounts)
		.where(
			and(eq(externalAccounts.provider, 'epic'), eq(externalAccounts.providerAccountId, accountId))
		)
		.get();

	if (existing && existing.userId !== userId) {
		throw new DuplicateAccountLinkError();
	}
}

/**
 * Persists a zero-token Epic account snapshot (metadata + synced friends list).
 * Token columns are explicitly cleared to NULL on every write.
 */
export async function saveEpicSnapshot(
	userId: string,
	input: {
		accountId: string;
		displayName: string | null;
		friends: EpicFriend[];
		friendsSynced: boolean;
		syncedAt?: number;
	}
): Promise<EpicAccountSnapshot> {
	await ensureDbSchema();
	const db = getDb();
	const now = input.syncedAt ?? Date.now();

	const [existingByProvider, existingForUser] = await Promise.all([
		db
			.select()
			.from(externalAccounts)
			.where(
				and(
					eq(externalAccounts.provider, 'epic'),
					eq(externalAccounts.providerAccountId, input.accountId)
				)
			)
			.get(),
		db
			.select()
			.from(externalAccounts)
			.where(and(eq(externalAccounts.userId, userId), eq(externalAccounts.provider, 'epic')))
			.get()
	]);

	if (existingByProvider && existingByProvider.userId !== userId) {
		throw new DuplicateAccountLinkError();
	}

	const sameEpicAccount = existingForUser?.providerAccountId === input.accountId;
	const nextFriendsJson = input.friendsSynced
		? JSON.stringify(input.friends)
		: sameEpicAccount
			? (existingForUser?.friendsJson ?? null)
			: null;

	const id = existingByProvider?.id ?? existingForUser?.id ?? randomUUID();

	try {
		await db
			.insert(externalAccounts)
			.values({
				id,
				userId,
				provider: 'epic',
				providerAccountId: input.accountId,
				displayName:
					input.displayName ?? (sameEpicAccount ? (existingForUser?.displayName ?? null) : null),
				friendsJson: nextFriendsJson,
				encryptedAccessToken: null,
				encryptedRefreshToken: null,
				tokenExpiresAt: null,
				lastSyncedAt: now,
				createdAt: now
			})
			.onConflictDoUpdate({
				target: [externalAccounts.userId, externalAccounts.provider],
				set: {
					providerAccountId: input.accountId,
					displayName:
						input.displayName ?? (sameEpicAccount ? (existingForUser?.displayName ?? null) : null),
					friendsJson: nextFriendsJson,
					encryptedAccessToken: null,
					encryptedRefreshToken: null,
					tokenExpiresAt: null,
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
		accountId: input.accountId,
		displayName:
			input.displayName ?? (sameEpicAccount ? (existingForUser?.displayName ?? null) : null),
		friends: parseEpicFriendsJson(nextFriendsJson),
		lastSyncedAt: now
	};
}

export async function getEpicAccountSnapshot(userId: string): Promise<EpicAccountSnapshot | null> {
	await ensureDbSchema();
	const db = getDb();

	const row = await db
		.select()
		.from(externalAccounts)
		.where(and(eq(externalAccounts.userId, userId), eq(externalAccounts.provider, 'epic')))
		.get();

	if (!row) return null;

	return {
		id: row.id,
		userId: row.userId,
		accountId: row.providerAccountId,
		displayName: row.displayName ?? null,
		friends: parseEpicFriendsJson(row.friendsJson),
		lastSyncedAt: row.lastSyncedAt ?? null
	};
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
// Phase 1 (Authenticated, Transient): Friends, Library & Catalog Bulk Items
// ---------------------------------------------------------------------------

export async function fetchEpicFriends(
	accessToken: string,
	accountId: string
): Promise<EpicFriend[]> {
	const url = `${EPIC_FRIENDS_BASE}/${encodeURIComponent(accountId)}`;
	const res = await fetch(url, {
		headers: {
			Authorization: `Bearer ${accessToken}`,
			'User-Agent': EPIC_USER_AGENT
		},
		signal: AbortSignal.timeout(FETCH_TIMEOUT_MS)
	});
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
			headers: {
				Authorization: `Bearer ${accessToken}`,
				'User-Agent': EPIC_USER_AGENT
			},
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

export async function fetchEpicLibraryRecords(
	accessToken: string
): Promise<{ records: EpicLibraryRecord[]; truncated: boolean }> {
	const records: EpicLibraryRecord[] = [];
	const seenIds = new Set<string>();
	let cursor: string | undefined;
	let truncated = false;
	const maxPages = 50;

	for (let page = 0; page < maxPages; page += 1) {
		const url = new URL(EPIC_LIBRARY_URL);
		url.searchParams.set('includeMetadata', 'true');
		url.searchParams.set('platform', 'Windows');
		if (cursor) url.searchParams.set('cursor', cursor);

		const res = await fetch(url, {
			headers: {
				Authorization: `Bearer ${accessToken}`,
				'User-Agent': EPIC_USER_AGENT
			},
			signal: AbortSignal.timeout(FETCH_TIMEOUT_MS)
		});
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
		if (page === maxPages - 1) {
			truncated = true;
			break;
		}
		cursor = next;
	}

	return { records, truncated };
}

export async function fetchEpicCatalogBulkForSync(
	accessToken: string,
	records: EpicLibraryRecord[]
): Promise<{
	cachedMap: Map<string, CachedListing>;
	bulkItems: Map<string, EpicCatalogBulkItem>;
	failedBulkIds: Set<string>;
}> {
	const allStoreIds = records.map((r) => r.catalogItemId);
	const cachedMap = await getCachedListings('epic', allStoreIds);
	const idsToResolve = records
		.filter((r) => {
			const cached = cachedMap.get(r.catalogItemId);
			return !cached || cached.providerMeta?.bulkResolved === false;
		})
		.map((r) => r.catalogItemId);

	const bulkItems = new Map<string, EpicCatalogBulkItem>();
	const failedBulkIds = new Set<string>();
	if (idsToResolve.length === 0) {
		return { cachedMap, bulkItems, failedBulkIds };
	}

	const chunks: string[][] = [];
	for (let i = 0; i < idsToResolve.length; i += 50) {
		chunks.push(idsToResolve.slice(i, i + 50));
	}

	const chunkResults = await mapWithConcurrency(chunks, 3, async (chunk) => {
		const params = new URLSearchParams({
			includeDLCDetails: 'true',
			includeMainGameDetails: 'true'
		});
		for (const id of chunk) params.append('id', id);

		try {
			const res = await fetch(`${EPIC_CATALOG_BULK_URL}?${params.toString()}`, {
				headers: {
					Authorization: `Bearer ${accessToken}`,
					'User-Agent': EPIC_USER_AGENT
				},
				signal: AbortSignal.timeout(FETCH_TIMEOUT_MS)
			});
			if (!res.ok) {
				return { ok: false as const, chunk, entries: [] as Array<[string, EpicCatalogBulkItem]> };
			}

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
			return { ok: true as const, chunk, entries };
		} catch {
			return { ok: false as const, chunk, entries: [] as Array<[string, EpicCatalogBulkItem]> };
		}
	});

	for (const result of chunkResults) {
		if (!result.ok) {
			for (const id of result.chunk) failedBulkIds.add(id);
			continue;
		}
		for (const [id, item] of result.entries) {
			bulkItems.set(id, item);
		}
	}

	return { cachedMap, bulkItems, failedBulkIds };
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
			const coopModes = tags.filter((t) => /co-?op|multiplayer|cross-?platform|pvp|split/i.test(t));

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
					namespace: rec.namespace,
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

		upsertedListingIds = await upsertListings('epic', inputs, cachedMap);
	}

	const listingIds: string[] = [];
	let gamesCount = 0;

	for (const rec of records) {
		const cached = cachedMap.get(rec.catalogItemId);
		const lid = upsertedListingIds.get(rec.catalogItemId) ?? cached?.listingId;
		if (lid) listingIds.push(lid);

		const nextKind = resolvedKind.get(rec.catalogItemId);
		const isDlc = nextKind
			? nextKind === 'dlc'
			: cached
				? cached.providerMeta?.kind === 'dlc' || Boolean(cached.parentListingId)
				: false;
		if (!isDlc) gamesCount += 1;
	}

	return { storeGameIds: allStoreIds, listingIds, gamesCount };
}

// ---------------------------------------------------------------------------
// Phase 2 (Zero-Token Public Enrichment): Store-Content + IGDB/ITAD
// ---------------------------------------------------------------------------

async function getProductMapping(
	missingNamespaces: string[]
): Promise<{ mapping: Record<string, string>; ok: boolean }> {
	const cached = await getCache<{ mapping: Record<string, string>; fetchedAt: number }>(
		PRODUCT_MAPPING_CACHE_KEY
	);

	const hasUnknownNs = cached && missingNamespaces.some((ns) => Boolean(ns) && !cached.mapping[ns]);
	const refreshAllowed =
		!cached || Date.now() - cached.fetchedAt > PRODUCT_MAPPING_REFRESH_GUARD_MS;

	if (cached && (!hasUnknownNs || !refreshAllowed)) {
		return { mapping: cached.mapping, ok: Object.keys(cached.mapping).length > 0 };
	}

	try {
		const res = await fetch(EPIC_PRODUCT_MAPPING_URL, {
			headers: { 'User-Agent': EPIC_USER_AGENT },
			signal: AbortSignal.timeout(FETCH_TIMEOUT_MS)
		});
		if (!res.ok) {
			const fallback = cached?.mapping ?? {};
			return { mapping: fallback, ok: Object.keys(fallback).length > 0 };
		}

		const mapping = (await res.json()) as Record<string, string>;
		const ok = Object.keys(mapping).length > 0;
		if (ok) {
			await setCache(
				PRODUCT_MAPPING_CACHE_KEY,
				{ mapping, fetchedAt: Date.now() },
				PRODUCT_MAPPING_TTL_SECONDS
			);
		}
		return { mapping, ok };
	} catch {
		const fallback = cached?.mapping ?? {};
		return { mapping: fallback, ok: Object.keys(fallback).length > 0 };
	}
}

async function fetchStoreContentProduct(slug: string): Promise<EpicStoreContentProduct | null> {
	try {
		const res = await fetch(`${EPIC_STORE_PRODUCT_BASE}/${encodeURIComponent(slug)}`, {
			headers: { 'User-Agent': EPIC_USER_AGENT },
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

function mergeProductImages(
	product: EpicStoreContentProduct | null,
	existingImages: { type: string; url: string }[]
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

	for (const img of existingImages) {
		add(img.type || 'keyImage', img.url);
	}

	return images;
}

function isEpicDlc(cached: CachedListing): boolean {
	return cached.providerMeta?.kind === 'dlc' || Boolean(cached.parentListingId);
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

/**
 * Phase 2 (zero user token): loads Epic GameCards from the synced storeGameIds,
 * enriching up to `maxEnrich` unenriched base games using public Epic
 * `store-content` + optional IGDB/ITAD adapters.
 */
export async function loadEpicGamesFromSnapshot(
	storeGameIds: string[],
	options?: { maxEnrich?: number; cachedMap?: Map<string, CachedListing> }
): Promise<GameCard[]> {
	if (storeGameIds.length === 0) return [];

	const maxEnrich = options?.maxEnrich ?? 35;
	const cachedMap = options?.cachedMap ?? (await getCachedListings('epic', storeGameIds));

	const pendingListings = storeGameIds
		.map((id) => cachedMap.get(id))
		.filter((entry): entry is CachedListing => Boolean(entry && needsPublicEnrichment(entry)))
		.slice(0, Math.max(0, maxEnrich));

	const enrichedOverrides = new Map<string, UpsertListingInput>();

	if (pendingListings.length > 0) {
		const uniqueNamespaces = [
			...new Set(
				pendingListings
					.map((entry) =>
						typeof entry.providerMeta?.epicNamespace === 'string'
							? entry.providerMeta.epicNamespace
							: typeof entry.providerMeta?.namespace === 'string'
								? entry.providerMeta.namespace
								: ''
					)
					.filter(Boolean)
			)
		];

		const { mapping: productMapping, ok: mappingOk } = await getProductMapping(uniqueNamespaces);
		const slugEntries = [
			...new Set(uniqueNamespaces.map((ns) => productMapping[ns]).filter(Boolean))
		];
		const productResults = await mapWithConcurrency(slugEntries, 6, async (slug) => ({
			slug,
			product: await fetchStoreContentProduct(slug)
		}));
		const productBySlug = new Map(productResults.map((r) => [r.slug, r.product]));

		const inputs: UpsertListingInput[] = pendingListings.map((cached) => {
			const ns =
				typeof cached.providerMeta?.epicNamespace === 'string'
					? cached.providerMeta.epicNamespace
					: typeof cached.providerMeta?.namespace === 'string'
						? cached.providerMeta.namespace
						: '';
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
				...new Set([
					...cached.coopModes,
					...tags.filter((t) => /co-?op|multiplayer|cross-?platform|pvp|split/i.test(t))
				])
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

		await upsertListings('epic', inputs, cachedMap);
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

		if (updated) {
			games.push({
				appId: hashIdFromString(updated.storeGameId),
				storeGameId: updated.storeGameId,
				name: updated.title,
				imageUrl: primaryImageUrl(updated.images) ?? '',
				platform: 'epic',
				tags: updated.tags,
				coopModes: updated.coopModes ?? [],
				rating: updated.rating ?? null,
				players: updated.maxPlayers ?? null,
				description: updated.description,
				price: updated.price ?? null,
				requirements: updated.requirements,
				...(dlcs.length > 0 ? { dlcs } : {})
			});
		} else {
			games.push(cachedEpicToGameCard(cached, dlcs));
		}
	}

	return games;
}
