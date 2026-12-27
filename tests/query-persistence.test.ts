import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { hashKey, QueryClient, QueryObserver, type QueryKey } from '@tanstack/svelte-query';
import {
	createQueryPersistence,
	ownLibraryMeta,
	PERSIST_FORMAT_VERSION,
	PERSIST_MAX_AGE_MS,
	type PersistedOwnerRecord,
	type QueryPersistenceChannel,
	type QueryPersistenceStorage
} from '../src/lib/query-persistence';

type Deferred<T> = {
	promise: Promise<T>;
	resolve: (value: T) => void;
	reject: (err: unknown) => void;
};

function deferred<T>(): Deferred<T> {
	let resolve!: (value: T) => void;
	let reject!: (err: unknown) => void;
	const promise = new Promise<T>((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return { promise, resolve, reject };
}

function createMemoryStorage() {
	const data = new Map<string, unknown>();
	let putCount = 0;
	let getGate: Deferred<void> | null = null;
	let putGate: Deferred<void> | null = null;

	const storage: QueryPersistenceStorage = {
		async get(owner) {
			if (getGate) await getGate.promise;
			const raw = data.get(owner);
			return raw === undefined ? null : structuredClone(raw);
		},
		async put(owner, record) {
			if (putGate) await putGate.promise;
			putCount += 1;
			data.set(owner, structuredClone(record));
		},
		async delete(owner) {
			data.delete(owner);
		},
		async deleteExcept(owner) {
			for (const key of data.keys()) {
				if (key !== owner) data.delete(key);
			}
		},
		async clear() {
			data.clear();
		}
	};

	return {
		storage,
		data,
		get putCount() {
			return putCount;
		},
		resetPutCount() {
			putCount = 0;
		},
		blockGet() {
			getGate = deferred<void>();
			return () => {
				getGate?.resolve();
				getGate = null;
			};
		},
		blockPut() {
			putGate = deferred<void>();
			return () => {
				putGate?.resolve();
				putGate = null;
			};
		}
	};
}

function createMemoryChannel(): QueryPersistenceChannel {
	const listeners = new Set<() => void>();
	return {
		notifyCleared() {
			for (const fn of listeners) fn();
		},
		onCleared(listener) {
			listeners.add(listener);
			return () => listeners.delete(listener);
		}
	};
}

function makeClient() {
	return new QueryClient({
		defaultOptions: {
			queries: {
				staleTime: 10 * 60_000,
				gcTime: 30 * 60_000,
				retry: false,
				refetchOnWindowFocus: false
			}
		}
	});
}

function observe<T>(
	client: QueryClient,
	options: {
		queryKey: QueryKey;
		queryFn: () => Promise<T>;
		meta?: Record<string, unknown>;
		staleTime?: number;
		enabled?: boolean;
	}
) {
	const observer = new QueryObserver<T, Error>(client, {
		staleTime: 10 * 60_000,
		...options
	});
	const unsubscribe = observer.subscribe(() => {});
	return {
		observer,
		result: () => observer.getCurrentResult(),
		stop: () => unsubscribe()
	};
}

async function flushMicrotasks(): Promise<void> {
	for (let i = 0; i < 6; i++) await Promise.resolve();
}

describe('query persistence', () => {
	beforeEach(() => {
		vi.useFakeTimers();
		vi.setSystemTime(new Date('2026-12-27T12:00:00Z'));
	});

	afterEach(() => {
		vi.useRealTimers();
	});

	it('restores cached library immediately, always revalidates once, and lets server win', async () => {
		const mem = createMemoryStorage();
		const key = ['steam', 'library', '76561198000000001'] as const;

		// First visit persists the own Steam library.
		const client1 = makeClient();
		const p1 = createQueryPersistence(client1, { storage: mem.storage, debounceMs: 50 });
		await p1.setOwner('user:alice');
		const obs1 = observe(client1, {
			queryKey: key,
			queryFn: async () => ({ isPrivate: false, games: [{ appId: 10, name: 'Portal 2' }] }),
			meta: ownLibraryMeta('steam')
		});
		await flushMicrotasks();
		await vi.advanceTimersByTimeAsync(60);
		obs1.stop();
		p1.destroy();

		// Reload: server takes time and returns a private profile.
		const client2 = makeClient();
		const p2 = createQueryPersistence(client2, { storage: mem.storage, debounceMs: 50 });
		const serverReply = deferred<{
			isPrivate: boolean;
			games: Array<{ appId: number; name: string }>;
		}>();
		let fetches = 0;

		const obs2 = observe(client2, {
			queryKey: key,
			queryFn: () => {
				fetches += 1;
				return serverReply.promise;
			},
			meta: ownLibraryMeta('steam'),
			staleTime: 10 * 60_000
		});
		await p2.setOwner('user:alice');

		// Cached games show right away while the single revalidation request is still in flight.
		expect(obs2.result().isLoading).toBe(false);
		expect(obs2.result().isFetching).toBe(true);
		expect(obs2.result().data).toEqual({
			isPrivate: false,
			games: [{ appId: 10, name: 'Portal 2' }]
		});
		expect(fetches).toBe(1);

		// Server responds private: server wins both in memory and in storage.
		serverReply.resolve({ isPrivate: true, games: [] });
		await flushMicrotasks();
		expect(obs2.result().data).toEqual({ isPrivate: true, games: [] });
		expect(fetches).toBe(1);

		await vi.advanceTimersByTimeAsync(60);
		const stored = mem.data.get('user:alice') as PersistedOwnerRecord;
		expect(stored.entries[0]?.data).toEqual({ isPrivate: true, games: [] });

		obs2.stop();
		p2.destroy();
	});

	it('isolates owners and removes another owner record on user switch or expired session', async () => {
		const mem = createMemoryStorage();
		const key = ['steam', 'library', '76561198000000001'] as const;

		const clientA = makeClient();
		const pA = createQueryPersistence(clientA, { storage: mem.storage, debounceMs: 50 });
		await pA.setOwner('user:alice');
		const obsA = observe(clientA, {
			queryKey: key,
			queryFn: async () => ({ games: [{ appId: 1, name: 'Alice Only' }] }),
			meta: ownLibraryMeta('steam')
		});
		await flushMicrotasks();
		await vi.advanceTimersByTimeAsync(60);
		obsA.stop();
		pA.destroy();
		expect(mem.data.has('user:alice')).toBe(true);

		// Another user opens the browser without clean logout.
		const clientB = makeClient();
		const pB = createQueryPersistence(clientB, { storage: mem.storage, debounceMs: 50 });
		await pB.setOwner('user:bob');
		await flushMicrotasks();
		expect(clientB.getQueryData(key)).toBeUndefined();
		expect(mem.data.has('user:alice')).toBe(false);
		pB.destroy();

		// Expired session: seed Alice again and activate guest.
		mem.data.set('user:alice', {
			version: PERSIST_FORMAT_VERSION,
			owner: 'user:alice',
			savedAt: Date.now(),
			entries: [
				{
					queryKey: key,
					queryHash: hashKey(key),
					scope: 'steam',
					data: { games: [{ appId: 1, name: 'Alice Only' }] },
					dataUpdatedAt: Date.now(),
					savedAt: Date.now()
				}
			]
		});
		const clientGuest = makeClient();
		const pGuest = createQueryPersistence(clientGuest, { storage: mem.storage, debounceMs: 50 });
		await pGuest.setOwner('guest');
		await flushMicrotasks();
		expect(clientGuest.getQueryData(key)).toBeUndefined();
		expect(mem.data.has('user:alice')).toBe(false);
		pGuest.destroy();
	});

	it('never persists unmarked queries (including shared steam library keys) or error results', async () => {
		const mem = createMemoryStorage();
		const client = makeClient();
		const p = createQueryPersistence(client, { storage: mem.storage, debounceMs: 50 });
		await p.setOwner('user:alice');

		// Same key shape as own Steam library, but without allow-list meta (e.g. family/friend).
		const friendOrFamily = observe(client, {
			queryKey: ['steam', 'library', '76561198999999999'],
			queryFn: async () => ({ games: [{ appId: 42, name: 'Friend Game' }] })
		});
		const friendsList = observe(client, {
			queryKey: ['steam', 'friends', '76561198000000001'],
			queryFn: async () => ({ friends: [{ steamId: '999' }] }),
			// A mark put on the wrong query must not store friends.
			meta: ownLibraryMeta('steam')
		});
		const failingOwn = observe(client, {
			queryKey: ['epic', 'library', 'epic-1'],
			queryFn: async () => {
				throw new Error('502');
			},
			meta: ownLibraryMeta('epic')
		});

		await flushMicrotasks();
		await vi.advanceTimersByTimeAsync(100);

		expect(mem.putCount).toBe(0);
		expect(mem.data.size).toBe(0);

		friendOrFamily.stop();
		friendsList.stop();
		failingOwn.stop();
		p.destroy();
	});

	it('prevents pending and in-flight writes from resurrecting data after clearScope or clearAll', async () => {
		const mem = createMemoryStorage();
		const client = makeClient();
		const p = createQueryPersistence(client, { storage: mem.storage, debounceMs: 100 });
		await p.setOwner('user:alice');

		// Pending debounced write cancelled by disconnecting Steam.
		const steamObs = observe(client, {
			queryKey: ['steam', 'library', '76561198000000001'],
			queryFn: async () => ({ games: [{ appId: 1, name: 'Steam Game' }] }),
			meta: ownLibraryMeta('steam')
		});
		await flushMicrotasks();
		await p.clearScope('steam');
		await vi.advanceTimersByTimeAsync(150);
		expect(mem.data.has('user:alice')).toBe(false);
		steamObs.stop();

		// Already in-flight storage.put races with logout clearAll.
		const epicObs = observe(client, {
			queryKey: ['epic', 'library', 'epic-1'],
			queryFn: async () => ({ synced: true, games: [{ appId: 2, name: 'Epic Game' }] }),
			meta: ownLibraryMeta('epic')
		});
		await flushMicrotasks();

		const releasePut = mem.blockPut();
		await vi.advanceTimersByTimeAsync(100); // starts storage.put, now blocked mid-flight

		const clearDone = p.clearAll('guest');
		releasePut();
		await clearDone;
		await flushMicrotasks();

		expect(mem.data.size).toBe(0);
		epicObs.stop();
		p.destroy();
	});

	it('stops another open tab from writing back after cross-tab logout clear', async () => {
		const mem = createMemoryStorage();
		const channel = createMemoryChannel();

		const client1 = makeClient();
		const tab1 = createQueryPersistence(client1, {
			storage: mem.storage,
			channel,
			debounceMs: 100
		});
		const client2 = makeClient();
		const tab2 = createQueryPersistence(client2, {
			storage: mem.storage,
			channel,
			debounceMs: 100
		});

		await tab1.setOwner('user:alice');
		await tab2.setOwner('user:alice');

		const obs1 = observe(client1, {
			queryKey: ['steam', 'library', '76561198000000001'],
			queryFn: async () => ({ games: [{ appId: 1, name: 'Tab 1 Game' }] }),
			meta: ownLibraryMeta('steam')
		});
		await flushMicrotasks();

		// Tab 2 logs out while Tab 1 still has a debounced write pending.
		await tab2.clearAll('guest');
		await vi.advanceTimersByTimeAsync(150);

		expect(mem.data.size).toBe(0);
		obs1.stop();
		tab1.destroy();
		tab2.destroy();
	});

	it('never overwrites fresher server data or server error when disk read resolves late', async () => {
		const mem = createMemoryStorage();
		const steamKey = ['steam', 'library', '76561198000000001'] as const;
		const epicKey = ['epic', 'library', 'epic-1'] as const;
		const now = Date.now();

		mem.data.set('user:alice', {
			version: PERSIST_FORMAT_VERSION,
			owner: 'user:alice',
			savedAt: now - 1000,
			entries: [
				{
					queryKey: steamKey,
					queryHash: hashKey(steamKey),
					scope: 'steam',
					data: { games: [{ appId: 1, name: 'Stale Disk Game' }] },
					dataUpdatedAt: now - 1000,
					savedAt: now - 1000
				},
				{
					queryKey: epicKey,
					queryHash: hashKey(epicKey),
					scope: 'epic',
					data: { synced: true, games: [{ appId: 2, name: 'Stale Epic Game' }] },
					dataUpdatedAt: now - 1000,
					savedAt: now - 1000
				}
			]
		});

		const client = makeClient();
		const p = createQueryPersistence(client, { storage: mem.storage, debounceMs: 50 });

		// Queries start before /api/me and finish before the slow disk read returns.
		const steamObs = observe(client, {
			queryKey: steamKey,
			queryFn: async () => ({ games: [{ appId: 99, name: 'Fresh Server Game' }] }),
			meta: ownLibraryMeta('steam')
		});
		const epicObs = observe(client, {
			queryKey: epicKey,
			queryFn: async () => {
				throw new Error('epic unavailable');
			},
			meta: ownLibraryMeta('epic')
		});
		await flushMicrotasks();

		const releaseGet = mem.blockGet();
		const restoring = p.setOwner('user:alice');
		releaseGet();
		await restoring;

		// Server data and server error remain intact.
		expect(steamObs.result().data).toEqual({ games: [{ appId: 99, name: 'Fresh Server Game' }] });
		expect(epicObs.result().status).toBe('error');
		expect(epicObs.result().data).toBeUndefined();

		// Pre-owner server response is flushed to storage once owner is confirmed.
		await vi.advanceTimersByTimeAsync(60);
		const stored = mem.data.get('user:alice') as PersistedOwnerRecord;
		const steamEntry = stored.entries.find((e) => e.scope === 'steam');
		expect(steamEntry?.data).toEqual({ games: [{ appId: 99, name: 'Fresh Server Game' }] });

		steamObs.stop();
		epicObs.stop();
		p.destroy();
	});

	it('does not save a pre-owner query under the new owner after account switches', async () => {
		const mem = createMemoryStorage();
		const client = makeClient();
		const p = createQueryPersistence(client, { storage: mem.storage, debounceMs: 50 });

		// Query runs with Alice's localStorage steamId before /api/me answers.
		const aliceKey = ['steam', 'library', 'alice-steam'] as const;
		const bobKey = ['steam', 'library', 'bob-steam'] as const;
		const obs = observe(client, {
			queryKey: aliceKey,
			queryFn: async () => ({ games: [{ appId: 1, name: 'Alice Game' }] }),
			meta: ownLibraryMeta('steam')
		});
		await flushMicrotasks();

		// /api/me answers Bob and the observer moves to Bob's account (still loading).
		const bobReply = deferred<{ games: Array<{ appId: number; name: string }> }>();
		obs.observer.setOptions({
			queryKey: bobKey,
			queryFn: () => bobReply.promise,
			meta: ownLibraryMeta('steam'),
			staleTime: 10 * 60_000
		});
		await p.setOwner('user:bob');
		await vi.advanceTimersByTimeAsync(100);

		expect(mem.data.has('user:bob')).toBe(false);
		obs.stop();
		p.destroy();
	});

	it('discards corrupt records, wrong versions, and expired entries without breaking on storage errors', async () => {
		const mem = createMemoryStorage();
		const now = Date.now();
		const validKey = ['gamepass'] as const;
		const expiredKey = ['steam', 'library', 'old-steam'] as const;

		// Wrong format version is dropped and cleaned up.
		mem.data.set('user:old-ver', {
			version: PERSIST_FORMAT_VERSION + 1,
			owner: 'user:old-ver',
			entries: []
		});
		const client1 = makeClient();
		const p1 = createQueryPersistence(client1, { storage: mem.storage, debounceMs: 50 });
		await p1.setOwner('user:old-ver');
		await flushMicrotasks();
		expect(mem.data.has('user:old-ver')).toBe(false);
		p1.destroy();

		// Corrupt payload is dropped silently.
		mem.data.set('user:corrupt', 'not-an-object');
		const client2 = makeClient();
		const p2 = createQueryPersistence(client2, { storage: mem.storage, debounceMs: 50 });
		await p2.setOwner('user:corrupt');
		await flushMicrotasks();
		expect(mem.data.has('user:corrupt')).toBe(false);
		p2.destroy();

		// Mix of expired and valid entries: only the valid one restores.
		mem.data.set('user:mixed', {
			version: PERSIST_FORMAT_VERSION,
			owner: 'user:mixed',
			savedAt: now,
			entries: [
				{
					queryKey: expiredKey,
					queryHash: hashKey(expiredKey),
					scope: 'steam',
					data: { games: [{ appId: 1, name: 'Expired' }] },
					dataUpdatedAt: now - PERSIST_MAX_AGE_MS - 1000,
					savedAt: now - PERSIST_MAX_AGE_MS - 1000
				},
				{
					queryKey: validKey,
					queryHash: hashKey(validKey),
					scope: 'gamepass',
					data: { games: [{ appId: 2, name: 'Valid Game Pass' }] },
					dataUpdatedAt: now - 1000,
					savedAt: now - 1000
				}
			]
		});
		const client3 = makeClient();
		const p3 = createQueryPersistence(client3, { storage: mem.storage, debounceMs: 50 });
		await p3.setOwner('user:mixed');
		expect(client3.getQueryData(expiredKey)).toBeUndefined();
		expect(client3.getQueryData(validKey)).toEqual({
			games: [{ appId: 2, name: 'Valid Game Pass' }]
		});
		p3.destroy();

		// Failing storage (blocked/quota) never breaks queries.
		const failingStorage: QueryPersistenceStorage = {
			get: async () => {
				throw new Error('blocked');
			},
			put: async () => {
				throw new Error('quota');
			},
			delete: async () => {
				throw new Error('blocked');
			},
			deleteExcept: async () => {
				throw new Error('blocked');
			},
			clear: async () => {
				throw new Error('blocked');
			}
		};
		const client4 = makeClient();
		const p4 = createQueryPersistence(client4, { storage: failingStorage, debounceMs: 50 });
		await p4.setOwner('user:alice');
		const obs4 = observe(client4, {
			queryKey: validKey,
			queryFn: async () => ({ games: [{ appId: 3, name: 'Live Game' }] }),
			meta: ownLibraryMeta('gamepass')
		});
		await flushMicrotasks();
		await vi.advanceTimersByTimeAsync(100);
		expect(obs4.result().data).toEqual({ games: [{ appId: 3, name: 'Live Game' }] });
		obs4.stop();
		p4.destroy();
	});

	it('batches multiple own-library completions into a single storage write', async () => {
		const mem = createMemoryStorage();
		const client = makeClient();
		const p = createQueryPersistence(client, { storage: mem.storage, debounceMs: 100 });
		await p.setOwner('user:alice');

		const steam = observe(client, {
			queryKey: ['steam', 'library', 's1'],
			queryFn: async () => ({ games: [{ appId: 1, name: 'S' }] }),
			meta: ownLibraryMeta('steam')
		});
		const epic = observe(client, {
			queryKey: ['epic', 'library', 'e1'],
			queryFn: async () => ({ synced: true, games: [{ appId: 2, name: 'E' }] }),
			meta: ownLibraryMeta('epic')
		});
		const gp = observe(client, {
			queryKey: ['gamepass'],
			queryFn: async () => ({ games: [{ appId: 3, name: 'G' }] }),
			meta: ownLibraryMeta('gamepass')
		});
		const second = observe(client, {
			queryKey: ['epic', 'second-library', 'acc-2', 1234],
			queryFn: async () => ({ games: [{ appId: 4, name: 'S2' }] }),
			meta: ownLibraryMeta('second-epic')
		});

		await flushMicrotasks();
		expect(mem.putCount).toBe(0);

		await vi.advanceTimersByTimeAsync(110);
		expect(mem.putCount).toBe(1);
		const stored = mem.data.get('user:alice') as PersistedOwnerRecord;
		expect(stored.entries.map((e) => e.scope).toSorted()).toEqual([
			'epic',
			'gamepass',
			'second-epic',
			'steam'
		]);

		steam.stop();
		epic.stop();
		gp.stop();
		second.stop();
		p.destroy();
	});
});
