import { and, eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { ensureDbSchema, getDb } from './client';
import { externalAccounts } from './schema';

type ExternalProvider = 'steam' | 'epic';

const PROVIDER_NAMES: Record<ExternalProvider, string> = { steam: 'Steam', epic: 'Epic Games' };

export class DuplicateAccountLinkError extends Error {
	constructor(provider: ExternalProvider) {
		super(`This ${PROVIDER_NAMES[provider]} account is already linked to another user.`);
		this.name = 'DuplicateAccountLinkError';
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

/** The caller's current row for a store, and the row (if any) that already holds this store account. */
export async function getExternalAccountRows(
	userId: string,
	provider: ExternalProvider,
	providerAccountId: string
): Promise<{ byAccount?: ExternalAccountRow; forUser?: ExternalAccountRow }> {
	await ensureDbSchema();
	const db = getDb();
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

/** Throws when another QuickCoop user already linked this store account. */
export async function assertExternalAccountAvailable(
	userId: string,
	provider: ExternalProvider,
	providerAccountId: string
): Promise<void> {
	const { byAccount } = await getExternalAccountRows(userId, provider, providerAccountId);
	if (byAccount && byAccount.userId !== userId) throw new DuplicateAccountLinkError(provider);
}

/**
 * Links a store account to the user, replacing their previous account for that store.
 * Throws `DuplicateAccountLinkError` when another user holds it, including when two users
 * link it at the same time and the unique index rejects the second write.
 */
export async function saveExternalAccount(
	userId: string,
	provider: ExternalProvider,
	providerAccountId: string,
	fields: Partial<
		Pick<
			ExternalAccountRow,
			| 'displayName'
			| 'friendsJson'
			| 'encryptedAccessToken'
			| 'encryptedRefreshToken'
			| 'tokenExpiresAt'
		>
	> = {},
	syncedAt = Date.now()
): Promise<string> {
	const { byAccount, forUser } = await getExternalAccountRows(userId, provider, providerAccountId);
	if (byAccount && byAccount.userId !== userId) throw new DuplicateAccountLinkError(provider);

	const id = byAccount?.id ?? forUser?.id ?? randomUUID();
	try {
		await getDb()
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
