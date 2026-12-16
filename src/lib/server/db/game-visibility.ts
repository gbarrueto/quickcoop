import { and, eq, inArray } from 'drizzle-orm';
import { gameMatchKey } from '$lib/domain/matching';
import type { ServerDeps } from '../deps';
import { externalAccounts, games, hiddenGames, secondaryAccounts, user } from './schema';

const QUERY_CHUNK = 400;

/** Which games a library owner lets count as theirs. */
export type GameVisibility = {
	/** Whether games with sexual content count. */
	showAdult: boolean;
	/** `gameMatchKey` of the games the owner hid. */
	hiddenKeys: Set<string>;
};

/** The visibility of a library whose owner is not on QuickCoop, or has not chosen. */
export const DEFAULT_GAME_VISIBILITY: GameVisibility = { showAdult: false, hiddenKeys: new Set() };

/** A game the player hid, for the list where they show it again. */
export type HiddenGame = { matchKey: string; name: string; hiddenAt: number };

export async function getGameVisibility(
	deps: ServerDeps,
	userId: string | null
): Promise<GameVisibility> {
	if (!userId) return DEFAULT_GAME_VISIBILITY;
	await deps.ready();
	const [owner, hidden] = await Promise.all([
		deps.db.select({ showAdult: user.showAdultGames }).from(user).where(eq(user.id, userId)).get(),
		deps.db
			.select({ matchKey: hiddenGames.matchKey })
			.from(hiddenGames)
			.where(eq(hiddenGames.userId, userId))
	]);
	return {
		showAdult: owner?.showAdult ?? false,
		hiddenKeys: new Set(hidden.map((row) => row.matchKey))
	};
}

/** The QuickCoop user a store account belongs to, as main or additional account; null if none. */
export async function ownerOfStoreAccount(
	deps: ServerDeps,
	provider: 'steam' | 'epic',
	accountId: string
): Promise<string | null> {
	await deps.ready();
	const [main, additional] = await Promise.all([
		deps.db
			.select({ userId: externalAccounts.userId })
			.from(externalAccounts)
			.where(
				and(
					eq(externalAccounts.provider, provider),
					eq(externalAccounts.providerAccountId, accountId)
				)
			)
			.get(),
		deps.db
			.select({ userId: secondaryAccounts.userId })
			.from(secondaryAccounts)
			.where(
				and(
					eq(secondaryAccounts.provider, provider),
					eq(secondaryAccounts.providerAccountId, accountId)
				)
			)
			.get()
	]);
	return main?.userId ?? additional?.userId ?? null;
}

/** The match keys, among `keys`, of catalog games with sexual content. */
async function adultMatchKeys(deps: ServerDeps, keys: string[]): Promise<Set<string>> {
	const unique = [...new Set(keys)].filter(Boolean);
	const adult = new Set<string>();
	if (unique.length === 0) return adult;
	await deps.ready();
	for (let i = 0; i < unique.length; i += QUERY_CHUNK) {
		const rows = await deps.db
			.select({ normalizedName: games.normalizedName })
			.from(games)
			.where(
				and(inArray(games.normalizedName, unique.slice(i, i + QUERY_CHUNK)), eq(games.isNsfw, true))
			);
		for (const row of rows) adult.add(row.normalizedName);
	}
	return adult;
}

/** `list` without the games its owner hid and, unless they show them, games with sexual content. */
export async function applyGameVisibility<T extends { name: string }>(
	deps: ServerDeps,
	visibility: GameVisibility,
	list: T[]
): Promise<T[]> {
	const keyed = list.map((game) => ({ game, key: gameMatchKey(game) }));
	const adult = visibility.showAdult
		? new Set<string>()
		: await adultMatchKeys(
				deps,
				keyed.map((entry) => entry.key)
			);
	return keyed
		.filter(({ key }) => !visibility.hiddenKeys.has(key) && !adult.has(key))
		.map(({ game }) => game);
}

/** Applies the visibility of the user who owns `list`, or the default when nobody does. */
export async function applyOwnerVisibility<T extends { name: string }>(
	deps: ServerDeps,
	ownerUserId: string | null,
	list: T[]
): Promise<T[]> {
	return applyGameVisibility(deps, await getGameVisibility(deps, ownerUserId), list);
}

export async function listHiddenGames(deps: ServerDeps, userId: string): Promise<HiddenGame[]> {
	await deps.ready();
	const rows = await deps.db.select().from(hiddenGames).where(eq(hiddenGames.userId, userId));
	return rows
		.map((row) => ({ matchKey: row.matchKey, name: row.name, hiddenAt: row.createdAt }))
		.toSorted((a, b) => a.name.localeCompare(b.name));
}

/** Hides the game named `name` from every library of the user; hiding it again does nothing. */
export async function hideGame(
	deps: ServerDeps,
	userId: string,
	name: string
): Promise<HiddenGame> {
	await deps.ready();
	const matchKey = gameMatchKey({ name });
	const hiddenAt = Date.now();
	await deps.db
		.insert(hiddenGames)
		.values({ userId, matchKey, name: name.trim(), createdAt: hiddenAt })
		.onConflictDoNothing();
	return { matchKey, name: name.trim(), hiddenAt };
}

export async function showHiddenGame(
	deps: ServerDeps,
	userId: string,
	matchKey: string
): Promise<void> {
	await deps.ready();
	await deps.db
		.delete(hiddenGames)
		.where(and(eq(hiddenGames.userId, userId), eq(hiddenGames.matchKey, matchKey)));
}

export async function setShowAdultGames(
	deps: ServerDeps,
	userId: string,
	show: boolean
): Promise<void> {
	await deps.ready();
	await deps.db.update(user).set({ showAdultGames: show }).where(eq(user.id, userId));
}
