import { Hono, type Context } from 'hono';
import { z } from 'zod';
import type { ServerDeps } from '../deps';
import { getLinkedAccountId } from '../db/external-accounts';
import {
	STEAM_FAMILY_MAX_MEMBERS,
	SteamFamilyError,
	deleteSteamFamily,
	getSteamFamily,
	getSteamFamilyApps,
	isSteamId64,
	saveManualSteamFamily,
	saveSyncedSteamFamily,
	setSteamFamilyEnabled,
	type SharedFamilyApp,
	type SteamFamilyRecord
} from '../db/steam-family';
import {
	buildSteamGameDetails,
	fetchSteamFriendIds,
	fetchSteamOwnedGames,
	fetchSteamProfiles,
	resolveSteamAccount,
	steamHeaderImageUrl
} from '../providers/steam';
import {
	SteamTokenError,
	fetchSteamFamilyWithToken,
	steamIdFromWebToken,
	webTokenFromPaste
} from '../providers/steam-family';
import { buildSteamFamily } from '$lib/domain/steam-family';
import type { GameCard } from '$lib/types';
import { stripRequirementsRawText, type ApiEnv } from './shared';

/**
 * The signed-in user's Steam family (Steam Families): who is in it and, when read from Steam, its
 * shared library, so borrowed games count in matching. Every route needs an account with Steam
 * linked.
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

/** Most new games to look up on Steam per request; the rest show Steam's name until then. */
const FAMILY_MAX_NEW_DETAILS = 30;

/** Cards for the games other members can lend `ownSteamId`, from a family read from Steam. */
async function lendableCards(
	deps: ServerDeps,
	apps: SharedFamilyApp[],
	ownSteamId: string
): Promise<GameCard[]> {
	const lendable = apps.filter(
		(app) =>
			app.shareable && app.ownerSteamIds.length > 0 && !app.ownerSteamIds.includes(ownSteamId)
	);
	const { games, excludedAppIds } = await buildSteamGameDetails(
		deps,
		lendable.map((app) => app.appId),
		{ maxNew: FAMILY_MAX_NEW_DETAILS }
	);
	const detailed = new Map(games.map((game) => [game.appId, game]));
	return lendable
		.filter((app) => !excludedAppIds.has(app.appId))
		.map((app) => {
			const found = detailed.get(app.appId);
			const card: GameCard = found
				? stripRequirementsRawText(found)
				: {
						appId: app.appId,
						storeGameId: String(app.appId),
						name: app.name ?? `Steam App ${app.appId}`,
						imageUrl: steamHeaderImageUrl(app.appId),
						platform: 'steam',
						tags: [],
						rating: null
					};
			// Steam's family answer is newer than the catalog's flag.
			return { ...card, familySharing: true };
		});
}

/**
 * The family with each member's public profile (members Steam no longer knows keep their id) and,
 * for a family read from Steam, its shared library and the games it can lend the caller.
 */
async function familyPayload(deps: ServerDeps, family: SteamFamilyRecord, ownSteamId: string) {
	const [profileList, apps] = await Promise.all([
		fetchSteamProfiles(deps, family.memberSteamIds),
		family.source === 'steam_sync' ? getSteamFamilyApps(deps, family.id) : Promise.resolve(null)
	]);
	const profiles = new Map(profileList.map((p) => [p.steamId, p]));
	return {
		source: family.source,
		enabled: family.enabled,
		name: family.name,
		syncedAt: family.syncedAt,
		members: family.memberSteamIds.map(
			(steamId) =>
				profiles.get(steamId) ?? { steamId, name: steamId, avatar: null, isPrivate: true }
		),
		apps: apps?.map(({ appId, ownerSteamIds, shareable }) => ({ appId, ownerSteamIds, shareable })),
		games: apps ? await lendableCards(deps, apps, ownSteamId) : undefined
	};
}

