import type { ServerDeps } from '../deps';
import { Hono, type Context } from 'hono';
import { getCookie, setCookie, deleteCookie } from 'hono/cookie';
import { and, eq } from 'drizzle-orm';
import type { GameCard } from '$lib/types';
import { getCachedListings } from '../db/catalog';
import { DuplicateAccountLinkError, saveExternalAccount } from '../db/external-accounts';
import { externalAccounts } from '../db/schema';
import { deleteSteamFamily } from '../db/steam-family';
import {
	buildSteamGameDetails,
	buildSteamOpenIdUrl,
	fetchSteamFriends,
	fetchSteamOwnedGames,
	getSteamGameRequirements,
	searchSteamGames,
	steamHeaderImageUrl,
	verifySteamOpenIdCallback,
	type SteamOwnedGame
} from '../providers/steam';
import {
	STEAM_PROOF_COOKIE,
	STEAM_PROOF_TTL_SECONDS,
	findQcoopUsersByAccount,
	getPublicOrigin,
	ndjsonLibraryStream,
	popupCallbackHtml,
	signSteamProof,
	stripRequirementsRawText,
	verifySteamProof,
	type ApiEnv
} from './shared';

const STEAM_LIBRARY_MAX_NEW = 30;

function toBasicSteamCard(game: SteamOwnedGame): GameCard {
	return {
		appId: game.appid,
		storeGameId: String(game.appid),
		name: game.name ?? `Steam App ${game.appid}`,
		imageUrl: steamHeaderImageUrl(game.appid),
		platform: 'steam',
		tags: [],
		rating: null,
		playtimeMinutes: game.playtime_forever ?? 0
	};
}

async function upsertSteamExternalAccount(
	deps: ServerDeps,
	userId: string,
	steamId: string
): Promise<{ ok: true } | { ok: false; error: string }> {
	try {
		await saveExternalAccount(deps, userId, 'steam', steamId);
		return { ok: true };
	} catch (err) {
		if (err instanceof DuplicateAccountLinkError) return { ok: false, error: err.message };
		throw err;
	}
}

async function callerOwnsSteamId(c: Context<ApiEnv>, steamId: string): Promise<boolean> {
	const deps = c.var.deps;
	if (verifySteamProof(getCookie(c, STEAM_PROOF_COOKIE)) === steamId) return true;
	const userId = c.get('userId');
	if (!userId) return false;
	await deps.ready();
	const linked = await deps.db
		.select({ id: externalAccounts.providerAccountId })
		.from(externalAccounts)
		.where(and(eq(externalAccounts.userId, userId), eq(externalAccounts.provider, 'steam')))
		.get();
	return linked?.id === steamId;
}

export const steam = new Hono<ApiEnv>();

steam.get('/login', (c) => {
	const origin = getPublicOrigin(c);
	return c.redirect(buildSteamOpenIdUrl(origin));
});

steam.get('/callback', async (c) => {
	const deps = c.var.deps;
	const url = new URL(c.req.url);
	const origin = getPublicOrigin(c);
	const expectedReturnTo = `${origin}/api/steam/callback`;

	try {
		const steamId = await verifySteamOpenIdCallback(deps, url.searchParams, expectedReturnTo);
		if (!steamId) {
			return c.html(
				popupCallbackHtml(origin, {
					type: 'steam-auth-error',
					error: 'Steam OpenID verification failed'
				})
			);
		}

		const userId = c.get('userId');
		if (userId) {
			const result = await upsertSteamExternalAccount(deps, userId, steamId);
			if (!result.ok) {
				return c.html(
					popupCallbackHtml(origin, {
						type: 'steam-auth-error',
						error: result.error
					})
				);
			}
		} else {
			setCookie(c, STEAM_PROOF_COOKIE, signSteamProof(steamId), {
				httpOnly: true,
				secure: process.env.NODE_ENV === 'production',
				sameSite: 'Lax',
				path: '/',
				maxAge: STEAM_PROOF_TTL_SECONDS
			});
		}

		return c.html(popupCallbackHtml(origin, { type: 'steam-auth-success', steamId }));
	} catch (err) {
		console.error('[api/steam/callback] failed:', err);
		return c.html(
			popupCallbackHtml(origin, {
				type: 'steam-auth-error',
				error: 'Steam authentication failed'
			})
		);
	}
});

steam.post('/link', async (c) => {
	const deps = c.var.deps;
	const userId = c.get('userId');
	if (!userId) return c.json({ error: 'Authentication required' }, 401);

	const body = (await c.req.json().catch(() => null)) as { steamId?: unknown } | null;
	const steamId = typeof body?.steamId === 'string' ? body.steamId.trim() : '';
	if (!/^\d{17}$/.test(steamId)) {
		return c.json({ error: 'Invalid steamId' }, 400);
	}

	const proofSteamId = verifySteamProof(getCookie(c, STEAM_PROOF_COOKIE));
	if (!proofSteamId || proofSteamId !== steamId) {
		return c.json({ error: 'Steam ownership verification required' }, 403);
	}

	await deps.ready();
	const db = deps.db;

	const existingUserSteam = await db
		.select()
		.from(externalAccounts)
		.where(and(eq(externalAccounts.userId, userId), eq(externalAccounts.provider, 'steam')))
		.get();

	if (existingUserSteam) {
		if (existingUserSteam.providerAccountId === steamId) {
			deleteCookie(c, STEAM_PROOF_COOKIE, { path: '/' });
			return c.json({ linked: true, steamId });
		}
		return c.json(
			{ error: 'A Steam account is already linked. Disconnect it first before linking another.' },
			409
		);
	}

	const result = await upsertSteamExternalAccount(deps, userId, steamId);
	if (!result.ok) {
		return c.json({ error: result.error }, 409);
	}

	deleteCookie(c, STEAM_PROOF_COOKIE, { path: '/' });
	return c.json({ linked: true, steamId });
});

