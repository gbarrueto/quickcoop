import { hashKey, type Query, type QueryClient, type QueryKey } from '@tanstack/svelte-query';
import { openDB, type IDBPDatabase } from 'idb';

const DB_NAME = 'quickcoop-query-cache';
const DB_VERSION = 1;
const STORE = 'libraries';
const CHANNEL_NAME = 'quickcoop-query-cache';

export const PERSIST_FORMAT_VERSION = 2;
export const PERSIST_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
export const PERSIST_WRITE_DEBOUNCE_MS = 250;

export const OWN_LIBRARY_SCOPES = [
	'steam',
	'epic',
	'gamepass',
	'second-steam',
	'second-epic'
] as const;

export type OwnLibraryScope = (typeof OWN_LIBRARY_SCOPES)[number];

const PERSIST_META_KEY = 'persistOwnLibrary';
const SCOPE_SET = new Set<string>(OWN_LIBRARY_SCOPES);
const SINGLE_ENTRY_SCOPES = new Set<OwnLibraryScope>(['steam', 'epic', 'gamepass']);

const OWN_LIBRARY_META: Record<OwnLibraryScope, Readonly<Record<string, OwnLibraryScope>>> = {
	steam: Object.freeze({ [PERSIST_META_KEY]: 'steam' }),
	epic: Object.freeze({ [PERSIST_META_KEY]: 'epic' }),
	gamepass: Object.freeze({ [PERSIST_META_KEY]: 'gamepass' }),
	'second-steam': Object.freeze({ [PERSIST_META_KEY]: 'second-steam' }),
	'second-epic': Object.freeze({ [PERSIST_META_KEY]: 'second-epic' })
};

/** Marks a query as an own library allowed to persist in browser storage. */
export function ownLibraryMeta(scope: OwnLibraryScope): Readonly<Record<string, OwnLibraryScope>> {
	return OWN_LIBRARY_META[scope];
}

/** Cache owner key for the signed-in user or the anonymous visitor. */
export function persistenceOwner(userId: string | null): string {
	return userId ? `user:${userId}` : 'guest';
}

export type PersistedEntry = {
	queryKey: QueryKey;
	queryHash: string;
	scope: OwnLibraryScope;
	data: unknown;
	dataUpdatedAt: number;
	savedAt: number;
};

export type PersistedOwnerRecord = {
	version: number;
	owner: string;
	savedAt: number;
	entries: PersistedEntry[];
};

export type QueryPersistenceStorage = {
	get(owner: string): Promise<unknown>;
	put(owner: string, record: PersistedOwnerRecord): Promise<void>;
	delete(owner: string): Promise<void>;
	deleteExcept(owner: string): Promise<void>;
	clear(): Promise<void>;
};

export type QueryPersistenceChannel = {
	notifyCleared(): void;
	onCleared(listener: () => void): () => void;
};

export type QueryPersistence = {
	/** Sets the confirmed owner, restores its cached libraries, and drops other owners. */
	setOwner(owner: string | null): Promise<void>;
	/** Removes all persisted entries for one library scope. */
	clearScope(scope: OwnLibraryScope): Promise<void>;
	/** Removes one persisted query by key. */
	clearQuery(queryKey: QueryKey): Promise<void>;
	/** Clears all persisted library entries across owners and notifies other tabs. */
	clearAll(nextOwner?: string | null): Promise<void>;
	/** Unsubscribes from the query cache and channel, cancelling pending writes. */
	destroy(): void;
};

type PersistenceOptions = {
	storage: QueryPersistenceStorage | null;
	channel?: QueryPersistenceChannel | null;
	debounceMs?: number;
	maxAgeMs?: number;
	now?: () => number;
};

let dbPromise: Promise<IDBPDatabase> | null = null;

function openDb(): Promise<IDBPDatabase> {
	dbPromise ??= openDB(DB_NAME, DB_VERSION, {
		upgrade(db) {
			if (!db.objectStoreNames.contains(STORE)) {
				db.createObjectStore(STORE, { keyPath: 'owner' });
			}
		}
	}).catch((err: unknown) => {
		dbPromise = null;
		throw err;
	});
	return dbPromise;
}

