import type { ServerDeps } from '../deps';
import { getCachedListings, type CachedListing } from '../db/catalog';
import { EPIC_USER_AGENT, FETCH_TIMEOUT_MS } from './epic-auth';
import { fetchJson, mapWithConcurrency } from './utils';
import type { EpicFriend } from '../db/external-accounts';

const EPIC_ACCOUNT_URL =
	'https://account-public-service-prod03.ol.epicgames.com/account/api/public/account';

const EPIC_FRIENDS_BASE =
	'https://friends-public-service-prod.ol.epicgames.com/friends/api/public/friends';

const EPIC_LIBRARY_URL =
	'https://library-service.live.use1a.on.epicgames.com/library/api/public/items';

const EPIC_CATALOG_BULK_URL =
	'https://catalog-public-service-prod06.ol.epicgames.com/catalog/api/shared/bulk/items';

export type EpicLibraryRecord = {
	namespace: string;
	catalogItemId: string;
	appName: string;
	metadata?: {
		title?: string;
		description?: string;
		keyImages?: Array<{ type: string; url: string }>;
		tags?: Array<{ id?: string; name?: string } | string>;
	};
};

export type EpicCatalogBulkItem = {
	id?: string;
	namespace?: string;
	title?: string;
	description?: string;
	keyImages?: Array<{ type: string; url: string }>;
	mainGameItem?: { id?: string };
};

function epicGet<T>(
	deps: ServerDeps,
	accessToken: string,
	url: string | URL,
	errorLabel?: string
): Promise<T | null> {
	return fetchJson<T>(deps, url, {
		headers: {
			Authorization: `Bearer ${accessToken}`,
			'User-Agent': EPIC_USER_AGENT
		},
		timeoutMs: FETCH_TIMEOUT_MS,
		errorLabel
	});
}

export async function fetchEpicFriends(
	deps: ServerDeps,
	accessToken: string,
	accountId: string
): Promise<EpicFriend[]> {
	const payload = await epicGet<
		Array<{ accountId?: string }> | { friends?: Array<{ accountId?: string }> }
	>(
		deps,
		accessToken,
		`${EPIC_FRIENDS_BASE}/${encodeURIComponent(accountId)}`,
		'Epic friends request'
	);
	const rawFriends = Array.isArray(payload) ? payload : (payload?.friends ?? []);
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
		return (
			(await epicGet<Array<{ id?: string; displayName?: string }>>(
				deps,
				accessToken,
				`${EPIC_ACCOUNT_URL}?${params}`
			)) ?? []
		);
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
	deps: ServerDeps,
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

		const data = await epicGet<{
			records?: EpicLibraryRecord[];
			responseMetadata?: { nextCursor?: string };
		}>(deps, accessToken, url, 'Epic library fetch');

		for (const rec of data?.records ?? []) {
			if (!rec.catalogItemId || rec.namespace === 'ue') continue;
			if (seenIds.has(rec.catalogItemId)) continue;
			seenIds.add(rec.catalogItemId);
			records.push(rec);
		}

		const next = data?.responseMetadata?.nextCursor;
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
	deps: ServerDeps,
	accessToken: string,
	records: EpicLibraryRecord[]
): Promise<{
	cachedMap: Map<string, CachedListing>;
	bulkItems: Map<string, EpicCatalogBulkItem>;
	failedBulkIds: Set<string>;
}> {
	const allStoreIds = records.map((r) => r.catalogItemId);
	const cachedMap = await getCachedListings(deps, 'epic', allStoreIds);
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

	await mapWithConcurrency(chunks, 3, async (chunk) => {
		const params = new URLSearchParams({
			includeDLCDetails: 'true',
			includeMainGameDetails: 'true'
		});
		for (const id of chunk) params.append('id', id);

		const data = await epicGet<Record<string, EpicCatalogBulkItem> | EpicCatalogBulkItem[]>(
			deps,
			accessToken,
			`${EPIC_CATALOG_BULK_URL}?${params}`
		);
		if (!data) {
			for (const id of chunk) failedBulkIds.add(id);
			return;
		}

		const pairs = Array.isArray(data)
			? data.map((item) => [item?.id, item] as const)
			: Object.entries(data).map(([key, item]) => [item?.id ?? key, item] as const);
		for (const [id, item] of pairs) {
			if (id && item) bulkItems.set(id, item);
		}
	});

	return { cachedMap, bulkItems, failedBulkIds };
}
