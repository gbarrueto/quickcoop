import { and, eq, inArray } from 'drizzle-orm';
import { gameMatchKey } from '$lib/domain/matching';
import type { ServerDeps } from '../deps';
import { chunk } from './chunk';
import { externalAccounts, games, hiddenGames, secondaryAccounts, user } from './schema';

const QUERY_CHUNK = 400;
const BATCH_CHUNK = 40;

/** Which games a library owner lets count as theirs. */
export type GameVisibility = {
	/** Whether games with sexual content count. */
	showAdult: boolean;
	/** `gameMatchKey` of the games the owner hid. */
	hiddenKeys: Set<string>;
};

const DEFAULT_GAME_VISIBILITY: GameVisibility = { showAdult: false, hiddenKeys: new Set() };

async function getSteamAccountVisibilities(
	deps: ServerDeps,
	accountIds: string[]
): Promise<Map<string, GameVisibility>> {
	const visibilities = new Map<string, GameVisibility>();
	const unique = [...new Set(accountIds)];
	if (unique.length === 0) return visibilities;
	await deps.ready();
	for (const batch of chunk(unique, QUERY_CHUNK)) {
		const [mainUsers, mainHidden, secUsers, secHidden] = await deps.db.batch([
			deps.db
				.select({ accountId: externalAccounts.providerAccountId, showAdult: user.showAdultGames })
				.from(externalAccounts)
				.innerJoin(user, eq(externalAccounts.userId, user.id))
				.where(
					and(
						eq(externalAccounts.provider, 'steam'),
						inArray(externalAccounts.providerAccountId, batch)
					)
				),
			deps.db
				.select({
					accountId: externalAccounts.providerAccountId,
					matchKey: hiddenGames.matchKey
				})
				.from(externalAccounts)
				.innerJoin(hiddenGames, eq(externalAccounts.userId, hiddenGames.userId))
				.where(
					and(
						eq(externalAccounts.provider, 'steam'),
						inArray(externalAccounts.providerAccountId, batch)
					)
				),
			deps.db
				.select({
					accountId: secondaryAccounts.providerAccountId,
					showAdult: user.showAdultGames
				})
				.from(secondaryAccounts)
				.innerJoin(user, eq(secondaryAccounts.userId, user.id))
				.where(
					and(
						eq(secondaryAccounts.provider, 'steam'),
						inArray(secondaryAccounts.providerAccountId, batch)
					)
				),
			deps.db
				.select({
					accountId: secondaryAccounts.providerAccountId,
					matchKey: hiddenGames.matchKey
				})
				.from(secondaryAccounts)
				.innerJoin(hiddenGames, eq(secondaryAccounts.userId, hiddenGames.userId))
				.where(
					and(
						eq(secondaryAccounts.provider, 'steam'),
						inArray(secondaryAccounts.providerAccountId, batch)
					)
				)
		]);
		for (const row of secUsers) {
			visibilities.set(row.accountId, { showAdult: row.showAdult, hiddenKeys: new Set() });
		}
		for (const row of secHidden) visibilities.get(row.accountId)?.hiddenKeys.add(row.matchKey);

		// A primary link wins over a secondary link if both ever exist for the same account id.
		const mainIds = new Set<string>();
		for (const row of mainUsers) {
			mainIds.add(row.accountId);
			visibilities.set(row.accountId, { showAdult: row.showAdult, hiddenKeys: new Set() });
		}
		for (const row of mainHidden) {
			if (mainIds.has(row.accountId)) {
				visibilities.get(row.accountId)?.hiddenKeys.add(row.matchKey);
			}
		}
	}
	return visibilities;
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
		const [settings, hidden] = await deps.db.batch([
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

/** The visibility settings of the QuickCoop user owning `steamId`, or the default if none. */
export async function getSteamAccountVisibility(
	deps: ServerDeps,
	steamId: string
): Promise<GameVisibility> {
	return (
		(await getSteamAccountVisibilities(deps, [steamId])).get(steamId) ?? DEFAULT_GAME_VISIBILITY
	);
}

function adultMatchKeyQuery(deps: ServerDeps, batch: string[]) {
	return deps.db
		.select({ normalizedName: games.normalizedName })
		.from(games)
		.where(and(inArray(games.normalizedName, batch), eq(games.isNsfw, true)));
}

/** The match keys, among `keys`, of catalog games with sexual content. */
async function adultMatchKeys(deps: ServerDeps, keys: string[]): Promise<Set<string>> {
	const unique = [...new Set(keys)].filter(Boolean);
	const adult = new Set<string>();
	if (unique.length === 0) return adult;
	await deps.ready();
	const chunks = chunk(unique, QUERY_CHUNK);
	if (chunks.length === 1) {
		for (const row of await adultMatchKeyQuery(deps, chunks[0])) adult.add(row.normalizedName);
		return adult;
	}
	for (const group of chunk(chunks, BATCH_CHUNK)) {
		const queries = group.map((batch) => adultMatchKeyQuery(deps, batch));
		const resultSets = await deps.db.batch(queries as [(typeof queries)[0], ...typeof queries]);
		for (const rows of resultSets) {
			for (const row of rows) adult.add(row.normalizedName);
		}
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
	if (list.length === 0) return [];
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
	if (list.length === 0) return [];
	if (!ownerUserId) return applyGameVisibility(deps, DEFAULT_GAME_VISIBILITY, list);

	const keyed = list.map((game) => ({ game, key: gameMatchKey(game) }));
	const uniqueKeys = [...new Set(keyed.map((entry) => entry.key))].filter(Boolean);
	if (uniqueKeys.length === 0) {
		return filterVisible(keyed, await getGameVisibility(deps, ownerUserId), new Set());
	}
	if (uniqueKeys.length <= QUERY_CHUNK) {
		await deps.ready();
		const [settings, hidden, adultRows] = await deps.db.batch([
			deps.db.select({ showAdult: user.showAdultGames }).from(user).where(eq(user.id, ownerUserId)),
			deps.db
				.select({ matchKey: hiddenGames.matchKey })
				.from(hiddenGames)
				.where(eq(hiddenGames.userId, ownerUserId)),
			adultMatchKeyQuery(deps, uniqueKeys)
		]);
		const visibility: GameVisibility = settings[0]
			? { showAdult: settings[0].showAdult, hiddenKeys: new Set(hidden.map((r) => r.matchKey)) }
			: DEFAULT_GAME_VISIBILITY;
		return filterVisible(keyed, visibility, new Set(adultRows.map((r) => r.normalizedName)));
	}

	const [visibility, adult] = await Promise.all([
		getGameVisibility(deps, ownerUserId),
		adultMatchKeys(deps, uniqueKeys)
	]);
	return filterVisible(keyed, visibility, adult);
}

/**
 * Applies to each Steam account's library the visibility of the user it belongs to, or the default
 * when it belongs to nobody on QuickCoop.
 */
export async function applyVisibilityBySteamAccount<T extends { name: string }>(
	deps: ServerDeps,
	libraries: Map<string, T[]>
): Promise<Map<string, T[]>> {
	const accountIds = [...libraries.keys()];
	if (accountIds.length === 0) return new Map();

	const keyed = new Map(
		[...libraries].map(([accountId, list]) => [
			accountId,
			list.map((game) => ({ game, key: gameMatchKey(game) }))
		])
	);
	const allKeys = [...keyed.values()].flatMap((list) => list.map((entry) => entry.key));
	const [visibilities, adult] = await Promise.all([
		getSteamAccountVisibilities(deps, accountIds),
		adultMatchKeys(deps, allKeys)
	]);

	const result = new Map<string, T[]>();
	for (const [accountId, list] of keyed) {
		const visibility = visibilities.get(accountId) ?? DEFAULT_GAME_VISIBILITY;
		result.set(accountId, filterVisible(list, visibility, adult));
	}
	return result;
}
