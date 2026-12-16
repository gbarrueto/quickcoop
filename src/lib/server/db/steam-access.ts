import { eq, inArray } from 'drizzle-orm';
import type { ServerDeps } from '../deps';
import { steamAccess, steamAccessFriends, steamAccessGames } from './schema';

const INSERT_CHUNK = 200;

/** A game in a user's own Steam library. */
export type SteamAccessGame = { appId: number; name: string | null; playtimeMinutes: number };

/** What one read of a user's own Steam account returned. */
export type SteamAccessRead = {
	games: SteamAccessGame[];
	/** Null when this read could not include the friend list. */
	friendSteamIds: string[] | null;
};

/** A user's last saved read, without the lists. */
export type SteamAccessSummary = {
	steamId: string;
	gameCount: number;
	/** Null when the friend list was never read. */
	friendCount: number | null;
	syncedAt: number;
};

/**
 * Replaces the user's saved read. A read without the friend list keeps the friends saved by an
 * earlier read.
 */
export async function saveSteamAccess(
	deps: ServerDeps,
	userId: string,
	steamId: string,
	read: SteamAccessRead
): Promise<void> {
	await deps.ready();
	const db = deps.db;
	const now = Date.now();
	const existing = await db
		.select({ steamId: steamAccess.steamId, friendsReadAt: steamAccess.friendsReadAt })
		.from(steamAccess)
		.where(eq(steamAccess.userId, userId))
		.get();
	// Friends read for another Steam account do not belong to this one.
	const keepFriends = read.friendSteamIds === null && existing?.steamId === steamId;
	const friendsReadAt = read.friendSteamIds ? now : keepFriends ? existing.friendsReadAt : null;

	const games = [...new Map(read.games.map((g) => [g.appId, g])).values()].map((g) => ({
		userId,
		appId: g.appId,
		name: g.name,
		playtimeMinutes: g.playtimeMinutes
	}));
	const friends = [...new Set(read.friendSteamIds ?? [])].map((friendSteamId) => ({
		userId,
		friendSteamId
	}));
	const inserts = [];
	for (let i = 0; i < games.length; i += INSERT_CHUNK) {
		inserts.push(db.insert(steamAccessGames).values(games.slice(i, i + INSERT_CHUNK)));
	}
	for (let i = 0; i < friends.length; i += INSERT_CHUNK) {
		inserts.push(db.insert(steamAccessFriends).values(friends.slice(i, i + INSERT_CHUNK)));
	}

	await db.batch([
		db.delete(steamAccessGames).where(eq(steamAccessGames.userId, userId)),
		...(keepFriends
			? []
			: [db.delete(steamAccessFriends).where(eq(steamAccessFriends.userId, userId))]),
		existing
			? db
					.update(steamAccess)
					.set({ steamId, friendsReadAt, syncedAt: now })
					.where(eq(steamAccess.userId, userId))
			: db.insert(steamAccess).values({ userId, steamId, friendsReadAt, syncedAt: now }),
		...inserts
	]);
}

export async function getSteamAccessSummary(
	deps: ServerDeps,
	userId: string
): Promise<SteamAccessSummary | null> {
	await deps.ready();
	const row = await deps.db.select().from(steamAccess).where(eq(steamAccess.userId, userId)).get();
	if (!row) return null;
	const [games, friends] = await Promise.all([
		deps.db
			.select({ appId: steamAccessGames.appId })
			.from(steamAccessGames)
			.where(eq(steamAccessGames.userId, userId))
			.all(),
		deps.db
			.select({ id: steamAccessFriends.friendSteamId })
			.from(steamAccessFriends)
			.where(eq(steamAccessFriends.userId, userId))
			.all()
	]);
	return {
		steamId: row.steamId,
		gameCount: games.length,
		friendCount: row.friendsReadAt === null ? null : friends.length,
		syncedAt: row.syncedAt
	};
}

/** The saved games of a Steam account, or null when nobody saved a read of it. */
export async function getSavedSteamGames(
	deps: ServerDeps,
	steamId: string
): Promise<{ games: SteamAccessGame[]; syncedAt: number } | null> {
	await deps.ready();
	const row = await deps.db
		.select({ userId: steamAccess.userId, syncedAt: steamAccess.syncedAt })
		.from(steamAccess)
		.where(eq(steamAccess.steamId, steamId))
		.get();
	if (!row) return null;
	const games = await deps.db
		.select({
			appId: steamAccessGames.appId,
			name: steamAccessGames.name,
			playtimeMinutes: steamAccessGames.playtimeMinutes
		})
		.from(steamAccessGames)
		.where(eq(steamAccessGames.userId, row.userId))
		.all();
	return { games, syncedAt: row.syncedAt };
}

/** The saved friend list of a Steam account, or null when no saved read includes it. */
export async function getSavedSteamFriendIds(
	deps: ServerDeps,
	steamId: string
): Promise<string[] | null> {
	await deps.ready();
	const row = await deps.db
		.select({ userId: steamAccess.userId, friendsReadAt: steamAccess.friendsReadAt })
		.from(steamAccess)
		.where(eq(steamAccess.steamId, steamId))
		.get();
	if (!row || row.friendsReadAt === null) return null;
	const friends = await deps.db
		.select({ id: steamAccessFriends.friendSteamId })
		.from(steamAccessFriends)
		.where(eq(steamAccessFriends.userId, row.userId))
		.all();
	return friends.map((f) => f.id);
}

/** Of `steamIds`, the ones with saved games. */
export async function steamIdsWithSavedGames(
	deps: ServerDeps,
	steamIds: string[]
): Promise<Set<string>> {
	if (steamIds.length === 0) return new Set();
	await deps.ready();
	const rows = await deps.db
		.select({ steamId: steamAccess.steamId })
		.from(steamAccess)
		.where(inArray(steamAccess.steamId, steamIds))
		.all();
	return new Set(rows.map((r) => r.steamId));
}

export async function deleteSteamAccess(deps: ServerDeps, userId: string): Promise<void> {
	await deps.ready();
	await deps.db.batch([
		deps.db.delete(steamAccessGames).where(eq(steamAccessGames.userId, userId)),
		deps.db.delete(steamAccessFriends).where(eq(steamAccessFriends.userId, userId)),
		deps.db.delete(steamAccess).where(eq(steamAccess.userId, userId))
	]);
}
