import type { ServerDeps } from '../deps';
import { getCachedListings, type CachedListing } from '../db/catalog';
import { chunk } from '../db/chunk';
import type { EpicFriend } from '../db/accounts';
import { DomainError } from '../errors';
import { persistEpicBasicListings } from './epic';
import { fetchJson, mapWithConcurrency } from './utils';

export const EPIC_TOKEN_URL =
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

const DEFAULT_EPIC_CLIENT_ID = '34a02cf8f4414e29b15921876da36f9a';
const DEFAULT_EPIC_CLIENT_SECRET = 'daafbccc737745039dffe53d94fc76cf';

export const EPIC_USER_AGENT =
	'UELauncher/14.6.2-24614850+++Portal+Release-Live Windows/10.0.19041.1.256.64bit';

export const FETCH_TIMEOUT_MS = 10_000;
const REVOKE_TIMEOUT_MS = 5_000;

export type EpicTokenResponse = {
	access_token: string;
	account_id: string;
	displayName?: string;
};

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

function getEpicClientId(): string {
	return process.env.EPIC_CLIENT_ID?.trim() || DEFAULT_EPIC_CLIENT_ID;
}

/** Epic's sign-in page, which ends on a JSON page with the authorization code for our client. */
export function buildEpicLoginUrl(): string {
	const redirect = `https://www.epicgames.com/id/api/redirect?clientId=${getEpicClientId()}&responseType=code`;
	return `https://www.epicgames.com/id/login?redirect_uri=${encodeURIComponent(redirect)}`;
}

export function getEpicBasicAuth(): string {
	const clientId = getEpicClientId();
	const clientSecret = process.env.EPIC_CLIENT_SECRET?.trim() || DEFAULT_EPIC_CLIENT_SECRET;
	return `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`;
}

async function exchangeEpicAuthCode(deps: ServerDeps, code: string): Promise<EpicTokenResponse> {
	const body = new URLSearchParams({
		grant_type: 'authorization_code',
		code: code.trim(),
		token_type: 'eg1'
	});

	const res = await deps.fetch(EPIC_TOKEN_URL, {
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
		console.error(`[epic] auth code exchange failed (${res.status})`);
		if (res.status === 400 || res.status === 401) {
			throw new DomainError(
				400,
				'epic_code_rejected',
				'Authorization code is invalid, expired, or already used. Please try again.'
			);
		}
		throw new Error(`Epic auth code exchange failed (${res.status})`);
	}

	return (await res.json()) as EpicTokenResponse;
}

/**
 * Kills the Epic session of `accessToken`, and only that one.
 * Never throws so revocation errors cannot mask sync results.
 */
async function revokeEpicAccessToken(deps: ServerDeps, accessToken: string): Promise<void> {
	if (!accessToken) return;
	try {
		const res = await deps.fetch(`${EPIC_SESSION_KILL_BASE}/${encodeURIComponent(accessToken)}`, {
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
		console.warn('[epic] session kill failed:', err instanceof Error ? err.name : 'unknown error');
	}
}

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

async function fetchEpicFriends(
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
	const accountChunks = await mapWithConcurrency(chunk(ids, 100), 3, async (batch) => {
		const params = new URLSearchParams();
		for (const id of batch) params.append('accountId', id);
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

async function fetchEpicLibraryRecords(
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

async function fetchEpicCatalogBulkForSync(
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

	await mapWithConcurrency(chunk(idsToResolve, 50), 3, async (batch) => {
		const params = new URLSearchParams({
			includeDLCDetails: 'true',
			includeMainGameDetails: 'true'
		});
		for (const id of batch) params.append('id', id);

		const data = await epicGet<Record<string, EpicCatalogBulkItem> | EpicCatalogBulkItem[]>(
			deps,
			accessToken,
			`${EPIC_CATALOG_BULK_URL}?${params}`
		);
		if (!data) {
			for (const id of batch) failedBulkIds.add(id);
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

/**
 * Exchanges an Epic authorization code, reads library (and optionally friends) plus bulk catalog,
 * revokes the transient access token in `finally`, then runs `beforePersist` and persists basic
 * catalog listings without exposing the access token outside this function.
 */
export async function syncEpicWithCode(
	deps: ServerDeps,
	authorizationCode: string,
	opts: {
		includeFriends?: boolean;
		beforeRead?: (accountId: string) => Promise<void>;
		beforePersist?: (identity: { accountId: string; displayName: string | null }) => Promise<void>;
		onFriendsError?: (err: unknown) => void;
	} = {}
) {
	const tokens = await exchangeEpicAuthCode(deps, authorizationCode);
	const identity = { accountId: tokens.account_id, displayName: tokens.displayName ?? null };

	let libraryResult: { records: EpicLibraryRecord[]; truncated: boolean };
	let friendsResult: { ok: boolean; friends: EpicFriend[] } = { ok: false, friends: [] };
	let prefetchedBulk: Awaited<ReturnType<typeof fetchEpicCatalogBulkForSync>>;

	try {
		await opts.beforeRead?.(identity.accountId);
		if (opts.includeFriends) {
			[libraryResult, friendsResult] = await Promise.all([
				fetchEpicLibraryRecords(deps, tokens.access_token),
				fetchEpicFriends(deps, tokens.access_token, identity.accountId)
					.then((friends) => ({ ok: true as const, friends }))
					.catch((err) => {
						opts.onFriendsError?.(err);
						return { ok: false as const, friends: [] as EpicFriend[] };
					})
			]);
		} else {
			libraryResult = await fetchEpicLibraryRecords(deps, tokens.access_token);
		}
		prefetchedBulk = await fetchEpicCatalogBulkForSync(
			deps,
			tokens.access_token,
			libraryResult.records
		);
	} finally {
		await revokeEpicAccessToken(deps, tokens.access_token);
	}

	await opts.beforePersist?.(identity);
	const persisted = await persistEpicBasicListings(deps, libraryResult.records, prefetchedBulk);
	return {
		...identity,
		truncated: libraryResult.truncated,
		friendsResult,
		...persisted
	};
}
