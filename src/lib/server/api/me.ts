import { Hono } from 'hono';
import { getCookie } from 'hono/cookie';
import { eq } from 'drizzle-orm';
import { sanitizePlayerSpecs } from '$lib/domain/specs';
import { externalAccounts, user as userTable } from '../db/schema';
import {
	EPIC_GUEST_MIGRATE_MAX_AGE_MS,
	EPIC_SESSION_COOKIE,
	STEAM_PROOF_COOKIE,
	STEAM_PROOF_LINK_MAX_AGE_SECONDS,
	readGuestEpicSnapshot,
	verifySteamProof,
	type ApiEnv
} from './shared';

export const me = new Hono<ApiEnv>();

me.get('/', async (c) => {
	const deps = c.var.deps;
	const currentUser = c.get('user');
	const accounts: {
		steamId: string | null;
		epicAccountId: string | null;
		epicDisplayName: string | null;
		epicLastSyncedAt: number | null;
		epicNeedsResync: boolean;
	} = {
		steamId: null,
		epicAccountId: null,
		epicDisplayName: null,
		epicLastSyncedAt: null,
		epicNeedsResync: false
	};
	let playerSpecs = null;

	if (currentUser) {
		await deps.ready();
		const db = deps.db;
		const [extRows, userRow] = await Promise.all([
			db.select().from(externalAccounts).where(eq(externalAccounts.userId, currentUser.id)),
			db.select().from(userTable).where(eq(userTable.id, currentUser.id)).get()
		]);

		for (const row of extRows) {
			if (row.provider === 'steam') accounts.steamId = row.providerAccountId;
			if (row.provider === 'epic') {
				accounts.epicAccountId = row.providerAccountId;
				accounts.epicDisplayName = row.displayName ?? null;
				accounts.epicLastSyncedAt = row.lastSyncedAt ?? null;
				accounts.epicNeedsResync = row.friendsJson === null;
			}
		}
		if (userRow?.playerSpecsJson) {
			try {
				playerSpecs = JSON.parse(userRow.playerSpecsJson);
			} catch {
				playerSpecs = null;
			}
		}
	}

	const linkedSteamId = accounts.steamId;
	const linkedEpicId = accounts.epicAccountId;

	const proofSteamId = verifySteamProof(getCookie(c, STEAM_PROOF_COOKIE), {
		maxAgeSeconds: STEAM_PROOF_LINK_MAX_AGE_SECONDS
	});
	const guestEpic = await readGuestEpicSnapshot(deps, getCookie(c, EPIC_SESSION_COOKIE));

	if (!currentUser && guestEpic) {
		accounts.epicAccountId = guestEpic.accountId;
		accounts.epicDisplayName = guestEpic.displayName;
		accounts.epicLastSyncedAt = guestEpic.syncedAt;
		accounts.epicNeedsResync = !guestEpic.friendsSynced;
	}

	const guestEpicFresh =
		guestEpic && Date.now() - guestEpic.syncedAt <= EPIC_GUEST_MIGRATE_MAX_AGE_MS
			? guestEpic
			: null;

	const pendingGuest = {
		steamId: !linkedSteamId ? proofSteamId : null,
		epic:
			!linkedEpicId && guestEpicFresh
				? { accountId: guestEpicFresh.accountId, displayName: guestEpicFresh.displayName }
				: null
	};

	return c.json({ user: currentUser, accounts, playerSpecs, pendingGuest });
});

me.patch('/specs', async (c) => {
	const deps = c.var.deps;
	const userId = c.get('userId');
	if (!userId) return c.json({ saved: false }, 200);

	const specs = sanitizePlayerSpecs(await c.req.json().catch(() => null));
	if (!specs) return c.json({ error: 'Invalid specs payload' }, 400);

	await deps.ready();
	await deps.db
		.update(userTable)
		.set({ playerSpecsJson: JSON.stringify(specs), updatedAt: new Date() })
		.where(eq(userTable.id, userId));

	return c.json({ saved: true });
});