/** IndexedDB storage backend; swallows errors when storage is missing, blocked, or full. */
export function createIndexedDbStorage(): QueryPersistenceStorage {
	return {
		async get(owner) {
			if (typeof indexedDB === 'undefined') return null;
			try {
				return (await (await openDb()).get(STORE, owner)) ?? null;
			} catch {
				return null;
			}
		},
		async put(_owner, record) {
			if (typeof indexedDB === 'undefined') return;
			try {
				await (await openDb()).put(STORE, record);
			} catch {
				// Storage blocked, full, or unavailable.
			}
		},
		async delete(owner) {
			if (typeof indexedDB === 'undefined') return;
			try {
				await (await openDb()).delete(STORE, owner);
			} catch {
				// Storage blocked or unavailable.
			}
		},
		async deleteExcept(owner) {
			if (typeof indexedDB === 'undefined') return;
			try {
				const db = await openDb();
				const keys = await db.getAllKeys(STORE);
				for (const key of keys) {
					if (key !== owner) await db.delete(STORE, key);
				}
			} catch {
				// Storage blocked or unavailable.
			}
		},
		async clear() {
			if (typeof indexedDB === 'undefined') return;
			try {
				await (await openDb()).clear(STORE);
			} catch {
				// Storage blocked or unavailable.
			}
		}
	};
}

/** Cross-tab clear notification channel, or null when BroadcastChannel is unavailable. */
export function createPersistenceChannel(): QueryPersistenceChannel | null {
	if (typeof BroadcastChannel === 'undefined') return null;
	try {
		const channel = new BroadcastChannel(CHANNEL_NAME);
		return {
			notifyCleared() {
				try {
					// BroadcastChannel.postMessage takes a single argument; the lint rule targets Window.
					// oxlint-disable-next-line unicorn/require-post-message-target-origin
					channel.postMessage('cleared');
				} catch {
					// Channel closed or unavailable.
				}
			},
			onCleared(listener) {
				const handler = (event: MessageEvent) => {
					if (event.data === 'cleared') listener();
				};
				channel.addEventListener('message', handler);
				return () => channel.removeEventListener('message', handler);
			}
		};
	} catch {
		return null;
	}
}

function readScope(meta: Record<string, unknown> | undefined): OwnLibraryScope | null {
	const value = meta?.[PERSIST_META_KEY];
	return typeof value === 'string' && SCOPE_SET.has(value) ? (value as OwnLibraryScope) : null;
}

/** Whether the key is one that library queries use, so a mark on any other query has no effect. */
function isLibraryKey([store, kind]: QueryKey): boolean {
	return store === 'gamepass' || kind === 'library' || kind === 'second-library';
}

/**
 * Resolves the allow-listed scope from an active enabled observer so a non-persisted observer on a
 * shared key cannot hide persistence and a detached in-flight query cannot persist after disconnect.
 */
