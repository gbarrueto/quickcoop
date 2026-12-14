import type { ServerDeps } from '../deps';
import { and, eq } from 'drizzle-orm';
import { deleteUserGamesByProvider } from './catalog';
import {
	assertExternalAccountAvailable,
	getExternalAccountRows,
	saveExternalAccount
} from './external-accounts';
import { externalAccounts } from './schema';

export type EpicFriend = {
	accountId: string;
	displayName: string;
};

export type EpicAccountSnapshot = {
	id: string;
	userId: string;
	accountId: string;
	displayName: string | null;
	friends: EpicFriend[] | null;
	lastSyncedAt: number | null;
};

function parseEpicFriendsJson(raw: string | null | undefined): EpicFriend[] | null {
	if (!raw) return null;
	try {
		const parsed = JSON.parse(raw) as unknown;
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
	} catch {
		return null;
	}
}

// ---------------------------------------------------------------------------
// Transient OAuth Exchange, Active Revocation & Zero-Token Snapshot Persistence
// ---------------------------------------------------------------------------

export async function assertEpicAccountAvailable(
	deps: ServerDeps,
	userId: string,
	accountId: string
): Promise<void> {
	await assertExternalAccountAvailable(deps, userId, 'epic', accountId);
}

/**
 * Persists a zero-token Epic account snapshot (metadata + synced friends list).
 * Token columns are explicitly cleared to NULL on every write.
 */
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
): Promise<EpicAccountSnapshot> {
	const now = input.syncedAt ?? Date.now();
	const { forUser } = await getExternalAccountRows(deps, userId, 'epic', input.accountId);
	const sameEpicAccount = forUser?.providerAccountId === input.accountId;
	const friendsJson = input.friendsSynced
		? JSON.stringify(input.friends)
		: sameEpicAccount
			? (forUser?.friendsJson ?? null)
			: null;
	const displayName =
		input.displayName ?? (sameEpicAccount ? (forUser?.displayName ?? null) : null);

	const id = await saveExternalAccount(
		deps,
		userId,
		'epic',
		input.accountId,
		{ displayName, friendsJson },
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

export async function getEpicAccountSnapshot(
	deps: ServerDeps,
	userId: string
): Promise<EpicAccountSnapshot | null> {
	await deps.ready();
	const db = deps.db;

	const row = await db
		.select()
		.from(externalAccounts)
		.where(and(eq(externalAccounts.userId, userId), eq(externalAccounts.provider, 'epic')))
		.get();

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

export async function deleteEpicAccount(deps: ServerDeps, userId: string): Promise<void> {
	await deps.ready();
	const db = deps.db;
	await db
		.delete(externalAccounts)
		.where(and(eq(externalAccounts.userId, userId), eq(externalAccounts.provider, 'epic')));
	await deleteUserGamesByProvider(deps, userId, 'epic');
}

// ---------------------------------------------------------------------------
// Phase 1 (Authenticated, Transient): Friends, Library & Catalog Bulk Items
// ---------------------------------------------------------------------------
