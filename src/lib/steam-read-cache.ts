import { openDB, type IDBPDatabase } from 'idb';
import { toGameTags } from '$lib/domain/game-tags';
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
	return steamId ? `steam:${steamId}` : null;
}

/** What one read with the player's own Steam access found. */
export type SavedSteamRead = {
	reader: string;
	readAt: number;
	games: GameCard[] | null;
	friends: SteamFriendListEntry[] | null;
	friendGames: Record<string, FriendLibraryRead['games']>;
};

let dbPromise: Promise<IDBPDatabase> | null = null;

function openDb(): Promise<IDBPDatabase> {
	dbPromise ??= openDB(DB_NAME, DB_VERSION, {
		upgrade(db) {
			if (db.objectStoreNames.contains('steamFriendGames')) {
				db.deleteObjectStore('steamFriendGames');
			}
			if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'reader' });
		}
	}).catch((err: unknown) => {
		dbPromise = null;
		throw err;
	});
	return dbPromise;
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
	await (await openDb()).put(STORE, saved);
}

/** The reader's last saved read, or null when there is none or this browser keeps no site data. */
export async function savedSteamRead(reader: string): Promise<SavedSteamRead | null> {
	if (typeof indexedDB === 'undefined') return null;
	try {
		const saved = (await (await openDb()).get(STORE, reader)) as SavedSteamRead | undefined;
		// Reads saved before QuickCoop had its own tags hold the labels of the stores.
		const games = saved?.games?.map((game) => ({ ...game, tags: toGameTags(game.tags) })) ?? null;
		return saved ? { ...saved, games } : null;
	} catch {
		return null;
	}
}

/** Forgets the saved read of one reader, or of every reader in this browser. */
export async function clearSteamReads(reader?: string): Promise<void> {
	if (typeof indexedDB === 'undefined') return;
	try {
		const db = await openDb();
		await (reader ? db.delete(STORE, reader) : db.clear(STORE));
	} catch {
		// Nothing was saved, or the browser does not keep site data.
	}
}