function persistScopeOf(query: Query): OwnLibraryScope | null {
	if (!isLibraryKey(query.queryKey)) return null;
	for (const observer of query.observers) {
		if (observer.options.enabled === false) continue;
		const scope = readScope(observer.options.meta);
		if (scope) return scope;
	}
	return null;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseEntry(raw: unknown, now: number, maxAgeMs: number): PersistedEntry | null {
	if (!isPlainObject(raw)) return null;
	const { queryKey, queryHash, scope, data, dataUpdatedAt, savedAt } = raw;
	if (!Array.isArray(queryKey) || queryKey.length === 0) return null;
	if (typeof queryHash !== 'string' || queryHash.length === 0) return null;
	if (hashKey(queryKey) !== queryHash || !isLibraryKey(queryKey)) return null;
	if (typeof scope !== 'string' || !SCOPE_SET.has(scope)) return null;
	if (data === undefined || data === null) return null;
	if (typeof dataUpdatedAt !== 'number' || !Number.isFinite(dataUpdatedAt)) return null;
	if (typeof savedAt !== 'number' || !Number.isFinite(savedAt)) return null;
	if (now - savedAt > maxAgeMs) return null;
	return {
		queryKey,
		queryHash,
		scope: scope as OwnLibraryScope,
		data,
		dataUpdatedAt,
		savedAt
	};
}

function parseRecord(
	raw: unknown,
	expectedOwner: string,
	now: number,
	maxAgeMs: number
): { valid: boolean; entries: PersistedEntry[]; hadDropped: boolean } {
	if (!isPlainObject(raw)) return { valid: false, entries: [], hadDropped: false };
	if (raw.version !== PERSIST_FORMAT_VERSION) {
		return { valid: false, entries: [], hadDropped: false };
	}
	if (raw.owner !== expectedOwner || !Array.isArray(raw.entries)) {
		return { valid: false, entries: [], hadDropped: false };
	}
	const entries: PersistedEntry[] = [];
	let hadDropped = false;
	for (const item of raw.entries) {
		const parsed = parseEntry(item, now, maxAgeMs);
		if (parsed) entries.push(parsed);
		else hadDropped = true;
	}
	return { valid: true, entries, hadDropped };
}

/**
 * Persists explicitly marked own-library queries in `storage`, scoped by owner, and restores them
 * as invalidated entries so each visit shows cached games immediately while always revalidating.
 */
export function createQueryPersistence(
	queryClient: QueryClient,
	options: PersistenceOptions
): QueryPersistence {
	const storage = options.storage;
	const channel = options.channel ?? null;
	const debounceMs = options.debounceMs ?? PERSIST_WRITE_DEBOUNCE_MS;
	const maxAgeMs = options.maxAgeMs ?? PERSIST_MAX_AGE_MS;
	const now = options.now ?? Date.now;

	let currentOwner: string | null = null;
	let ownerGen = 0;
	let writeGen = 0;
	let flushTimer: ReturnType<typeof setTimeout> | null = null;
	let restorePromise: Promise<void> | null = null;
	let writeQueue: Promise<void> = Promise.resolve();

	const entries = new Map<string, PersistedEntry>();
	const preOwnerHashes = new Set<string>();
	const clearedScopes = new Set<OwnLibraryScope>();
	const clearedHashes = new Set<string>();

	function cancelPendingFlush(): void {
		if (flushTimer !== null) {
			clearTimeout(flushTimer);
			flushTimer = null;
		}
	}

	function enqueueWrite(op: () => Promise<void>): Promise<void> {
		const run = async () => {
			try {
				await op();
			} catch {
				// Storage errors never surface to callers.
			}
		};
		const next = writeQueue.then(run, run);
		writeQueue = next;
		return next;
	}

	function stageEntry(entry: PersistedEntry): void {
		if (SINGLE_ENTRY_SCOPES.has(entry.scope)) {
			for (const [hash, existing] of entries) {
				if (existing.scope === entry.scope && hash !== entry.queryHash) {
					entries.delete(hash);
				}
			}
		} else if (entry.scope === 'second-epic') {
			const accountId = entry.queryKey[2];
			for (const [hash, existing] of entries) {
				if (
					existing.scope === 'second-epic' &&
					existing.queryKey[2] === accountId &&
					hash !== entry.queryHash
				) {
					entries.delete(hash);
				}
			}
		}
		entries.set(entry.queryHash, entry);
	}

	function hasScopeEntry(scope: OwnLibraryScope): boolean {
		for (const existing of entries.values()) {
			if (existing.scope === scope) return true;
		}
		return false;
	}

	function buildEntryFromQuery(query: Query, scope: OwnLibraryScope): PersistedEntry {
		return {
			queryKey: query.queryKey,
			queryHash: query.queryHash,
			scope,
			data: query.state.data,
			dataUpdatedAt: query.state.dataUpdatedAt,
			savedAt: now()
		};
	}

	async function writeEntries(owner: string): Promise<void> {
		if (!storage) return;
		if (entries.size === 0) {
			await storage.delete(owner);
			return;
		}
		const record: PersistedOwnerRecord = {
			version: PERSIST_FORMAT_VERSION,
			owner,
			savedAt: now(),
			entries: [...entries.values()]
		};
		await storage.put(owner, record);
	}

	function absorbPreOwnerQueries(): boolean {
		if (preOwnerHashes.size === 0) return false;
		const queryCache = queryClient.getQueryCache();
		let added = false;
		for (const hash of preOwnerHashes) {
			const query = queryCache.get(hash);
			if (!query || query.state.status !== 'success' || query.state.data === undefined) continue;
			const scope = persistScopeOf(query);
			if (!scope || clearedScopes.has(scope) || clearedHashes.has(hash)) continue;
			stageEntry(buildEntryFromQuery(query, scope));
			added = true;
		}
		preOwnerHashes.clear();
		return added;
	}

	function scheduleFlush(): void {
		if (!storage || !currentOwner || flushTimer !== null) return;
		const owner = currentOwner;
		const gen = writeGen;
		flushTimer = setTimeout(() => {
			flushTimer = null;
			if (currentOwner !== owner || writeGen !== gen) return;
			absorbPreOwnerQueries();
			if (entries.size === 0) return;
			const pendingRestore = restorePromise;
			void enqueueWrite(async () => {
				if (pendingRestore) await pendingRestore;
				if (currentOwner !== owner || writeGen !== gen) return;
				await writeEntries(owner);
			});
		}, debounceMs);
	}

	function hydrateEntry(entry: PersistedEntry): void {
		const queryCache = queryClient.getQueryCache();
		const existing = queryCache.get(entry.queryHash);
		if (existing) {
			const untouched =
				existing.state.status === 'pending' &&
				existing.state.data === undefined &&
				existing.state.dataUpdateCount === 0 &&
				existing.state.errorUpdateCount === 0;
			if (!untouched) return;
			existing.setState({
				data: entry.data,
				dataUpdatedAt: entry.dataUpdatedAt,
				dataUpdateCount: 1,
				status: 'success',
				isInvalidated: true
			});
			return;
		}
		queryCache.build(
			queryClient,
			queryClient.defaultQueryOptions({
				queryKey: entry.queryKey,
				queryHash: entry.queryHash,
				meta: ownLibraryMeta(entry.scope)
			}),
			{
				data: entry.data,
				dataUpdatedAt: entry.dataUpdatedAt,
				dataUpdateCount: 1,
				error: null,
				errorUpdateCount: 0,
				errorUpdatedAt: 0,
				fetchFailureCount: 0,
				fetchFailureReason: null,
				fetchMeta: null,
				fetchStatus: 'idle',
				status: 'success',
				isInvalidated: true
			}
		);
	}

	const unsubscribeCache = queryClient.getQueryCache().subscribe((event) => {
		if (event.type !== 'updated' || event.action.type !== 'success') return;
		const { query } = event;
		if (query.state.status !== 'success' || query.state.data === undefined) return;
		const scope = persistScopeOf(query);
		if (!scope) return;

		if (!currentOwner) {
			preOwnerHashes.add(query.queryHash);
			return;
		}
		clearedScopes.delete(scope);
		clearedHashes.delete(query.queryHash);
		stageEntry(buildEntryFromQuery(query, scope));
		scheduleFlush();
	});

	const unsubscribeChannel =
		channel?.onCleared(() => {
			cancelPendingFlush();
			ownerGen += 1;
			writeGen += 1;
			currentOwner = null;
			restorePromise = null;
			entries.clear();
			preOwnerHashes.clear();
			clearedScopes.clear();
			clearedHashes.clear();
		}) ?? null;

	return {
		async setOwner(owner) {
			if (owner === currentOwner && owner !== null) return;
			cancelPendingFlush();
			ownerGen += 1;
			writeGen += 1;
			const gen = ownerGen;
			const wGen = writeGen;
			currentOwner = owner;
			restorePromise = null;
			entries.clear();
			clearedScopes.clear();
			clearedHashes.clear();

			if (!owner || !storage) {
				preOwnerHashes.clear();
				return;
			}

			const runRestore = async () => {
				await writeQueue;
				if (ownerGen !== gen || currentOwner !== owner) return;

				let raw: unknown = null;
				try {
					raw = await storage.get(owner);
				} catch {
					raw = null;
				}
				if (ownerGen !== gen || currentOwner !== owner) return;

				if (raw !== null && raw !== undefined) {
					const parsed = parseRecord(raw, owner, now(), maxAgeMs);
					if (!parsed.valid) {
						void enqueueWrite(async () => {
							if (ownerGen !== gen || currentOwner !== owner || entries.size > 0) return;
							await storage.delete(owner);
						});
					} else {
						for (const entry of parsed.entries) {
							if (clearedScopes.has(entry.scope) || clearedHashes.has(entry.queryHash)) continue;
							if (entries.has(entry.queryHash)) continue;
							if (SINGLE_ENTRY_SCOPES.has(entry.scope) && hasScopeEntry(entry.scope)) continue;
							entries.set(entry.queryHash, entry);
							hydrateEntry(entry);
						}
						if (parsed.hadDropped) {
							void enqueueWrite(async () => {
								if (writeGen !== wGen || currentOwner !== owner) return;
								await writeEntries(owner);
							});
						}
					}
				}

				void enqueueWrite(async () => {
					if (ownerGen !== gen || currentOwner !== owner) return;
					await storage.deleteExcept(owner);
				});

				if (preOwnerHashes.size > 0) {
					scheduleFlush();
				}
			};

			const pending = runRestore();
			restorePromise = pending;
			await pending;
			if (restorePromise === pending) restorePromise = null;
		},

		async clearScope(scope) {
			cancelPendingFlush();
			writeGen += 1;
			const gen = writeGen;
			const owner = currentOwner;
			clearedScopes.add(scope);
			for (const [hash, entry] of entries) {
				if (entry.scope === scope) entries.delete(hash);
			}
			for (const hash of preOwnerHashes) {
				const query = queryClient.getQueryCache().get(hash);
				if (!query || persistScopeOf(query) === scope) preOwnerHashes.delete(hash);
			}
			if (!storage) return;
			if (!owner) {
				await enqueueWrite(async () => {
					if (writeGen !== gen) return;
					await storage.clear();
				});
				return;
			}
			const pendingRestore = restorePromise;
			await enqueueWrite(async () => {
				if (pendingRestore) await pendingRestore;
				if (writeGen !== gen || currentOwner !== owner) return;
				await writeEntries(owner);
			});
		},

		async clearQuery(queryKey) {
			cancelPendingFlush();
			writeGen += 1;
			const gen = writeGen;
			const owner = currentOwner;
			const targetHash = hashKey(queryKey);
			clearedHashes.add(targetHash);
			entries.delete(targetHash);
			preOwnerHashes.delete(targetHash);
			if (!storage || !owner) return;
			const pendingRestore = restorePromise;
			await enqueueWrite(async () => {
				if (pendingRestore) await pendingRestore;
				if (writeGen !== gen || currentOwner !== owner) return;
				await writeEntries(owner);
			});
		},

		async clearAll(nextOwner = null) {
			cancelPendingFlush();
			ownerGen += 1;
			writeGen += 1;
			currentOwner = nextOwner;
			restorePromise = null;
			entries.clear();
			preOwnerHashes.clear();
			clearedScopes.clear();
			clearedHashes.clear();
			channel?.notifyCleared();
			if (!storage) return;
			await enqueueWrite(async () => {
				await storage.clear();
			});
		},

		destroy() {
			cancelPendingFlush();
			ownerGen += 1;
			writeGen += 1;
			unsubscribeCache();
			unsubscribeChannel?.();
		}
	};
}
