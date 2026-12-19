import type { ServerDeps } from '../deps';
import { and, eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { STORES, type AccountStore } from '$lib/platforms';
import { externalAccounts, secondaryAccounts } from './schema';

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

function isUniqueConstraintError(err: unknown): boolean {
	if (!err || typeof err !== 'object') return false;
	const msg = [
		(err as { message?: string }).message,
		(err as { cause?: { message?: string } }).cause?.message
	]
		.filter(Boolean)
		.join(' ');
	return /unique constraint|ext_accounts_provider_id_uidx/i.test(msg);
}

type ExternalAccountRow = typeof externalAccounts.$inferSelect;

/** Throws when the store account is already someone's second account, the caller's included. */
async function assertNotSecondAccount(
	deps: ServerDeps,
	userId: string,
	provider: AccountStore,
	providerAccountId: string
): Promise<void> {
	await deps.ready();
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

/** The caller's current row for a store, and the row (if any) that already holds this store account. */
export async function getExternalAccountRows(
	deps: ServerDeps,
	userId: string,
	provider: AccountStore,
	providerAccountId: string
): Promise<{ byAccount?: ExternalAccountRow; forUser?: ExternalAccountRow }> {
	await deps.ready();
	const db = deps.db;
	const [byAccount, forUser] = await Promise.all([
		db
			.select()
			.from(externalAccounts)
			.where(
				and(
					eq(externalAccounts.provider, provider),
					eq(externalAccounts.providerAccountId, providerAccountId)
				)
			)
			.get(),
		db
			.select()
			.from(externalAccounts)
			.where(and(eq(externalAccounts.userId, userId), eq(externalAccounts.provider, provider)))
			.get()
	]);
	return { byAccount, forUser };
}

/** The store account a user linked, or null. */
export async function getLinkedAccountId(
	deps: ServerDeps,
	userId: string,
	provider: AccountStore
): Promise<string | null> {
	await deps.ready();
	const row = await deps.db
		.select({ id: externalAccounts.providerAccountId })
		.from(externalAccounts)
		.where(and(eq(externalAccounts.userId, userId), eq(externalAccounts.provider, provider)))
		.get();
	return row?.id ?? null;
}

/** Throws when another QuickCoop user already linked this store account. */
export async function assertExternalAccountAvailable(
	deps: ServerDeps,
	userId: string,
	provider: AccountStore,
	providerAccountId: string
): Promise<void> {
	const { byAccount } = await getExternalAccountRows(deps, userId, provider, providerAccountId);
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
	fields: Partial<Pick<ExternalAccountRow, 'displayName' | 'friendsJson'>> = {},
	syncedAt = Date.now()
): Promise<string> {
	const { byAccount, forUser } = await getExternalAccountRows(
		deps,
		userId,
		provider,
		providerAccountId
	);
	if (byAccount && byAccount.userId !== userId) throw new DuplicateAccountLinkError(provider);
	await assertNotSecondAccount(deps, userId, provider, providerAccountId);

	const id = byAccount?.id ?? forUser?.id ?? randomUUID();
	try {
		await deps.db
			.insert(externalAccounts)
			.values({
				id,
				userId,
				provider,
				providerAccountId,
				...fields,
				lastSyncedAt: syncedAt,
				createdAt: syncedAt
			})
			.onConflictDoUpdate({
				target: [externalAccounts.userId, externalAccounts.provider],
				set: { providerAccountId, ...fields, lastSyncedAt: syncedAt }
			});
	} catch (err) {
		if (isUniqueConstraintError(err)) throw new DuplicateAccountLinkError(provider);
		throw err;
	}
	return id;
}
