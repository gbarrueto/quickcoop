import type { ServerDeps } from '../deps';
import { and, asc, eq, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { MAX_SECONDARY_ACCOUNTS, STORES, type AccountStore } from '$lib/platforms';
import { safeParse } from './catalog';
import {
	externalAccounts,
	gameListings,
	games,
	secondaryAccountGames,
	secondaryAccounts
} from './schema';

export type SecondaryAccount = {
	id: string;
	provider: AccountStore;
	accountId: string;
	displayName: string | null;
	lastSyncedAt: number;
};

export type SecondaryAccountProblem = 'main-account' | 'taken' | 'limit';

/** Why a store account can't be added as a second account. */
export class SecondaryAccountError extends Error {
	readonly provider: AccountStore;
	readonly code: 'second_main_account' | 'second_taken' | 'second_limit';
	readonly params: { store: string; max?: number };

	constructor(
		readonly problem: SecondaryAccountProblem,
		provider: AccountStore
	) {
		const store = STORES[provider].name;
		super(
			problem === 'main-account'
				? `This is your main ${store} account. Sign in to ${store} with the other account and try again.`
				: problem === 'taken'
					? `This ${store} account is already linked to another QuickCoop user.`
					: `You can add up to ${MAX_SECONDARY_ACCOUNTS} additional ${store} accounts.`
		);
		this.name = 'SecondaryAccountError';
		this.provider = provider;
		this.code =
			problem === 'main-account'
				? 'second_main_account'
				: problem === 'taken'
					? 'second_taken'
					: 'second_limit';
		this.params = problem === 'limit' ? { store, max: MAX_SECONDARY_ACCOUNTS } : { store };
	}
}

function toSecondaryAccount(row: typeof secondaryAccounts.$inferSelect): SecondaryAccount {
	return {
		id: row.id,
		provider: row.provider as AccountStore,
		accountId: row.providerAccountId,
		displayName: row.displayName,
		lastSyncedAt: row.lastSyncedAt
	};
}

/** A user's second accounts, oldest first, of one store or of all. */
export async function listSecondaryAccounts(
	deps: ServerDeps,
	userId: string,
	provider?: AccountStore
): Promise<SecondaryAccount[]> {
	await deps.ready();
	const rows = await deps.db
		.select()
		.from(secondaryAccounts)
		.where(
			provider
				? and(eq(secondaryAccounts.userId, userId), eq(secondaryAccounts.provider, provider))
				: eq(secondaryAccounts.userId, userId)
		)
		// Accounts added in the same millisecond keep the order they were added in.
		.orderBy(asc(secondaryAccounts.createdAt), sql`rowid`);
	return rows.map(toSecondaryAccount);
}

/**
 * Adds a store account as one of the user's second accounts, or refreshes it when they already
 * added it. Throws `SecondaryAccountError` when it is anyone's main account, another user's
 * second account, or the user already has the most second accounts for that store.
 */
export async function saveSecondaryAccount(
	deps: ServerDeps,
	userId: string,
	provider: AccountStore,
	providerAccountId: string,
	displayName: string | null,
	syncedAt = Date.now()
): Promise<SecondaryAccount> {
	await deps.ready();
	const db = deps.db;
	const main = await db
		.select({ userId: externalAccounts.userId })
		.from(externalAccounts)
		.where(
			and(
				eq(externalAccounts.provider, provider),
				eq(externalAccounts.providerAccountId, providerAccountId)
			)
		)
		.get();
	if (main) {
		throw new SecondaryAccountError(main.userId === userId ? 'main-account' : 'taken', provider);
	}

	const existing = await db
		.select()
		.from(secondaryAccounts)
		.where(
			and(
				eq(secondaryAccounts.provider, provider),
				eq(secondaryAccounts.providerAccountId, providerAccountId)
			)
		)
		.get();
	if (existing && existing.userId !== userId) throw new SecondaryAccountError('taken', provider);
	if (existing) {
		await db
			.update(secondaryAccounts)
			.set({ displayName: displayName ?? existing.displayName, lastSyncedAt: syncedAt })
			.where(eq(secondaryAccounts.id, existing.id));
		return toSecondaryAccount({
			...existing,
			displayName: displayName ?? existing.displayName,
			lastSyncedAt: syncedAt
		});
	}

	const current = await listSecondaryAccounts(deps, userId, provider);
	if (current.length >= MAX_SECONDARY_ACCOUNTS) {
		throw new SecondaryAccountError('limit', provider);
	}

	const row = {
		id: randomUUID(),
		userId,
		provider,
		providerAccountId,
		displayName,
		lastSyncedAt: syncedAt,
		createdAt: syncedAt
	};
	try {
		await db.insert(secondaryAccounts).values(row);
	} catch (err) {
		// Someone added the same account at the same moment; the unique index kept one.
		if (/unique constraint|secondary_accounts_provider_id_uidx/i.test(String(err))) {
			throw new SecondaryAccountError('taken', provider);
		}
		throw err;
	}
	return toSecondaryAccount(row);
}

/** Removes one of the user's second accounts and its games. False when it isn't theirs. */
export async function deleteSecondaryAccount(
	deps: ServerDeps,
	userId: string,
	id: string
): Promise<boolean> {
	await deps.ready();
	const removed = await deps.db
		.delete(secondaryAccounts)
		.where(and(eq(secondaryAccounts.id, id), eq(secondaryAccounts.userId, userId)))
		.returning({ id: secondaryAccounts.id });
	return removed.length > 0;
}

/** Replaces the games read from a second Epic account. */
export async function replaceSecondaryAccountGames(
	deps: ServerDeps,
	accountId: string,
	listingIds: string[]
): Promise<void> {
	await deps.ready();
	const unique = [...new Set(listingIds)];
	const statements: Array<{ sql: string; args: string[] }> = [
		{ sql: 'DELETE FROM secondary_account_games WHERE account_id = ?', args: [accountId] }
	];
	for (const listingId of unique) {
		statements.push({
			sql: 'INSERT INTO secondary_account_games (account_id, listing_id) VALUES (?, ?)',
			args: [accountId, listingId]
		});
	}
	// One batch, so the account never shows half its games.
	await deps.client.batch(statements, 'write');
}

/** The games kept for a second Epic account, with what is needed to tell games from add-ons. */
export async function getSecondaryAccountGames(deps: ServerDeps, accountId: string) {
	await deps.ready();
	const rows = await deps.db
		.select({
			storeGameId: gameListings.storeGameId,
			title: gameListings.title,
			parentListingId: gameListings.parentListingId,
			kind: games.kind,
			providerMetaJson: gameListings.providerMetaJson
		})
		.from(secondaryAccountGames)
		.innerJoin(gameListings, eq(secondaryAccountGames.listingId, gameListings.id))
		.innerJoin(games, eq(gameListings.gameId, games.id))
		.where(eq(secondaryAccountGames.accountId, accountId));
	return rows.map((row) => ({
		storeGameId: row.storeGameId,
		title: row.title,
		parentListingId: row.parentListingId,
		kind: row.kind,
		providerMeta: safeParse<Record<string, unknown>>(row.providerMetaJson, {})
	}));
}
