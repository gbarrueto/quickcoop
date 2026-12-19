import { Hono, type Context } from 'hono';
import { z } from 'zod';
import type { ServerDeps } from '../deps';
import { getLinkedAccountId } from '../db/external-accounts';
import { applyOwnerVisibility } from '../db/game-visibility';
import {
	SteamFamilyError,
	deleteSteamFamily,
	getSteamFamily,
	getSteamFamilyApps,
	isSteamId64,
	saveManualSteamFamily,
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
import { buildSteamFamily } from '$lib/domain/steam-family';
import type { GameCard } from '$lib/types';
import { stripRequirementsRawText, type ApiEnv } from './shared';

export const steamFamily = new Hono<ApiEnv>();

const SIGN_IN_REQUIRED = 'Sign in to set up your Steam family.';
const STEAM_REQUIRED = 'Connect your Steam account to set up your Steam family.';

/** The caller's user id and linked Steam account, or the error response to send instead. */
async function requireSteamUser(
	c: Context<ApiEnv>
): Promise<{ userId: string; steamId: string } | Response> {
	const userId = c.get('userId');
	if (!userId) return c.json({ error: SIGN_IN_REQUIRED, code: 'family_sign_in' }, 401);
	const steamId = await getLinkedAccountId(c.var.deps, userId, 'steam');
	if (!steamId) return c.json({ error: STEAM_REQUIRED, code: 'family_steam_required' }, 409);
	return { userId, steamId };
}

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
		// The family owner's choice decides, in familyPayload.
		{ maxNew: FAMILY_MAX_NEW_DETAILS, includeNsfw: true }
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
export async function familyPayload(
	deps: ServerDeps,
	family: SteamFamilyRecord,
	ownSteamId: string,
	ownerUserId: string
) {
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
		games: apps
			? await applyOwnerVisibility(deps, ownerUserId, await lendableCards(deps, apps, ownSteamId))
			: undefined
	};
}

steamFamily.get('/', async (c) => {
	const caller = await requireSteamUser(c);
	if (caller instanceof Response) return caller;
	const family = await getSteamFamily(c.var.deps, caller.userId);
	return c.json({
		family: family ? await familyPayload(c.var.deps, family, caller.steamId, caller.userId) : null
	});
});

const saveSchema = z.object({ memberSteamIds: z.array(z.string().trim()).max(10) });

steamFamily.put('/', async (c) => {
	const caller = await requireSteamUser(c);
	if (caller instanceof Response) return caller;
	const parsed = saveSchema.safeParse(await c.req.json().catch(() => null));
	if (!parsed.success) {
		return c.json(
			{ error: 'Send the members as a list of Steam accounts.', code: 'family_invalid_members' },
			400
		);
	}

	try {
		const family = await saveManualSteamFamily(
			c.var.deps,
			caller.userId,
			caller.steamId,
			parsed.data.memberSteamIds
		);
		return c.json({
			family: await familyPayload(c.var.deps, family, caller.steamId, caller.userId)
		});
	} catch (err) {
		if (err instanceof SteamFamilyError) {
			return c.json({ error: err.message, code: err.code, params: err.params }, 400);
		}
		throw err;
	}
});

steamFamily.patch('/', async (c) => {
	const caller = await requireSteamUser(c);
	if (caller instanceof Response) return caller;
	const parsed = z.object({ enabled: z.boolean() }).safeParse(await c.req.json().catch(() => null));
	if (!parsed.success) return c.json({ error: 'enabled must be true or false.' }, 400);

	const updated = await setSteamFamilyEnabled(c.var.deps, caller.userId, parsed.data.enabled);
	if (!updated) {
		return c.json({ error: 'Set up your Steam family first.', code: 'family_setup_first' }, 404);
	}
	return c.json({ enabled: parsed.data.enabled });
});

steamFamily.delete('/', async (c) => {
	const userId = c.get('userId');
	if (!userId) return c.json({ error: SIGN_IN_REQUIRED, code: 'family_sign_in' }, 401);
	await deleteSteamFamily(c.var.deps, userId);
	return c.json({ success: true });
});

/** Finds a Steam account from a SteamID64, profile URL or custom URL name. */
steamFamily.get('/resolve', async (c) => {
	if (!c.get('userId')) return c.json({ error: SIGN_IN_REQUIRED, code: 'family_sign_in' }, 401);
	const query = c.req.query('q')?.trim() ?? '';
	if (!query) return c.json({ error: 'q is required' }, 400);

	try {
		const steamId = await resolveSteamAccount(c.var.deps, query);
		if (!steamId || !isSteamId64(steamId)) return c.json({ profile: null });
		const [profile] = await fetchSteamProfiles(c.var.deps, [steamId]);
		return c.json({ profile: profile ?? null });
	} catch (err) {
		console.error('[api/steam/family/resolve] failed:', err);
		return c.json(
			{ error: 'Could not look up that Steam account.', code: 'family_lookup_failed' },
			502
		);
	}
});

/**
 * The shared library of a family set up by hand, from its members' Steam libraries. Members whose
 * library Steam keeps private add nothing.
 */
async function manualFamilyApps(deps: ServerDeps, memberSteamIds: string[]) {
	const names = new Map<number, string>();
	const members = await Promise.all(
		memberSteamIds.map(async (steamId) => {
			const owned = await fetchSteamOwnedGames(deps, steamId).catch(() => null);
			for (const game of owned?.games ?? []) if (game.name) names.set(game.appid, game.name);
			return { steamId, games: owned?.games.map((game) => ({ appId: game.appid })) ?? null };
		})
	);
	const family = buildSteamFamily('manual', members);
	return [...family.apps].map(([appId, app]) => ({
		appId,
		name: names.get(appId) ?? null,
		ownerSteamIds: app.ownerSteamIds,
		shareable: app.shareable
	}));
}

/** A friend's family and its shared library, for members of that family and the friend's Steam friends. */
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
			return c.json({ error: 'Forbidden', code: 'forbidden' }, 403);
		}
	}
	const named =
		family.source === 'steam_sync'
			? await getSteamFamilyApps(deps, family.id)
			: await manualFamilyApps(deps, family.memberSteamIds);
	// The family's games count for its owner, so their choices apply; a game Steam did not name
	// cannot be matched to a hidden or adult game and stays.
	const visible = new Set(
		(
			await applyOwnerVisibility(
				deps,
				targetUserId,
				named.flatMap((app) => (app.name ? [{ appId: app.appId, name: app.name }] : []))
			)
		).map((app) => app.appId)
	);
	const apps = named
		.filter((app) => !app.name || visible.has(app.appId))
		.map(({ appId, ownerSteamIds, shareable }) => ({ appId, ownerSteamIds, shareable }));
	return c.json({ memberSteamIds: family.memberSteamIds, apps });
});
