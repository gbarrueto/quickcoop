import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { MAX_SECONDARY_ACCOUNTS, STORES, type AccountStore } from '$lib/platforms';
import type { ServerDeps } from '../deps';
import { DomainError } from '../errors';
import { safeParse } from './catalog';
import { isUniqueConstraintError } from './chunk';
import { externalAccounts, gameListings, secondaryAccounts, userGames } from './schema';

export type EpicFriend = {
	accountId: string;
	displayName: string;
};

export type SecondaryAccount = {
	id: string;
	store: AccountStore;
	accountId: string;
	displayName: string | null;
	lastSyncedAt: number;
	/** When its Steam games were saved with its own session; null when they never were. */
	steamReadAt: number | null;
};

function duplicateLinkError(provider: AccountStore, ownSecondAccount = false): DomainError {
	const store = STORES[provider].name;
	return new DomainError(
		409,
		ownSecondAccount ? 'account_duplicate_own_second' : 'account_duplicate_other',
		ownSecondAccount
			? `This ${store} account is one of your additional accounts. Remove it there first.`
			: `This ${store} account is already linked to another user.`,
		{ store }
	);
}

function secondaryAccountError(
	problem: 'main-account' | 'taken' | 'limit',
	provider: AccountStore
): DomainError {
	const store = STORES[provider].name;
	if (problem === 'main-account') {
		return new DomainError(
			409,
			'second_main_account',
			`This is your main ${store} account. Sign in to ${store} with the other account and try again.`,
			{ store }
		);
	}
	if (problem === 'taken') {
		return new DomainError(
			409,
			'second_taken',
			`This ${store} account is already linked to another QuickCoop user.`,
			{ store }
		);
	}
	return new DomainError(
		403,
		'second_limit',
		`You can add up to ${MAX_SECONDARY_ACCOUNTS} additional ${store} accounts.`,
		{ store, max: MAX_SECONDARY_ACCOUNTS }
	);
}

type ExternalAccountRow = typeof externalAccounts.$inferSelect;
type ExternalAccountFields = Partial<Pick<ExternalAccountRow, 'displayName' | 'friendsJson'>>;

function getUserExternalAccount(deps: ServerDeps, userId: string, provider: AccountStore) {
	return deps.db
		.select()
		.from(externalAccounts)
		.where(and(eq(externalAccounts.userId, userId), eq(externalAccounts.provider, provider)))
		.get();
}

async function findAccountOwners(
	deps: ServerDeps,
	provider: AccountStore,
	providerAccountId: string
) {
	const [main, secondary] = await Promise.all([
		deps.db
			.select()
			.from(externalAccounts)
			.where(
				and(
					eq(externalAccounts.provider, provider),
					eq(externalAccounts.providerAccountId, providerAccountId)
				)
			)
			.get(),
		deps.db
			.select()
			.from(secondaryAccounts)
			.where(
				and(
					eq(secondaryAccounts.provider, provider),
					eq(secondaryAccounts.providerAccountId, providerAccountId)
				)
			)
			.get()
	]);
	return { main, secondary };
}

/** The store account a user linked, or null. */
export async function getLinkedAccountId(
	deps: ServerDeps,
	userId: string,
	provider: AccountStore
): Promise<string | null> {
	await deps.ready();
	return (await getUserExternalAccount(deps, userId, provider))?.providerAccountId ?? null;
}

/** Throws when another QuickCoop user holds this store account or the caller already added it as secondary. */
export async function assertExternalAccountAvailable(
	deps: ServerDeps,
	userId: string,
	provider: AccountStore,
	providerAccountId: string
): Promise<Awaited<ReturnType<typeof findAccountOwners>>> {
	await deps.ready();
	const owners = await findAccountOwners(deps, provider, providerAccountId);
	if (owners.main && owners.main.userId !== userId) throw duplicateLinkError(provider);
	if (owners.secondary) throw duplicateLinkError(provider, owners.secondary.userId === userId);
	return owners;
}

/**
 * Links a store account to the user, replacing their previous account for that store.
 * Throws a 409 `DomainError` when another user holds it or it is a secondary account, including
 * when two users link it at the same time and the unique index rejects the second write.
 */
export async function saveExternalAccount(
	deps: ServerDeps,
	userId: string,
	provider: AccountStore,
	providerAccountId: string,
	fields: ExternalAccountFields | ((forUser?: ExternalAccountRow) => ExternalAccountFields) = {},
	syncedAt = Date.now()
): Promise<string> {
	const [{ main }, forUser] = await Promise.all([
		assertExternalAccountAvailable(deps, userId, provider, providerAccountId),
		getUserExternalAccount(deps, userId, provider)
	]);

	const resolvedFields = typeof fields === 'function' ? fields(forUser) : fields;
	const id = main?.id ?? forUser?.id ?? randomUUID();
	try {
		await deps.db
			.insert(externalAccounts)
			.values({
				id,
				userId,
				provider,
				providerAccountId,
				...resolvedFields,
				lastSyncedAt: syncedAt,
				createdAt: syncedAt
			})
			.onConflictDoUpdate({
				target: [externalAccounts.userId, externalAccounts.provider],
				set: { providerAccountId, ...resolvedFields, lastSyncedAt: syncedAt }
			});
	} catch (err) {
		if (isUniqueConstraintError(err, 'ext_accounts_provider_id_uidx')) {
			throw duplicateLinkError(provider);
		}
		throw err;
	}
	return id;
}

