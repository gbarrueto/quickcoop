import type { SteamFriendListEntry, FriendLibraryRead } from '$lib/api-client';
import type { GameCard } from '$lib/types';

const DB_NAME = 'quickcoop';
const DB_VERSION = 2;
const STORE = 'steamReads';

/**
 * Who a saved read belongs to: the signed-in QuickCoop user, or else the Steam account this
 * browser signed in to. Null when there is neither.
 */
export function steamReader(userId: string | null, steamId: string | null): string | null {
	if (userId) return `user:${userId}`;
	return steamId ? steamAccountReader(steamId) : null;
}

/** The reader of a player without a QuickCoop account, by the Steam account they signed in to. */
export function steamAccountReader(steamId: string): string {
	return `steam:${steamId}`;
}

/** What one read with the player's own Steam access found, in this browser only. */
export type SavedSteamRead = {
	reader: string;
	readAt: number;
	/** The player's own games; null when the server keeps them (signed-in players). */
	games: GameCard[] | null;
	/** The player's Steam friends; null when the server keeps them or the read did not include them. */
	friends: SteamFriendListEntry[] | null;
	/** By friend SteamID. */
	friendGames: Record<string, FriendLibraryRead['games']>;
};

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
	dbPromise ??= new Promise<IDBDatabase>((resolve, reject) => {
		const request = indexedDB.open(DB_NAME, DB_VERSION);
		request.addEventListener('upgradeneeded', () => {
			const db = request.result;
			// Version 1 kept only friends' games under another key; a new read brings them back.
			if (db.objectStoreNames.contains('steamFriendGames'))
				db.deleteObjectStore('steamFriendGames');
			if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'reader' });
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

/** Replaces the reader's last saved read. */
export async function saveSteamRead(
	reader: string,
	read: {
		games: GameCard[] | null;
		friends: SteamFriendListEntry[] | null;
		friendLibraries: FriendLibraryRead[];
	},
	readAt = Date.now()
): Promise<void> {
	const saved: SavedSteamRead = {
		reader,
		readAt,
		games: read.games,
		friends: read.friends,
		friendGames: Object.fromEntries(read.friendLibraries.map((f) => [f.steamId, f.games]))
	};
	await run('readwrite', (store) => store.put(saved));
}

/** The reader's last saved read, or null when there is none or this browser keeps no site data. */
export async function savedSteamRead(reader: string): Promise<SavedSteamRead | null> {
	if (typeof indexedDB === 'undefined') return null;
	try {
		const saved = (await run('readonly', (store) => store.get(reader))) as
			| SavedSteamRead
			| undefined;
		return saved ?? null;
	} catch {
		return null;
	}
}

/** One friend's saved games with the time of the read, or null when that read did not include them. */
export async function savedFriendGames(
	reader: string,
	friendSteamId: string
): Promise<{ games: FriendLibraryRead['games']; readAt: number } | null> {
	const saved = await savedSteamRead(reader);
	const games = saved?.friendGames[friendSteamId];
	return saved && games ? { games, readAt: saved.readAt } : null;
}

/** The SteamIDs of the friends whose games the reader's last read saved. */
export async function savedFriendIds(reader: string): Promise<string[]> {
	const saved = await savedSteamRead(reader);
	return saved ? Object.keys(saved.friendGames) : [];
}

/** Forgets the saved read of one reader, or of every reader in this browser. */
export async function clearSteamReads(reader?: string): Promise<void> {
	if (typeof indexedDB === 'undefined') return;
	try {
		await run('readwrite', (store) => (reader ? store.delete(reader) : store.clear()));
	} catch {
		// Nothing was saved, or the browser does not keep site data.
	}
}
