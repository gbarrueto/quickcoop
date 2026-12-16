import type { FriendLibraryRead } from '$lib/api-client';

const DB_NAME = 'quickcoop';
const DB_VERSION = 1;
const STORE = 'steamFriendGames';

/** The friends' games one player read with their Steam access, in this browser only. */
export type SavedFriendGames = {
	userId: string;
	readAt: number;
	/** By friend SteamID. */
	friends: Record<string, FriendLibraryRead['games']>;
};

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
	dbPromise ??= new Promise<IDBDatabase>((resolve, reject) => {
		const request = indexedDB.open(DB_NAME, DB_VERSION);
		request.addEventListener('upgradeneeded', () => {
			if (!request.result.objectStoreNames.contains(STORE)) {
				request.result.createObjectStore(STORE, { keyPath: 'userId' });
			}
		});
		request.addEventListener('success', () => resolve(request.result));
		request.addEventListener('error', () =>
			reject(request.error ?? new Error('IndexedDB did not open'))
		);
	}).catch((err: unknown) => {
		dbPromise = null;
		throw err;
	});
	return dbPromise;
}

async function run<T>(
	mode: IDBTransactionMode,
	action: (store: IDBObjectStore) => IDBRequest<T>
): Promise<T> {
	const db = await openDb();
	return new Promise<T>((resolve, reject) => {
		const request = action(db.transaction(STORE, mode).objectStore(STORE));
		request.addEventListener('success', () => resolve(request.result));
		request.addEventListener('error', () =>
			reject(request.error ?? new Error('IndexedDB request failed'))
		);
	});
}

/** Replaces what the player's last read saved. */
export async function saveFriendGames(
	userId: string,
	libraries: FriendLibraryRead[],
	readAt = Date.now()
): Promise<void> {
	const saved: SavedFriendGames = {
		userId,
		readAt,
		friends: Object.fromEntries(libraries.map((friend) => [friend.steamId, friend.games]))
	};
	await run('readwrite', (store) => store.put(saved));
}

/** One friend's saved games with the time of the read, or null when that read did not include them. */
export async function savedFriendGames(
	userId: string,
	friendSteamId: string
): Promise<{ games: FriendLibraryRead['games']; readAt: number } | null> {
	if (typeof indexedDB === 'undefined') return null;
	try {
		const saved = (await run('readonly', (store) => store.get(userId))) as
			| SavedFriendGames
			| undefined;
		const games = saved?.friends[friendSteamId];
		return saved && games ? { games, readAt: saved.readAt } : null;
	} catch {
		return null;
	}
}

/** The SteamIDs of the friends whose games the player's last read saved. */
export async function savedFriendIds(userId: string): Promise<string[]> {
	if (typeof indexedDB === 'undefined') return [];
	try {
		const saved = (await run('readonly', (store) => store.get(userId))) as
			| SavedFriendGames
			| undefined;
		return saved ? Object.keys(saved.friends) : [];
	} catch {
		return [];
	}
}

/** Forgets the saved friends' games of one player, or of every player in this browser. */
export async function clearFriendGames(userId?: string): Promise<void> {
	if (typeof indexedDB === 'undefined') return;
	try {
		await run('readwrite', (store) => (userId ? store.delete(userId) : store.clear()));
	} catch {
		// Nothing was saved, or the browser does not keep site data.
	}
}