/** Keeps prior Epic friends and display name when a fresh friends read fails for the same account. */
export function mergeEpicSnapshot(
	prev: {
		accountId: string;
		displayName: string | null;
		friends: EpicFriend[] | null;
		friendsSynced: boolean;
	} | null,
	next: {
		accountId: string;
		displayName: string | null;
		friends: EpicFriend[];
		friendsSynced: boolean;
	}
) {
	const sameAccount = prev?.accountId === next.accountId;
	return {
		displayName: next.displayName ?? (sameAccount ? (prev?.displayName ?? null) : null),
		friends: next.friendsSynced ? next.friends : sameAccount ? (prev?.friends ?? null) : null,
		friendsSynced: next.friendsSynced || Boolean(sameAccount && prev?.friendsSynced)
	};
}

/** Saves an Epic account snapshot: its metadata and synced friends list. */
export async function saveEpicSnapshot(
	deps: ServerDeps,
	userId: string,
	input: {
		accountId: string;
		displayName: string | null;
		friends: EpicFriend[];
		friendsSynced: boolean;
		syncedAt?: number;
	}
) {
	const now = input.syncedAt ?? Date.now();
	let displayName: string | null = null;
	let friends: EpicFriend[] | null = null;

	const id = await saveExternalAccount(
		deps,
		userId,
		'epic',
		input.accountId,
		(forUser) => {
			const prevFriends = safeParse<EpicFriend[] | null>(forUser?.friendsJson, null);
			const merged = mergeEpicSnapshot(
				forUser
					? {
							accountId: forUser.providerAccountId,
							displayName: forUser.displayName ?? null,
							friends: prevFriends,
							friendsSynced: prevFriends !== null
						}
					: null,
				input
			);
			displayName = merged.displayName;
			friends = merged.friends;
			return { displayName, friendsJson: friends ? JSON.stringify(friends) : null };
		},
		now
	);

	return {
		id,
		userId,
		accountId: input.accountId,
		displayName: displayName as string | null,
		friends: friends as EpicFriend[] | null,
		lastSyncedAt: now
	};
}

export async function getEpicAccountSnapshot(deps: ServerDeps, userId: string) {
	await deps.ready();
	const row = await getUserExternalAccount(deps, userId, 'epic');
	if (!row) return null;

	return {
		id: row.id,
		userId: row.userId,
		accountId: row.providerAccountId,
		displayName: row.displayName ?? null,
		friends: safeParse<EpicFriend[] | null>(row.friendsJson, null),
		lastSyncedAt: row.lastSyncedAt ?? null
	};
}

export async function deleteExternalAccount(
	deps: ServerDeps,
	userId: string,
	provider: AccountStore
): Promise<void> {
	await deps.ready();
	const listingIds = deps.db
		.select({ id: gameListings.id })
		.from(gameListings)
		.where(eq(gameListings.provider, provider));
	await deps.db.batch([
		deps.db
			.delete(externalAccounts)
			.where(and(eq(externalAccounts.userId, userId), eq(externalAccounts.provider, provider))),
		deps.db
			.delete(userGames)
			.where(and(eq(userGames.userId, userId), inArray(userGames.listingId, listingIds)))
	]);
}

function toSecondaryAccount(row: typeof secondaryAccounts.$inferSelect): SecondaryAccount {
	return {
		id: row.id,
		store: row.provider as AccountStore,
		accountId: row.providerAccountId,
		displayName: row.displayName,
		lastSyncedAt: row.lastSyncedAt,
		steamReadAt: row.steamReadAt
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
 * Throws a `DomainError` when the user cannot have this store account as a second one. Returns its
 * row when they already do.
 */
export async function assertSecondaryAccountAvailable(
	deps: ServerDeps,
	userId: string,
	provider: AccountStore,
	providerAccountId: string
): Promise<typeof secondaryAccounts.$inferSelect | undefined> {
	await deps.ready();
	const { main, secondary: existing } = await findAccountOwners(deps, provider, providerAccountId);
	if (main) {
		throw secondaryAccountError(main.userId === userId ? 'main-account' : 'taken', provider);
	}
	if (existing) {
		if (existing.userId !== userId) throw secondaryAccountError('taken', provider);
		return existing;
	}
	const current = await listSecondaryAccounts(deps, userId, provider);
	if (current.length >= MAX_SECONDARY_ACCOUNTS) throw secondaryAccountError('limit', provider);
	return undefined;
}

/**
 * Adds a store account as one of the user's second accounts, or refreshes it when they already
 * added it. Throws a `DomainError` when it is anyone's main account, another user's second
 * account, or the user already has the most second accounts for that store.
 */
export async function saveSecondaryAccount(
	deps: ServerDeps,
	userId: string,
	provider: AccountStore,
	providerAccountId: string,
	displayName: string | null,
	syncedAt = Date.now()
): Promise<SecondaryAccount> {
	const existing = await assertSecondaryAccountAvailable(deps, userId, provider, providerAccountId);
	if (existing) {
		const nextName = displayName ?? existing.displayName;
		await deps.db
			.update(secondaryAccounts)
			.set({ displayName: nextName, lastSyncedAt: syncedAt })
			.where(eq(secondaryAccounts.id, existing.id));
		return toSecondaryAccount({ ...existing, displayName: nextName, lastSyncedAt: syncedAt });
	}

	const row = {
		id: randomUUID(),
		userId,
		provider,
		providerAccountId,
		displayName,
		lastSyncedAt: syncedAt,
		steamReadAt: null,
		createdAt: syncedAt
	};
	try {
		await deps.db.insert(secondaryAccounts).values(row);
	} catch (err) {
		// Someone added the same account at the same moment; the unique index kept one.
		if (isUniqueConstraintError(err, 'secondary_accounts_provider_id_uidx')) {
			throw secondaryAccountError('taken', provider);
		}
		throw err;
	}
	return toSecondaryAccount(row);
}
