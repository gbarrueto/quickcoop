import type { ServerDeps } from '../deps';
import { and, eq, inArray } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { STORES, type AccountStore } from '$lib/platforms';
import { safeParse } from './catalog';
import { isUniqueConstraintError } from './chunk';
import { externalAccounts, gameListings, secondaryAccounts, userGames } from './schema';

export type EpicFriend = {
	accountId: string;
	displayName: string;
};

export class DuplicateAccountLinkError extends Error {
	readonly provider: AccountStore;
	readonly ownSecondAccount: boolean;
	readonly code: 'account_duplicate_other' | 'account_duplicate_own_second';
	readonly params: { store: string };

	constructor(provider: AccountStore, ownSecondAccount = false) {
		super(
			ownSecondAccount
				? `This ${STORES[provider].name} account is one of your additional accounts. Remove it there first.`
				: `This ${STORES[provider].name} account is already linked to another user.`
		);
		this.name = 'DuplicateAccountLinkError';
		this.provider = provider;
		this.ownSecondAccount = ownSecondAccount;
		this.code = ownSecondAccount ? 'account_duplicate_own_second' : 'account_duplicate_other';
		this.params = { store: STORES[provider].name };
	}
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

function getExternalAccountByProviderId(
	deps: ServerDeps,
	provider: AccountStore,
	providerAccountId: string
) {
	return deps.db
		.select()
		.from(externalAccounts)
		.where(
			and(
				eq(externalAccounts.provider, provider),
				eq(externalAccounts.providerAccountId, providerAccountId)
			)
		)
		.get();
}

/** Throws when the store account is already someone's second account, the caller's included. */
async function assertNotSecondAccount(
	deps: ServerDeps,
	userId: string,
	provider: AccountStore,
	providerAccountId: string
): Promise<void> {
	const row = await deps.db
		.select({ userId: secondaryAccounts.userId })
		.from(secondaryAccounts)
		.where(
			and(
				eq(secondaryAccounts.provider, provider),
				eq(secondaryAccounts.providerAccountId, providerAccountId)
			)
		)
		.get();
	if (row) throw new DuplicateAccountLinkError(provider, row.userId === userId);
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

/** Throws when another QuickCoop user already linked this store account. */
export async function assertExternalAccountAvailable(
	deps: ServerDeps,
	userId: string,
	provider: AccountStore,
	providerAccountId: string
): Promise<void> {
	await deps.ready();
	const byAccount = await getExternalAccountByProviderId(deps, provider, providerAccountId);
	if (byAccount && byAccount.userId !== userId) throw new DuplicateAccountLinkError(provider);
	await assertNotSecondAccount(deps, userId, provider, providerAccountId);
}

/**
 * Links a store account to the user, replacing their previous account for that store.
 * Throws `DuplicateAccountLinkError` when another user holds it, including when two users
 * link it at the same time and the unique index rejects the second write.
 */
export async function saveExternalAccount(
	deps: ServerDeps,
	userId: string,
	provider: AccountStore,
	providerAccountId: string,
	fields: ExternalAccountFields | ((forUser?: ExternalAccountRow) => ExternalAccountFields) = {},
	syncedAt = Date.now()
): Promise<string> {
	await deps.ready();
	const [byAccount, forUser] = await Promise.all([
		getExternalAccountByProviderId(deps, provider, providerAccountId),
		getUserExternalAccount(deps, userId, provider)
	]);
	if (byAccount && byAccount.userId !== userId) throw new DuplicateAccountLinkError(provider);
	await assertNotSecondAccount(deps, userId, provider, providerAccountId);

	const resolvedFields = typeof fields === 'function' ? fields(forUser) : fields;
	const id = byAccount?.id ?? forUser?.id ?? randomUUID();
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
			throw new DuplicateAccountLinkError(provider);
		}
		throw err;
	}
	return id;
}

function parseEpicFriendsJson(raw: string | null | undefined): EpicFriend[] | null {
	const parsed = safeParse<unknown>(raw, null);
	if (!Array.isArray(parsed)) return null;
	return parsed
		.filter((entry): entry is { accountId: string; displayName?: string } =>
			Boolean(
				entry &&
				typeof entry === 'object' &&
				typeof (entry as { accountId?: unknown }).accountId === 'string'
			)
		)
		.map((entry) => ({
			accountId: entry.accountId,
			displayName:
				typeof entry.displayName === 'string' && entry.displayName.trim()
					? entry.displayName.trim()
					: entry.accountId
		}));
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
	let friendsJson: string | null = null;

	const id = await saveExternalAccount(
		deps,
		userId,
		'epic',
		input.accountId,
		(forUser) => {
			const sameAccount = forUser?.providerAccountId === input.accountId;
			friendsJson = input.friendsSynced
				? JSON.stringify(input.friends)
				: sameAccount
					? (forUser?.friendsJson ?? null)
					: null;
			displayName = input.displayName ?? (sameAccount ? (forUser?.displayName ?? null) : null);
			return { displayName, friendsJson };
		},
		now
	);

	return {
		id,
		userId,
		accountId: input.accountId,
		displayName,
		friends: parseEpicFriendsJson(friendsJson),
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
		friends: parseEpicFriendsJson(row.friendsJson),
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
