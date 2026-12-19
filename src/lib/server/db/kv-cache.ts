import { eq, inArray, sql } from 'drizzle-orm';
import type { ServerDeps } from '../deps';
import { kvCache } from './schema';

const L1_MAX_TTL_MS = 5 * 60 * 1000;
const L1_MAX_ENTRIES = 500;

type CacheOptions = {
	skipL1?: boolean;
};

type CachedFetchOptions<T> = CacheOptions & {
	/** TTL in seconds, or a function deriving TTL from the fetched value (<= 0 skips caching). */
	ttlSeconds: number | ((value: T) => number);
	/** Whether a cached or fetched value is usable and should be stored (defaults to non-nullish). */
	isValid?: (value: T) => boolean;
	/** If true, cache read/write errors fall through instead of rejecting. */
	ignoreCacheErrors?: boolean;
	/** If true, read and write only the in-process memory cache, never `kv_cache`. */
	memoryOnly?: boolean;
};

function getL1<T>(deps: ServerDeps, key: string): T | null {
	const mem = deps.memoryCache.get(key);
	if (!mem) return null;
	if (Date.now() <= mem.expiresAt) return mem.value as T;
	deps.memoryCache.delete(key);
	return null;
}

function setL1(deps: ServerDeps, key: string, value: unknown, expiresAt: number): void {
	const memoryCache = deps.memoryCache;
	if (!memoryCache.delete(key) && memoryCache.size >= L1_MAX_ENTRIES) {
		const oldestKey = memoryCache.keys().next().value;
		if (oldestKey !== undefined) memoryCache.delete(oldestKey);
	}
	memoryCache.set(key, { value, expiresAt });
}

export async function getCache<T>(
	deps: ServerDeps,
	key: string,
	opts?: CacheOptions
): Promise<T | null> {
	if (!opts?.skipL1) {
		const mem = getL1<T>(deps, key);
		if (mem !== null) return mem;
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
	await setCacheMany(deps, [[key, value]], ttlSeconds);
	if (opts?.skipL1 || ttlSeconds <= 0) {
		deps.memoryCache.delete(key);
	} else {
		setL1(deps, key, value, Date.now() + Math.min(ttlSeconds * 1000, L1_MAX_TTL_MS));
	}
}

/** The live entries among `keys`, in one database read; expired and unreadable ones are absent. */
export async function getCacheMany<T>(deps: ServerDeps, keys: string[]): Promise<Map<string, T>> {
	const found = new Map<string, T>();
	if (keys.length === 0) return found;
	await deps.ready();
	const now = Date.now();
	const rows = await deps.db.select().from(kvCache).where(inArray(kvCache.key, keys));
	for (const row of rows) {
		if (now > row.expiresAt) continue;
		try {
			found.set(row.key, JSON.parse(row.valueJson) as T);
		} catch {
			// An unreadable entry counts as missing and is written again.
		}
	}
	return found;
}

/** Writes every entry with the same TTL in one statement. */
export async function setCacheMany<T>(
	deps: ServerDeps,
	entries: Array<[key: string, value: T]>,
	ttlSeconds: number
): Promise<void> {
	if (entries.length === 0) return;
	await deps.ready();
	const now = Date.now();
	const expiresAt = now + ttlSeconds * 1000;
	await deps.db
		.insert(kvCache)
		.values(
			entries.map(([key, value]) => ({
				key,
				valueJson: JSON.stringify(value),
				expiresAt,
				updatedAt: now
			}))
		)
		.onConflictDoUpdate({
			target: kvCache.key,
			set: {
				valueJson: sql`excluded.value_json`,
				expiresAt: sql`excluded.expires_at`,
				updatedAt: sql`excluded.updated_at`
			}
		});
}

export async function deleteCache(deps: ServerDeps, key: string): Promise<void> {
	deps.memoryCache.delete(key);
	await deps.ready();
	await deps.db.delete(kvCache).where(eq(kvCache.key, key));
}

export async function getOrFetchCached<T>(
	deps: ServerDeps,
	key: string,
	fetcher: () => Promise<T>,
	options: CachedFetchOptions<T>
): Promise<{ value: T; cached: boolean }> {
	const isValid = options.isValid ?? ((value: T) => value !== null && value !== undefined);

	try {
		const cached = options.memoryOnly ? getL1<T>(deps, key) : await getCache<T>(deps, key, options);
		if (cached !== null && isValid(cached)) {
			return { value: cached, cached: true };
		}
	} catch (err) {
		if (!options.ignoreCacheErrors) throw err;
	}

	const inFlightFetches = deps.inFlightFetches;
	const existing = inFlightFetches.get(key) as Promise<{ value: T; cached: boolean }> | undefined;
	if (existing) return existing;

	const run = (async (): Promise<{ value: T; cached: boolean }> => {
		const value = await fetcher();
		if (isValid(value)) {
			const ttl =
				typeof options.ttlSeconds === 'function' ? options.ttlSeconds(value) : options.ttlSeconds;
			if (ttl > 0) {
				try {
					if (options.memoryOnly) {
						setL1(deps, key, value, Date.now() + Math.min(ttl * 1000, L1_MAX_TTL_MS));
					} else {
						await setCache(deps, key, value, ttl, options);
					}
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
