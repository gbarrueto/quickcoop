import { eq } from 'drizzle-orm';
import type { ServerDeps } from '../deps';
import { kvCache } from './schema';

// Short-lived L1 in-process cache to avoid repeated remote Turso HTTP roundtrips
// for hot public entries (trending, gamepass, epic productmapping).
const L1_MAX_TTL_MS = 5 * 60 * 1000;
const L1_MAX_ENTRIES = 500;

export type CacheOptions = {
	skipL1?: boolean;
};

export type CachedFetchOptions<T> = CacheOptions & {
	/** TTL in seconds, or a function deriving TTL from the fetched value (<= 0 skips caching). */
	ttlSeconds: number | ((value: T) => number);
	/** Validates whether a cached entry is usable (defaults to non-null). */
	isValidCached?: (value: T) => boolean;
	/** Whether to persist a fetched value in cache (defaults to non-null/non-undefined). */
	shouldCache?: (value: T) => boolean;
	/** If true, cache read/write errors fall through instead of rejecting. */
	ignoreCacheErrors?: boolean;
};

function setL1(deps: ServerDeps, key: string, value: unknown, expiresAt: number): void {
	const memoryCache = deps.memoryCache;
	if (memoryCache.has(key)) {
		memoryCache.delete(key);
	} else if (memoryCache.size >= L1_MAX_ENTRIES) {
		const oldestKey = memoryCache.keys().next().value;
		if (oldestKey !== undefined) {
			memoryCache.delete(oldestKey);
		}
	}
	memoryCache.set(key, { value, expiresAt });
}

export async function getCache<T>(
	deps: ServerDeps,
	key: string,
	opts?: CacheOptions
): Promise<T | null> {
	const memoryCache = deps.memoryCache;
	if (!opts?.skipL1) {
		const mem = memoryCache.get(key);
		if (mem) {
			if (Date.now() <= mem.expiresAt) {
				return mem.value as T;
			}
			memoryCache.delete(key);
		}
	}

	await deps.ready();
	const db = deps.db;
	const row = await db.select().from(kvCache).where(eq(kvCache.key, key)).get();
	if (!row) return null;

	if (Date.now() > row.expiresAt) {
		await db.delete(kvCache).where(eq(kvCache.key, key));
		return null;
	}

	try {
		const parsed = JSON.parse(row.valueJson) as T;
		if (!opts?.skipL1) {
			setL1(deps, key, parsed, Math.min(row.expiresAt, Date.now() + L1_MAX_TTL_MS));
		}
		return parsed;
	} catch {
		return null;
	}
}

export async function setCache<T>(
	deps: ServerDeps,
	key: string,
	value: T,
	ttlSeconds: number,
	opts?: CacheOptions
): Promise<void> {
	await deps.ready();
	const db = deps.db;
	const now = Date.now();
	const expiresAt = now + ttlSeconds * 1000;

	await db
		.insert(kvCache)
		.values({ key, valueJson: JSON.stringify(value), expiresAt, updatedAt: now })
		.onConflictDoUpdate({
			target: kvCache.key,
			set: { valueJson: JSON.stringify(value), expiresAt, updatedAt: now }
		});

	if (opts?.skipL1 || ttlSeconds <= 0) {
		deps.memoryCache.delete(key);
	} else {
		setL1(deps, key, value, Math.min(expiresAt, now + L1_MAX_TTL_MS));
	}
}

export async function deleteCache(deps: ServerDeps, key: string): Promise<void> {
	deps.memoryCache.delete(key);
	await deps.ready();
	const db = deps.db;
	await db.delete(kvCache).where(eq(kvCache.key, key));
}

export async function getOrFetchCached<T>(
	deps: ServerDeps,
	key: string,
	fetcher: () => Promise<T>,
	options: CachedFetchOptions<T>
): Promise<{ value: T; cached: boolean }> {
	const isValid = options.isValidCached ?? ((value: T) => value !== null && value !== undefined);
	const shouldCache = options.shouldCache ?? ((value: T) => value !== null && value !== undefined);

	try {
		const cached = await getCache<T>(deps, key, options);
		if (cached !== null && isValid(cached)) {
			return { value: cached, cached: true };
		}
	} catch (err) {
		if (!options.ignoreCacheErrors) throw err;
	}

	const inFlightFetches = deps.inFlightFetches;
	const existing = inFlightFetches.get(key) as Promise<{ value: T; cached: boolean }> | undefined;
	if (existing) {
		return existing;
	}

	const run = (async (): Promise<{ value: T; cached: boolean }> => {
		const value = await fetcher();
		if (shouldCache(value)) {
			const ttl =
				typeof options.ttlSeconds === 'function' ? options.ttlSeconds(value) : options.ttlSeconds;
			if (ttl > 0) {
				try {
					await setCache(deps, key, value, ttl, options);
				} catch (err) {
					if (!options.ignoreCacheErrors) throw err;
				}
			}
		}
		return { value, cached: false };
	})();

	inFlightFetches.set(key, run);
	try {
		return await run;
	} finally {
		if (inFlightFetches.get(key) === run) {
			inFlightFetches.delete(key);
		}
	}
}
