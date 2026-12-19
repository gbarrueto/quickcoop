import { Hono, type Context } from 'hono';
import { getCookie } from 'hono/cookie';
import { eq } from 'drizzle-orm';
import { sanitizePlayerSpecs } from '$lib/domain/specs';
import { parseSteamCurrency } from '$lib/domain/currency';
import { z } from 'zod';
import { gameMatchKey } from '$lib/domain/matching';
import {
	getGameVisibility,
	hideGame,
	listHiddenGames,
	setShowAdultGames,
	showHiddenGame
} from '../db/game-visibility';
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
	let preferredCurrency = null;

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
		preferredCurrency = parseSteamCurrency(userRow?.preferredCurrency);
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

	return c.json({ user: currentUser, accounts, playerSpecs, preferredCurrency, pendingGuest });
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

/** Saves the currency the caller sees Steam prices in; null clears it. */
me.put('/preferred-currency', async (c) => {
	const userId = c.get('userId');
	if (!userId) {
		return c.json({ error: 'Sign in to choose a currency.', code: 'currency_sign_in' }, 401);
	}
	const body = (await c.req.json().catch(() => null)) as { preferredCurrency?: unknown } | null;
	const preferredCurrency =
		body?.preferredCurrency === null ? null : parseSteamCurrency(body?.preferredCurrency);
	if (preferredCurrency === null && body?.preferredCurrency !== null) {
		return c.json({ error: 'Choose a currency from the list.', code: 'currency_invalid' }, 400);
	}

	const deps = c.var.deps;
	await deps.ready();
	await deps.db
		.update(userTable)
		.set({ preferredCurrency, updatedAt: new Date() })
		.where(eq(userTable.id, userId));
	return c.json({ preferredCurrency });
});

const SIGN_IN_TO_CHOOSE = 'Sign in to choose which of your games count.';

function requireUserId(c: Context<ApiEnv>): string | Response {
	return c.get('userId') ?? c.json({ error: SIGN_IN_TO_CHOOSE, code: 'visibility_sign_in' }, 401);
}

async function gameVisibilityPayload(c: Context<ApiEnv>, userId: string) {
	const deps = c.var.deps;
	const [visibility, hiddenGames] = await Promise.all([
		getGameVisibility(deps, userId),
		listHiddenGames(deps, userId)
	]);
	return { showAdultGames: visibility.showAdult, hiddenGames };
}

/** Which of the caller's games count: games with sexual content, and the games they hid. */
me.get('/game-visibility', async (c) => {
	const userId = requireUserId(c);
	if (userId instanceof Response) return userId;
	return c.json(await gameVisibilityPayload(c, userId));
});

me.patch('/game-visibility', async (c) => {
	const userId = requireUserId(c);
	if (userId instanceof Response) return userId;
	const parsed = z
		.object({ showAdultGames: z.boolean() })
		.safeParse(await c.req.json().catch(() => null));
	if (!parsed.success) return c.json({ error: 'showAdultGames must be true or false' }, 400);
	await setShowAdultGames(c.var.deps, userId, parsed.data.showAdultGames);
	return c.json(await gameVisibilityPayload(c, userId));
});

me.post('/hidden-games', async (c) => {
	const userId = requireUserId(c);
	if (userId instanceof Response) return userId;
	const parsed = z
		.object({ name: z.string().trim().min(1).max(300) })
		.safeParse(await c.req.json().catch(() => null));
	if (!parsed.success || !gameMatchKey(parsed.data)) {
		return c.json({ error: 'Name the game to hide.', code: 'hide_game_name' }, 400);
	}
	await hideGame(c.var.deps, userId, parsed.data.name);
	return c.json(await gameVisibilityPayload(c, userId));
});

me.delete('/hidden-games/:matchKey', async (c) => {
	const userId = requireUserId(c);
	if (userId instanceof Response) return userId;
	await showHiddenGame(c.var.deps, userId, c.req.param('matchKey'));
	return c.json(await gameVisibilityPayload(c, userId));
});
