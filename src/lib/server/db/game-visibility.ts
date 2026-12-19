import { and, eq, inArray } from 'drizzle-orm';
import { gameMatchKey } from '$lib/domain/matching';
import type { ServerDeps } from '../deps';
import { chunk } from './chunk';
import { externalAccounts, games, hiddenGames, secondaryAccounts, user } from './schema';

const QUERY_CHUNK = 400;

/** Which games a library owner lets count as theirs. */
export type GameVisibility = {
	/** Whether games with sexual content count. */
	showAdult: boolean;
	/** `gameMatchKey` of the games the owner hid. */
	hiddenKeys: Set<string>;
};

const DEFAULT_GAME_VISIBILITY: GameVisibility = { showAdult: false, hiddenKeys: new Set() };

async function ownersOfStoreAccounts(
	deps: ServerDeps,
	provider: 'steam' | 'epic',
	accountIds: string[]
): Promise<Map<string, string>> {
	const owners = new Map<string, string>();
	if (accountIds.length === 0) return owners;
	await deps.ready();
	for (const batch of chunk(accountIds, QUERY_CHUNK)) {
		const [main, additional] = await Promise.all([
			deps.db
				.select({ accountId: externalAccounts.providerAccountId, userId: externalAccounts.userId })
				.from(externalAccounts)
				.where(
					and(
						eq(externalAccounts.provider, provider),
						inArray(externalAccounts.providerAccountId, batch)
					)
				),
			deps.db
				.select({
					accountId: secondaryAccounts.providerAccountId,
					userId: secondaryAccounts.userId
				})
				.from(secondaryAccounts)
				.where(
					and(
						eq(secondaryAccounts.provider, provider),
						inArray(secondaryAccounts.providerAccountId, batch)
					)
				)
		]);
		for (const row of additional) owners.set(row.accountId, row.userId);
		for (const row of main) owners.set(row.accountId, row.userId);
	}
	return owners;
}

async function getGameVisibilities(
	deps: ServerDeps,
	userIds: string[]
): Promise<Map<string, GameVisibility>> {
	const visibilities = new Map<string, GameVisibility>();
	const unique = [...new Set(userIds)];
	if (unique.length === 0) return visibilities;
	await deps.ready();
	for (const batch of chunk(unique, QUERY_CHUNK)) {
		const [settings, hidden] = await Promise.all([
			deps.db
				.select({ id: user.id, showAdult: user.showAdultGames })
				.from(user)
				.where(inArray(user.id, batch)),
			deps.db
				.select({ userId: hiddenGames.userId, matchKey: hiddenGames.matchKey })
				.from(hiddenGames)
				.where(inArray(hiddenGames.userId, batch))
		]);
		for (const row of settings) {
			visibilities.set(row.id, { showAdult: row.showAdult, hiddenKeys: new Set() });
		}
		for (const row of hidden) visibilities.get(row.userId)?.hiddenKeys.add(row.matchKey);
	}
	return visibilities;
}

export async function getGameVisibility(
	deps: ServerDeps,
	userId: string | null
): Promise<GameVisibility> {
	if (!userId) return DEFAULT_GAME_VISIBILITY;
	return (await getGameVisibilities(deps, [userId])).get(userId) ?? DEFAULT_GAME_VISIBILITY;
}

/** The QuickCoop user a store account belongs to, as main or additional account; null if none. */
export async function ownerOfStoreAccount(
	deps: ServerDeps,
	provider: 'steam' | 'epic',
	accountId: string
): Promise<string | null> {
	return (await ownersOfStoreAccounts(deps, provider, [accountId])).get(accountId) ?? null;
}

/** The match keys, among `keys`, of catalog games with sexual content. */
async function adultMatchKeys(deps: ServerDeps, keys: string[]): Promise<Set<string>> {
	const unique = [...new Set(keys)].filter(Boolean);
	const adult = new Set<string>();
	if (unique.length === 0) return adult;
	await deps.ready();
	for (const batch of chunk(unique, QUERY_CHUNK)) {
		const rows = await deps.db
			.select({ normalizedName: games.normalizedName })
			.from(games)
			.where(and(inArray(games.normalizedName, batch), eq(games.isNsfw, true)));
		for (const row of rows) adult.add(row.normalizedName);
	}
	return adult;
}

function filterVisible<T>(
	keyed: Array<{ game: T; key: string }>,
	visibility: GameVisibility,
	adult: Set<string>
): T[] {
	return keyed
		.filter(
			({ key }) => !visibility.hiddenKeys.has(key) && (visibility.showAdult || !adult.has(key))
		)
		.map(({ game }) => game);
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
	return filterVisible(keyed, visibility, adult);
}

/** Applies the visibility of the user who owns `list`, or the default when nobody does. */
export async function applyOwnerVisibility<T extends { name: string }>(
	deps: ServerDeps,
	ownerUserId: string | null,
	list: T[]
): Promise<T[]> {
	return applyGameVisibility(deps, await getGameVisibility(deps, ownerUserId), list);
}

/**
 * Applies to each store account's library the visibility of the user it belongs to, or the default
 * when it belongs to nobody on QuickCoop.
 */
export async function applyVisibilityByAccount<T extends { name: string }>(
	deps: ServerDeps,
	provider: 'steam' | 'epic',
	libraries: Map<string, T[]>
): Promise<Map<string, T[]>> {
	const accountIds = [...libraries.keys()];
	if (accountIds.length === 0) return new Map();

	const owners = await ownersOfStoreAccounts(deps, provider, accountIds);
	const visibilities = await getGameVisibilities(deps, [...owners.values()]);

	const keyed = new Map(
		[...libraries].map(([accountId, list]) => [
			accountId,
			list.map((game) => ({ game, key: gameMatchKey(game) }))
		])
	);
	const adult = await adultMatchKeys(
		deps,
		[...keyed.values()].flatMap((list) => list.map((entry) => entry.key))
	);

	const result = new Map<string, T[]>();
	for (const [accountId, list] of keyed) {
		const owner = owners.get(accountId);
		const visibility = (owner && visibilities.get(owner)) || DEFAULT_GAME_VISIBILITY;
		result.set(accountId, filterVisible(list, visibility, adult));
	}
	return result;
}

export async function listHiddenGames(deps: ServerDeps, userId: string) {
	await deps.ready();
	const rows = await deps.db.select().from(hiddenGames).where(eq(hiddenGames.userId, userId));
	return rows
		.map((row) => ({ matchKey: row.matchKey, name: row.name, hiddenAt: row.createdAt }))
		.toSorted((a, b) => a.name.localeCompare(b.name));
}

/** Hides the game named `name` from every library of the user; hiding it again does nothing. */
export async function hideGame(deps: ServerDeps, userId: string, name: string) {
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
