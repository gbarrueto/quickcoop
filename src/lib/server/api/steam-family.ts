import { Hono, type Context } from 'hono';
import { z } from 'zod';
import type { ServerDeps } from '../deps';
import { getLinkedAccountId } from '../db/external-accounts';
import {
	SteamFamilyError,
	deleteSteamFamily,
	getSteamFamily,
	isSteamId64,
	saveManualSteamFamily,
	setSteamFamilyEnabled,
	type SteamFamilyRecord
} from '../db/steam-family';
import { fetchSteamFriends, fetchSteamProfiles, resolveSteamAccount } from '../providers/steam';
import type { ApiEnv } from './shared';

/**
 * The signed-in user's Steam family (Steam Families), set up by hand: who is in it, so their
 * shared library counts in matching. Every route needs an account with Steam linked.
 */
export const steamFamily = new Hono<ApiEnv>();

const SIGN_IN_REQUIRED = 'Sign in to set up your Steam family.';
const STEAM_REQUIRED = 'Connect your Steam account to set up your Steam family.';

/** The caller's user id and linked Steam account, or the error response to send instead. */
async function requireSteamUser(
	c: Context<ApiEnv>
): Promise<{ userId: string; steamId: string } | Response> {
	const userId = c.get('userId');
	if (!userId) return c.json({ error: SIGN_IN_REQUIRED }, 401);
	const steamId = await getLinkedAccountId(c.var.deps, userId, 'steam');
	if (!steamId) return c.json({ error: STEAM_REQUIRED }, 409);
	return { userId, steamId };
}

/** The family with each member's public profile; members Steam no longer knows keep their id. */
async function withProfiles(deps: ServerDeps, family: SteamFamilyRecord) {
	const profiles = new Map(
		(await fetchSteamProfiles(deps, family.memberSteamIds)).map((p) => [p.steamId, p])
	);
	return {
		source: family.source,
		enabled: family.enabled,
		members: family.memberSteamIds.map(
			(steamId) =>
				profiles.get(steamId) ?? { steamId, name: steamId, avatar: null, isPrivate: true }
		)
	};
}

steamFamily.get('/', async (c) => {
	const caller = await requireSteamUser(c);
	if (caller instanceof Response) return caller;
	const family = await getSteamFamily(c.var.deps, caller.userId);
	return c.json({
		family: family ? await withProfiles(c.var.deps, family) : null
	});
});

const saveSchema = z.object({ memberSteamIds: z.array(z.string().trim()).max(10) });

steamFamily.put('/', async (c) => {
	const caller = await requireSteamUser(c);
	if (caller instanceof Response) return caller;
	const parsed = saveSchema.safeParse(await c.req.json().catch(() => null));
	if (!parsed.success)
		return c.json({ error: 'Send the members as a list of Steam accounts.' }, 400);

	try {
		const family = await saveManualSteamFamily(
			c.var.deps,
			caller.userId,
			caller.steamId,
			parsed.data.memberSteamIds
		);
		return c.json({ family: await withProfiles(c.var.deps, family) });
	} catch (err) {
		if (err instanceof SteamFamilyError) return c.json({ error: err.message }, 400);
		throw err;
	}
});

steamFamily.patch('/', async (c) => {
	const caller = await requireSteamUser(c);
	if (caller instanceof Response) return caller;
	const parsed = z.object({ enabled: z.boolean() }).safeParse(await c.req.json().catch(() => null));
	if (!parsed.success) return c.json({ error: 'enabled must be true or false.' }, 400);

	const updated = await setSteamFamilyEnabled(c.var.deps, caller.userId, parsed.data.enabled);
	if (!updated) return c.json({ error: 'Set up your Steam family first.' }, 404);
	return c.json({ enabled: parsed.data.enabled });
});

steamFamily.delete('/', async (c) => {
	const userId = c.get('userId');
	if (!userId) return c.json({ error: SIGN_IN_REQUIRED }, 401);
	await deleteSteamFamily(c.var.deps, userId);
	return c.json({ success: true });
});

/** Finds a Steam account from a SteamID64, profile URL or custom URL name. */
steamFamily.get('/resolve', async (c) => {
	if (!c.get('userId')) return c.json({ error: SIGN_IN_REQUIRED }, 401);
	const query = c.req.query('q')?.trim() ?? '';
	if (!query) return c.json({ error: 'q is required' }, 400);

	try {
		const steamId = await resolveSteamAccount(c.var.deps, query);
		if (!steamId || !isSteamId64(steamId)) return c.json({ profile: null });
		const [profile] = await fetchSteamProfiles(c.var.deps, [steamId]);
		return c.json({ profile: profile ?? null });
	} catch (err) {
		console.error('[api/steam/family/resolve] failed:', err);
		return c.json({ error: 'Could not look up that Steam account.' }, 502);
	}
});

/**
 * A friend's family members, so their family library counts when they are picked. Shared with
 * members of that family and with the friend's Steam friends.
 */
steamFamily.get('/of/:userId', async (c) => {
	const deps = c.var.deps;
	const caller = await requireSteamUser(c);
	if (caller instanceof Response) return caller;
	const targetUserId = c.req.param('userId');

	const family = await getSteamFamily(deps, targetUserId);
	if (!family?.enabled) return c.json({ memberSteamIds: null });

	const isMember = family.memberSteamIds.includes(caller.steamId);
	if (!isMember) {
		const targetSteamId = await getLinkedAccountId(deps, targetUserId, 'steam');
		const { friends } = await fetchSteamFriends(deps, caller.steamId);
		if (!targetSteamId || !friends.some((f) => f.steamId === targetSteamId)) {
			return c.json({ error: 'Forbidden' }, 403);
		}
	}
	return c.json({ memberSteamIds: family.memberSteamIds });
});
