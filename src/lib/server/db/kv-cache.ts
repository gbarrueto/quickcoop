import { eq } from 'drizzle-orm';
import { ensureDbSchema, getDb } from './client';
import { kvCache } from './schema';

// Short-lived L1 in-process cache to avoid repeated remote Turso HTTP roundtrips
// for hot public entries (trending, gamepass, epic productmapping).
const L1_MAX_TTL_MS = 5 * 60 * 1000;
const memoryCache = new Map<string, { value: unknown; expiresAt: number }>();

export function clearMemoryCache(): void {
	memoryCache.clear();
}

export async function getCache<T>(key: string): Promise<T | null> {
	const mem = memoryCache.get(key);
	if (mem) {
		if (Date.now() <= mem.expiresAt) {
			return mem.value as T;
		}
		memoryCache.delete(key);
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
		memoryCache.set(key, {
			value: parsed,
			expiresAt: Math.min(row.expiresAt, Date.now() + L1_MAX_TTL_MS)
		});
		return parsed;
	} catch {
		return null;
	}
}

export async function setCache<T>(key: string, value: T, ttlSeconds: number): Promise<void> {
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

	if (ttlSeconds > 0) {
		memoryCache.set(key, {
			value,
			expiresAt: Math.min(expiresAt, now + L1_MAX_TTL_MS)
		});
	} else {
		memoryCache.delete(key);
	}
}

export async function deleteCache(key: string): Promise<void> {
	memoryCache.delete(key);
	await ensureDbSchema();
	const db = getDb();
	await db.delete(kvCache).where(eq(kvCache.key, key));
}
