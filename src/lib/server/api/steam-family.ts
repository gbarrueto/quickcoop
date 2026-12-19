import { eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import { buildSteamFamily } from '$lib/domain/steam-family';
import type { GameCard } from '$lib/types';
import { getLinkedAccountId } from '../db/accounts';
import { applyOwnerVisibility } from '../db/game-visibility';
import { steamFamilyGroups } from '../db/schema';
import {
	deleteSteamFamily,
	getSteamFamily,
	getSteamFamilyApps,
	writeSteamFamily,
	type SharedFamilyApp,
	type SteamFamilyRecord
} from '../db/steam-family';
import type { ServerDeps } from '../deps';
import {
	fetchSteamFriendIds,
	fetchSteamOwnedGames,
	fetchSteamProfiles,
	resolveSteamAccount
} from '../providers/steam';
import { isSteamId64 } from '../providers/utils';
import {
	onFailure,
	requireLinkedSteam,
	requireUser,
	zodJson,
	zodQuery,
	type ApiEnv
} from './shared';
import { steamLibraryCards } from './steam';

const SIGN_IN_REQUIRED = 'Sign in to set up your Steam family.';
const requireFamilyUser = requireUser(SIGN_IN_REQUIRED, 'family_sign_in');
const requireFamilySteam = requireLinkedSteam(
	SIGN_IN_REQUIRED,
	'family_sign_in',
	'Connect your Steam account to set up your Steam family.',
	'family_steam_required'
);

async function lendableCards(
	deps: ServerDeps,
	apps: SharedFamilyApp[],
	ownSteamId: string
): Promise<GameCard[]> {
	const lendable = apps.filter(
		(app) =>
			app.shareable && app.ownerSteamIds.length > 0 && !app.ownerSteamIds.includes(ownSteamId)
	);
	const cards = await steamLibraryCards(
		deps,
		lendable.map((app) => ({ appId: app.appId, name: app.name })),
		null
	);
	// Steam's family answer is newer than the catalog's flag.
	return cards.map((card) => ({ ...card, familySharing: true }));
}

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

const saveSchema = z.object({ memberSteamIds: z.array(z.string().trim()).max(10) });

export const steamFamily = new Hono<ApiEnv>()
	.get('/', requireFamilySteam, async (c) => {
		const family = await getSteamFamily(c.var.deps, c.get('userId'));
		return c.json({
			family: family
				? await familyPayload(c.var.deps, family, c.get('steamId'), c.get('userId'))
				: null
		});
	})
	.put(
		'/',
		requireFamilySteam,
		zodJson(saveSchema, {
			error: 'Send the members as a list of Steam accounts.',
			code: 'family_invalid_members'
		}),
		async (c) => {
			const userId = c.get('userId');
			const steamId = c.get('steamId');
			const family = await writeSteamFamily(c.var.deps, userId, steamId, {
				source: 'manual',
				memberSteamIds: c.req.valid('json').memberSteamIds
			});
			return c.json({ family: await familyPayload(c.var.deps, family, steamId, userId) });
		}
	)
	.patch(
		'/',
		requireFamilySteam,
		zodJson(z.object({ enabled: z.boolean() }), { error: 'enabled must be true or false.' }),
		async (c) => {
			const { enabled } = c.req.valid('json');
			const deps = c.var.deps;
			await deps.ready();
			const updated = await deps.db
				.update(steamFamilyGroups)
				.set({ enabled, updatedAt: Date.now() })
				.where(eq(steamFamilyGroups.ownerUserId, c.get('userId')))
				.returning({ id: steamFamilyGroups.id });
			if (updated.length === 0) {
				return c.json(
					{ error: 'Set up your Steam family first.', code: 'family_setup_first' },
					404
				);
			}
			return c.json({ enabled });
		}
	)
	.delete('/', requireFamilyUser, async (c) => {
		await deleteSteamFamily(c.var.deps, c.get('userId'));
		return c.json({ success: true });
	})
	.get(
		'/resolve',
		requireFamilyUser,
		onFailure(502, 'family_lookup_failed', 'Could not look up that Steam account.'),
		zodQuery(z.object({ q: z.string().trim().min(1) }), { error: 'q is required' }),
		async (c) => {
			const steamId = await resolveSteamAccount(c.var.deps, c.req.valid('query').q);
			if (!steamId || !isSteamId64(steamId)) return c.json({ profile: null });
			const [profile] = await fetchSteamProfiles(c.var.deps, [steamId]);
			return c.json({ profile: profile ?? null });
		}
	)
	.get('/of/:userId', requireFamilySteam, async (c) => {
		const deps = c.var.deps;
		const targetUserId = c.req.param('userId');
		const family = await getSteamFamily(deps, targetUserId);
		if (!family?.enabled) return c.json({ memberSteamIds: null });

		if (!family.memberSteamIds.includes(c.get('steamId'))) {
			const targetSteamId = await getLinkedAccountId(deps, targetUserId, 'steam');
			const friends = await fetchSteamFriendIds(deps, c.get('steamId'));
			if (!targetSteamId || !friends.has(targetSteamId)) {
				return c.json({ error: 'Forbidden', code: 'forbidden' }, 403);
			}
		}
		const named =
			family.source === 'steam_sync'
				? await getSteamFamilyApps(deps, family.id)
				: await manualFamilyApps(deps, family.memberSteamIds);
		// Games without a name from Steam cannot be matched to hidden or adult lists, so they stay.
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