steam.post('/disconnect', async (c) => {
	const deps = c.var.deps;
	const userId = c.get('userId');
	if (userId) {
		await deps.ready();
		await deps.db
			.delete(externalAccounts)
			.where(and(eq(externalAccounts.userId, userId), eq(externalAccounts.provider, 'steam')));
		// The family is built around the user's own Steam account.
		await deleteSteamFamily(deps, userId);
	}
	deleteCookie(c, STEAM_PROOF_COOKIE, { path: '/' });
	return c.json({ success: true });
});

steam.get('/library', async (c) => {
	const deps = c.var.deps;
	const steamId = c.req.query('steamId')?.trim();
	if (!steamId) return c.json({ error: 'steamId is required' }, 400);

	const includeNsfw = c.req.query('includeNsfw') === 'true';
	const enrich = c.req.query('enrich') !== 'false';
	const wantsStream = c.req.query('stream') === '1';

	try {
		const owned = await fetchSteamOwnedGames(deps, steamId);
		if (owned.isPrivate || owned.games.length === 0) {
			return c.json({ steamId, isPrivate: owned.isPrivate, games: [] as GameCard[] });
		}

		if (!enrich) {
			return c.json({ steamId, isPrivate: false, games: owned.games.map(toBasicSteamCard) });
		}

		const uniqueIds = [
			...new Set(owned.games.map((g) => g.appid).filter((id) => Number.isInteger(id) && id > 0))
		];
		const cachedMap = await getCachedListings(
			deps,
			'steam',
			uniqueIds.map((id) => String(id))
		);
		const uncachedCount = uniqueIds.filter((id) => !cachedMap.has(String(id))).length;

		const buildPayload = async () => {
			const { games: detailed, excludedAppIds } = await buildSteamGameDetails(deps, uniqueIds, {
				maxNew: STEAM_LIBRARY_MAX_NEW,
				includeNsfw,
				cachedMap
			});
			const detailedByApp = new Map(detailed.map((g) => [g.appId, g]));

			const games = owned.games
				.filter((g) => !excludedAppIds.has(g.appid))
				.map((g) => {
					const found = detailedByApp.get(g.appid);
					if (found) {
						return stripRequirementsRawText({
							...found,
							playtimeMinutes: g.playtime_forever ?? 0
						});
					}
					return toBasicSteamCard(g);
				});

			return { steamId, isPrivate: false, games };
		};

		if (wantsStream && uncachedCount > 0) {
			return ndjsonLibraryStream(
				{
					newGames: uncachedCount,
					batchSize: Math.min(uncachedCount, STEAM_LIBRARY_MAX_NEW)
				},
				buildPayload,
				'Failed to load Steam library'
			);
		}

		return c.json(await buildPayload());
	} catch (err) {
		console.error('[api/steam/library] failed:', err);
		return c.json({ error: 'Failed to load Steam library' }, 502);
	}
});

steam.get('/friends', async (c) => {
	const deps = c.var.deps;
	const steamId = c.req.query('steamId')?.trim();
	if (!steamId) return c.json({ error: 'steamId is required' }, 400);

	try {
		const result = await fetchSteamFriends(deps, steamId);
		// Only the owner of this Steam account learns which friends are on QuickCoop.
		const qcoopBySteamId = (await callerOwnsSteamId(c, steamId))
			? await findQcoopUsersByAccount(
					deps,
					'steam',
					result.friends.map((f) => f.steamId)
				)
			: new Map<string, { userId: string; username: string }>();
		return c.json({
			...result,
			friends: result.friends.map((f) => ({
				...f,
				qcoopUserId: qcoopBySteamId.get(f.steamId)?.userId ?? null,
				qcoopUsername: qcoopBySteamId.get(f.steamId)?.username ?? null
			}))
		});
	} catch (err) {
		console.error('[api/steam/friends] failed:', err);
		return c.json({ error: 'Failed to load Steam friends' }, 502);
	}
});

steam.get('/requirements', async (c) => {
	const deps = c.var.deps;
	const appId = Number(c.req.query('appId') ?? 0);
	const searchName = c.req.query('searchName')?.trim() || undefined;

	if (!appId && !searchName) {
		return c.json({ error: 'appId or searchName is required' }, 400);
	}

	try {
		const requirements = await getSteamGameRequirements(deps, appId, searchName);
		if (!requirements) {
			return c.json({ error: 'No minimum PC requirements found for this game' }, 404);
		}
		return c.json({ appId, requirements });
	} catch (err) {
		console.error('[api/steam/requirements] failed:', err);
		return c.json({ error: 'Failed to fetch game requirements' }, 502);
	}
});

steam.get('/search', async (c) => {
	const deps = c.var.deps;
	const term = c.req.query('term')?.trim();
	const limit = Math.min(10, Math.max(1, Number(c.req.query('limit') ?? 6)));
	if (!term) return c.json({ results: [] });

	try {
		const results = await searchSteamGames(deps, term, limit);
		return c.json({ results });
	} catch (err) {
		console.error('[api/steam/search] failed:', err);
		return c.json({ error: 'Steam search failed', results: [] }, 502);
	}
});
