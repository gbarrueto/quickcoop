import { and, count, eq, inArray } from 'drizzle-orm';
import type { ServerDeps } from '../deps';
import { chunk } from './chunk';
import {
	secondaryAccounts,
	secondarySteamGames,
	steamAccess,
	steamAccessFriends,
	steamAccessGames
} from './schema';

/** A game in a user's own Steam library. */
export type SteamAccessGame = { appId: number; name: string | null; playtimeMinutes: number };

/** What one read of a user's own Steam account returned. */
export type SteamAccessRead = {
	games: SteamAccessGame[];
	/** Null when this read could not include the friend list. */
	friendSteamIds: string[] | null;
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
	const existing =
		read.friendSteamIds === null
			? await db
					.select({ steamId: steamAccess.steamId, friendsReadAt: steamAccess.friendsReadAt })
					.from(steamAccess)
					.where(eq(steamAccess.userId, userId))
					.get()
			: undefined;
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

	await db.batch([
		db.delete(steamAccessGames).where(eq(steamAccessGames.userId, userId)),
		...(keepFriends
			? []
			: [db.delete(steamAccessFriends).where(eq(steamAccessFriends.userId, userId))]),
		db
			.insert(steamAccess)
			.values({ userId, steamId, friendsReadAt, syncedAt: now })
			.onConflictDoUpdate({
				target: steamAccess.userId,
				set: { steamId, friendsReadAt, syncedAt: now }
			}),
		...chunk(games).map((batch) => db.insert(steamAccessGames).values(batch)),
		...chunk(friends).map((batch) => db.insert(steamAccessFriends).values(batch))
	]);
}

export async function getSteamAccessSummary(deps: ServerDeps, userId: string) {
	await deps.ready();
	const [row, [games], [friends]] = await Promise.all([
		deps.db
			.select({
				steamId: steamAccess.steamId,
				friendsReadAt: steamAccess.friendsReadAt,
				syncedAt: steamAccess.syncedAt
			})
			.from(steamAccess)
			.where(eq(steamAccess.userId, userId))
			.get(),
		deps.db
			.select({ value: count() })
			.from(steamAccessGames)
			.where(eq(steamAccessGames.userId, userId)),
		deps.db
			.select({ value: count() })
			.from(steamAccessFriends)
			.where(eq(steamAccessFriends.userId, userId))
	]);
	if (!row) return null;
	return {
		steamId: row.steamId,
		gameCount: games.value,
		friendCount: row.friendsReadAt === null ? null : friends.value,
		syncedAt: row.syncedAt
	};
}

/** The saved games of a Steam account, or null when nobody saved a read of it. */
export async function getSavedSteamGames(
	deps: ServerDeps,
	steamId: string
): Promise<{ games: SteamAccessGame[]; syncedAt: number } | null> {
	await deps.ready();
	const rows = await deps.db
		.select({
			syncedAt: steamAccess.syncedAt,
			appId: steamAccessGames.appId,
			name: steamAccessGames.name,
			playtimeMinutes: steamAccessGames.playtimeMinutes
		})
		.from(steamAccess)
		.leftJoin(steamAccessGames, eq(steamAccessGames.userId, steamAccess.userId))
		.where(eq(steamAccess.steamId, steamId));
	if (rows.length === 0) return null;
	return {
		syncedAt: rows[0].syncedAt,
		games: rows
			.filter((r): r is typeof r & { appId: number } => r.appId !== null)
			.map(({ appId, name, playtimeMinutes }) => ({
				appId,
				name,
				playtimeMinutes: playtimeMinutes ?? 0
			}))
	};
}

/** Replaces the saved games of a second Steam account. */
export async function saveSecondarySteamGames(
	deps: ServerDeps,
	accountId: string,
	games: SteamAccessGame[]
): Promise<void> {
	await deps.ready();
	const db = deps.db;
	const now = Date.now();
	const rows = [...new Map(games.map((g) => [g.appId, { accountId, ...g }])).values()];
	await db.batch([
		db.delete(secondarySteamGames).where(eq(secondarySteamGames.accountId, accountId)),
		...chunk(rows).map((batch) => db.insert(secondarySteamGames).values(batch)),
		db
			.update(secondaryAccounts)
			.set({ steamReadAt: now, lastSyncedAt: now })
			.where(eq(secondaryAccounts.id, accountId))
	]);
}

/** The saved games of the user's second account `steamId`, or null when none were saved. */
export async function getSecondarySteamGames(
	deps: ServerDeps,
	userId: string,
	steamId: string
): Promise<{ games: SteamAccessGame[]; syncedAt: number } | null> {
	await deps.ready();
	const account = await deps.db
		.select({ id: secondaryAccounts.id, readAt: secondaryAccounts.steamReadAt })
		.from(secondaryAccounts)
		.where(
			and(
				eq(secondaryAccounts.userId, userId),
				eq(secondaryAccounts.provider, 'steam'),
				eq(secondaryAccounts.providerAccountId, steamId)
			)
		)
		.get();
	if (!account || account.readAt === null) return null;
	const games = await deps.db
		.select({
			appId: secondarySteamGames.appId,
			name: secondarySteamGames.name,
			playtimeMinutes: secondarySteamGames.playtimeMinutes
		})
		.from(secondarySteamGames)
		.where(eq(secondarySteamGames.accountId, account.id));
	return { games, syncedAt: account.readAt };
}

/** The saved friend list of a Steam account, or null when no saved read includes it. */
export async function getSavedSteamFriendIds(
	deps: ServerDeps,
	steamId: string
): Promise<string[] | null> {
	await deps.ready();
	const rows = await deps.db
		.select({
			friendsReadAt: steamAccess.friendsReadAt,
			friendSteamId: steamAccessFriends.friendSteamId
		})
		.from(steamAccess)
		.leftJoin(steamAccessFriends, eq(steamAccessFriends.userId, steamAccess.userId))
		.where(eq(steamAccess.steamId, steamId));
	if (rows.length === 0 || rows[0].friendsReadAt === null) return null;
	return rows.map((r) => r.friendSteamId).filter((id): id is string => id !== null);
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
