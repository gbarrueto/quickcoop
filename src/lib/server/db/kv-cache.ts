import { eq } from 'drizzle-orm';
import { ensureDbSchema, getDb } from './client';
import { kvCache } from './schema';

// Short-lived L1 in-process cache to avoid repeated remote Turso HTTP roundtrips
// for hot public entries (trending, gamepass, epic productmapping).
const L1_MAX_TTL_MS = 5 * 60 * 1000;
const L1_MAX_ENTRIES = 500;
const memoryCache = new Map<string, { value: unknown; expiresAt: number }>();

export type CacheOptions = {
	skipL1?: boolean;
};

function setL1(key: string, value: unknown, expiresAt: number): void {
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

export function clearMemoryCache(): void {
	memoryCache.clear();
}

export async function getCache<T>(key: string, opts?: CacheOptions): Promise<T | null> {
	if (!opts?.skipL1) {
		const mem = memoryCache.get(key);
		if (mem) {
			if (Date.now() <= mem.expiresAt) {
				return mem.value as T;
			}
			memoryCache.delete(key);
		}
	}

	await ensureDbSchema();
	const db = getDb();
	const row = await db.select().from(kvCache).where(eq(kvCache.key, key)).get();
	if (!row) return null;

	if (Date.now() > row.expiresAt) {
		await db.delete(kvCache).where(eq(kvCache.key, key));
		return null;
	}

	try {
		const parsed = JSON.parse(row.valueJson) as T;
		if (!opts?.skipL1) {
			setL1(key, parsed, Math.min(row.expiresAt, Date.now() + L1_MAX_TTL_MS));
		}
		return parsed;
	} catch {
		return null;
	}
}

export async function setCache<T>(
	key: string,
	value: T,
	ttlSeconds: number,
	opts?: CacheOptions
): Promise<void> {
	await ensureDbSchema();
	const db = getDb();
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
		memoryCache.delete(key);
	} else {
		setL1(key, value, Math.min(expiresAt, now + L1_MAX_TTL_MS));
	}
}

export async function deleteCache(key: string): Promise<void> {
	memoryCache.delete(key);
	await ensureDbSchema();
	const db = getDb();
	await db.delete(kvCache).where(eq(kvCache.key, key));
}