steamFamily.get('/', async (c) => {
	const caller = await requireSteamUser(c);
	if (caller instanceof Response) return caller;
	const family = await getSteamFamily(c.var.deps, caller.userId);
	return c.json({
		family: family ? await familyPayload(c.var.deps, family, caller.steamId) : null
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
		return c.json({ family: await familyPayload(c.var.deps, family, caller.steamId) });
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

const syncSchema = z.object({ token: z.string().trim().min(20).max(4096) });

/**
 * Reads the caller's family from Steam with the web token inside their `steamLoginSecure` cookie,
 * which they paste. The token is used for this request only: never stored, logged or sent back.
 */
steamFamily.post('/sync', async (c) => {
	const deps = c.var.deps;
	const caller = await requireSteamUser(c);
	if (caller instanceof Response) return caller;
	const parsed = syncSchema.safeParse(await c.req.json().catch(() => null));
	const token = parsed.success ? webTokenFromPaste(parsed.data.token) : null;
	const tokenSteamId = token ? steamIdFromWebToken(token) : null;
	if (!token || !tokenSteamId) {
		return c.json({ error: 'That is not the steamLoginSecure value. Copy it again.' }, 400);
	}
	if (tokenSteamId !== caller.steamId) {
		return c.json(
			{ error: 'That key is from another Steam account. Use the one linked to QuickCoop.' },
			403
		);
	}

	try {
		const sync = await fetchSteamFamilyWithToken(deps, token);
		if (!sync) return c.json({ error: 'Your Steam account is not in a Steam family.' }, 404);
		const family = await saveSyncedSteamFamily(deps, caller.userId, caller.steamId, sync);
		return c.json({ family: await familyPayload(deps, family, caller.steamId) });
	} catch (err) {
		if (err instanceof SteamTokenError) return c.json({ error: err.message }, 400);
		// Messages from the family reader never contain the token.
		console.error(
			'[api/steam/family/sync] failed:',
			err instanceof Error ? err.message : 'unknown'
		);
		return c.json({ error: 'Could not read your family from Steam. Try again later.' }, 502);
	}
});

const steamIdSchema = z.string().regex(/^\d{17}$/);
const importSchema = z.object({
	familyGroupId: z.string().regex(/^[1-9]\d{0,19}$/),
	name: z.string().trim().max(64).nullable(),
	memberSteamIds: z.array(steamIdSchema).min(1).max(STEAM_FAMILY_MAX_MEMBERS),
	apps: z
		.array(
			z.object({
				appId: z.number().int().positive(),
				name: z.string().trim().max(256).nullable(),
				ownerSteamIds: z.array(steamIdSchema).max(STEAM_FAMILY_MAX_MEMBERS),
				excludeReason: z.number().int().min(0)
			})
		)
		.max(20000)
});

/**
 * Saves the family that QCoop Connector read from Steam in the player's browser, with the
 * browser's own Steam session. No token reaches QuickCoop. The data cannot be checked against
 * Steam from here, so it must at least include the caller's linked account, and owners must be
 * members.
 */
steamFamily.post('/import', async (c) => {
	const caller = await requireSteamUser(c);
	if (caller instanceof Response) return caller;
	const parsed = importSchema.safeParse(await c.req.json().catch(() => null));
	if (!parsed.success) return c.json({ error: 'That family could not be read.' }, 400);
	const data = parsed.data;
	const members = [...new Set(data.memberSteamIds)];
	if (!members.includes(caller.steamId)) {
		return c.json(
			{ error: 'That family is from another Steam account. Use the one linked to QuickCoop.' },
			403
		);
	}

	const memberSet = new Set(members);
	const apps = new Map<number, SharedFamilyApp>();
	for (const app of data.apps) {
		const owners = [...new Set(app.ownerSteamIds)].filter((id) => memberSet.has(id));
		// A game no member owns cannot be lent by anyone in this family.
		if (owners.length === 0) continue;
		apps.set(app.appId, {
			appId: app.appId,
			name: app.name || null,
			ownerSteamIds: owners,
			shareable: app.excludeReason === 0
		});
	}

	const family = await saveSyncedSteamFamily(c.var.deps, caller.userId, caller.steamId, {
		steamFamilyGroupId: data.familyGroupId,
		name: data.name || null,
		memberSteamIds: members,
		apps: [...apps.values()]
	});
	return c.json({ family: await familyPayload(c.var.deps, family, caller.steamId) });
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
 * The shared library of a family set up by hand, from its members' Steam libraries. Members whose
 * library Steam keeps private add nothing.
 */
async function manualFamilyApps(deps: ServerDeps, memberSteamIds: string[]) {
	const members = await Promise.all(
		memberSteamIds.map(async (steamId) => {
			const owned = await fetchSteamOwnedGames(deps, steamId).catch(() => null);
			return { steamId, games: owned?.games.map((game) => ({ appId: game.appid })) ?? null };
		})
	);
	const family = buildSteamFamily('manual', members);
	return [...family.apps].map(([appId, app]) => ({
		appId,
		ownerSteamIds: app.ownerSteamIds,
		shareable: app.shareable
	}));
}

/**
 * A friend's family, so their family library counts when they are picked. Shared with members of
 * that family and with the friend's Steam friends.
 *
 * The members' games come from here, never from `/api/steam/library`: the caller sees them
 * because the friend added those accounts to their family, not because the caller knows them.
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
		const friends = await fetchSteamFriendIds(deps, caller.steamId);
		if (!targetSteamId || !friends.has(targetSteamId)) {
			return c.json({ error: 'Forbidden' }, 403);
		}
	}
	const apps =
		family.source === 'steam_sync'
			? (await getSteamFamilyApps(deps, family.id)).map(({ appId, ownerSteamIds, shareable }) => ({
					appId,
					ownerSteamIds,
					shareable
				}))
			: await manualFamilyApps(deps, family.memberSteamIds);
	return c.json({ memberSteamIds: family.memberSteamIds, apps });
});
