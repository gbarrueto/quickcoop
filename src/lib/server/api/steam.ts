import type { ServerDeps } from '../deps';
import { Hono } from 'hono';
import { getCookie, setCookie, deleteCookie } from 'hono/cookie';
import { and, eq } from 'drizzle-orm';
import { parseSteamCurrency } from '$lib/domain/currency';
import type { GameCard, GamePrice } from '$lib/types';
import { getCachedListings } from '../db/catalog';
import { DuplicateAccountLinkError, saveExternalAccount } from '../db/external-accounts';
import {
	applyGameVisibility,
	getGameVisibility,
	ownerOfStoreAccount,
	type GameVisibility
} from '../db/game-visibility';
import { externalAccounts } from '../db/schema';
import { deleteSteamAccess, getSavedSteamGames, steamIdsWithSavedGames } from '../db/steam-access';
import { deleteSteamFamily } from '../db/steam-family';
import {
	buildSteamGameDetails,
	fetchSteamFriends,
	fetchSteamOwnedGames,
	fetchSteamRegionalPrices,
	getSteamGameRequirements,
	STEAM_PRICE_BATCH,
	searchSteamGames,
	steamHeaderImageUrl,
	type SteamFriend,
	type SteamOwnedGame
} from '../providers/steam';
import { isSteamId64 } from '../providers/utils';
import {
	STEAM_PROOF_COOKIE,
	STEAM_PROOF_LINK_MAX_AGE_SECONDS,
	STEAM_PROOF_TTL_SECONDS,
	findQcoopUsersByAccount,
	finishSteamSignIn,
	getPublicOrigin,
	ndjsonLibraryStream,
	popupCallbackHtml,
	redirectToSteamSignIn,
	signSteamProof,
	stripRequirementsRawText,
	verifySteamProof,
	type ApiEnv
} from './shared';
import { canSeeSteamLibrary, viewerSteamIds } from './steam-access';

const STEAM_LIBRARY_MAX_NEW = 30;

const CONNECT_STEAM_FIRST = 'Connect your Steam account again to load Steam libraries.';
const NOT_YOUR_FRIEND =
	'You can only see the Steam games of your own accounts and of your Steam friends.';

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

function steamAppIds(owned: SteamOwnedGame[]): number[] {
	return [...new Set(owned.map((g) => g.appid).filter((id) => Number.isInteger(id) && id > 0))];
}

function cachedSteamListings(deps: ServerDeps, owned: SteamOwnedGame[]) {
	return getCachedListings(
		deps,
		'steam',
		steamAppIds(owned).map((id) => String(id))
	);
}

/**
 * An owner's Steam games as cards, with catalog details where known, looking up at most
 * `STEAM_LIBRARY_MAX_NEW` games the catalog lacks, without what `visibility` hides.
 */
export async function steamLibraryCards(
	deps: ServerDeps,
	owned: SteamOwnedGame[],
	visibility: GameVisibility,
	cachedMap?: Awaited<ReturnType<typeof getCachedListings>>
): Promise<GameCard[]> {
	const { games: detailed, excludedAppIds } = await buildSteamGameDetails(
		deps,
		steamAppIds(owned),
		{
			maxNew: STEAM_LIBRARY_MAX_NEW,
			// `visibility` decides below, together with the games the owner hid.
			includeNsfw: true,
			cachedMap: cachedMap ?? (await cachedSteamListings(deps, owned))
		}
	);
	const detailedByApp = new Map(detailed.map((g) => [g.appId, g]));
	const games = owned
		.filter((g) => !excludedAppIds.has(g.appid))
		.map((g) => {
			const found = detailedByApp.get(g.appid);
			if (!found) return toBasicSteamCard(g);
			return stripRequirementsRawText({ ...found, playtimeMinutes: g.playtime_forever ?? 0 });
		});
	return applyGameVisibility(deps, visibility, games);
}

/**
 * Steam friends with the QuickCoop account behind each one. A friend who gave QuickCoop access to
 * their Steam account shares their games even when Steam marks them private.
 */
export async function withQcoopFriends(deps: ServerDeps, friends: SteamFriend[]) {
	const friendIds = friends.map((f) => f.steamId);
	const [qcoopBySteamId, withSavedGames] = await Promise.all([
		findQcoopUsersByAccount(deps, 'steam', friendIds),
		steamIdsWithSavedGames(deps, friendIds)
	]);
	return friends.map((f) => ({
		...f,
		isPrivate: f.isPrivate && !withSavedGames.has(f.steamId),
		qcoopUserId: qcoopBySteamId.get(f.steamId)?.userId ?? null,
		qcoopUsername: qcoopBySteamId.get(f.steamId)?.username ?? null
	}));
}

/** Links `steamId` as the user's Steam account, unless another QuickCoop account already has it. */
export async function upsertSteamExternalAccount(
	deps: ServerDeps,
	userId: string,
	steamId: string
): Promise<
	| { ok: true }
	| { ok: false; error: string; code: string; params?: Record<string, string | number> }
> {
	try {
		await saveExternalAccount(deps, userId, 'steam', steamId);
		return { ok: true };
	} catch (err) {
		if (err instanceof DuplicateAccountLinkError) {
			return { ok: false, error: err.message, code: err.code, params: err.params };
		}
		throw err;
	}
}

export const steam = new Hono<ApiEnv>();

const STEAM_CALLBACK_PATH = '/api/steam/callback';

steam.get('/login', (c) => redirectToSteamSignIn(c, STEAM_CALLBACK_PATH));

steam.get('/callback', async (c) => {
	const deps = c.var.deps;
	const origin = getPublicOrigin(c);

	try {
		const steamId = await finishSteamSignIn(c, STEAM_CALLBACK_PATH);
		if (!steamId) {
			return c.html(
				popupCallbackHtml(origin, {
					type: 'steam-auth-error',
					error: 'Steam OpenID verification failed',
					code: 'steam_openid_failed'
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
						error: result.error,
						code: result.code,
						params: result.params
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
				error: 'Could not sign in with Steam.',
				code: 'steam_sign_in_failed'
			})
		);
	}
});

steam.post('/link', async (c) => {
	const deps = c.var.deps;
	const userId = c.get('userId');
	if (!userId)
		return c.json({ error: 'Sign in to QuickCoop first.', code: 'sign_in_required' }, 401);

	const body = (await c.req.json().catch(() => null)) as { steamId?: unknown } | null;
	const steamId = typeof body?.steamId === 'string' ? body.steamId.trim() : '';
	if (!isSteamId64(steamId)) {
		return c.json({ error: 'Invalid steamId' }, 400);
	}

	const proofSteamId = verifySteamProof(getCookie(c, STEAM_PROOF_COOKIE), {
		maxAgeSeconds: STEAM_PROOF_LINK_MAX_AGE_SECONDS
	});
	if (!proofSteamId || proofSteamId !== steamId) {
		return c.json(
			{ error: 'Sign in with Steam again to link this account.', code: 'steam_link_again' },
			403
		);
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
			{
				error: 'A Steam account is already linked. Disconnect it first before linking another.',
				code: 'steam_already_linked'
			},
			409
		);
	}

	const result = await upsertSteamExternalAccount(deps, userId, steamId);
	if (!result.ok) {
		return c.json({ error: result.error, code: result.code, params: result.params }, 409);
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
		// The family and the saved read belong to the user's own Steam account.
		await deleteSteamFamily(deps, userId);
		await deleteSteamAccess(deps, userId);
	}
	deleteCookie(c, STEAM_PROOF_COOKIE, { path: '/' });
	return c.json({ success: true });
});

steam.get('/library', async (c) => {
	const deps = c.var.deps;
	const steamId = c.req.query('steamId')?.trim();
	if (!steamId) return c.json({ error: 'steamId is required' }, 400);
	if (!(await canSeeSteamLibrary(c, steamId))) {
		const signedIn = (await viewerSteamIds(c)).length > 0;
		return c.json(
			{
				error: signedIn ? NOT_YOUR_FRIEND : CONNECT_STEAM_FIRST,
				code: signedIn ? 'steam_not_friend' : 'steam_connect_first'
			},
			signedIn ? 403 : 401
		);
	}

	const enrich = c.req.query('enrich') !== 'false';
	const wantsStream = c.req.query('stream') === '1';

	try {
		const [ownerVisibility, ownedLive] = await Promise.all([
			ownerOfStoreAccount(deps, 'steam', steamId).then((owner) => getGameVisibility(deps, owner)),
			fetchSteamOwnedGames(deps, steamId)
		]);
		let owned = ownedLive;
		let savedAt: number | null = null;
		if (owned.isPrivate) {
			const saved = await getSavedSteamGames(deps, steamId);
			if (saved) {
				owned = {
					isPrivate: false,
					games: saved.games.map((g) => ({
						appid: g.appId,
						name: g.name ?? undefined,
						playtime_forever: g.playtimeMinutes
					}))
				};
				savedAt = saved.syncedAt;
			}
		}
		if (owned.isPrivate || owned.games.length === 0) {
			return c.json({ steamId, isPrivate: owned.isPrivate, savedAt, games: [] as GameCard[] });
		}

		if (!enrich) {
			return c.json({
				steamId,
				isPrivate: false,
				savedAt,
				games: await applyGameVisibility(deps, ownerVisibility, owned.games.map(toBasicSteamCard))
			});
		}

		const ownedGames = owned.games;
		const cachedMap = await cachedSteamListings(deps, ownedGames);
		const uncachedCount = steamAppIds(ownedGames).filter((id) => !cachedMap.has(String(id))).length;

		const buildPayload = async () => ({
			steamId,
			isPrivate: false,
			savedAt,
			games: await steamLibraryCards(deps, ownedGames, ownerVisibility, cachedMap)
		});

		if (wantsStream && uncachedCount > 0) {
			return ndjsonLibraryStream(
				{
					newGames: uncachedCount,
					batchSize: Math.min(uncachedCount, STEAM_LIBRARY_MAX_NEW)
				},
				buildPayload,
				'Failed to load Steam library',
				'steam_library_failed'
			);
		}

		return c.json(await buildPayload());
	} catch (err) {
		console.error('[api/steam/library] failed:', err);
		return c.json({ error: 'Failed to load Steam library', code: 'steam_library_failed' }, 502);
	}
});

steam.get('/friends', async (c) => {
	const deps = c.var.deps;
	const steamId = c.req.query('steamId')?.trim();
	if (!steamId) return c.json({ error: 'steamId is required' }, 400);

	const viewer = await viewerSteamIds(c);
	if (!viewer.includes(steamId)) {
		return c.json(
			{
				error: viewer.length > 0 ? NOT_YOUR_FRIEND : CONNECT_STEAM_FIRST,
				code: viewer.length > 0 ? 'steam_not_friend' : 'steam_connect_first'
			},
			viewer.length > 0 ? 403 : 401
		);
	}

	try {
		const result = await fetchSteamFriends(deps, steamId);
		return c.json({ ...result, friends: await withQcoopFriends(deps, result.friends) });
	} catch (err) {
		console.error('[api/steam/friends] failed:', err);
		return c.json({ error: 'Failed to load Steam friends', code: 'steam_friends_failed' }, 502);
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
			return c.json(
				{ error: 'No minimum PC requirements found for this game', code: 'steam_reqs_not_found' },
				404
			);
		}
		return c.json({ appId, requirements });
	} catch (err) {
		console.error('[api/steam/requirements] failed:', err);
		return c.json({ error: 'Failed to fetch game requirements', code: 'steam_reqs_failed' }, 502);
	}
});

/** Steam prices in `currency` for the apps in `appids` (comma-separated). */
steam.get('/prices', async (c) => {
	const currency = parseSteamCurrency(c.req.query('currency'));
	if (!currency) return c.json({ error: 'Steam does not price in that currency' }, 400);
	const appIds = (c.req.query('appids') ?? '')
		.split(',')
		.map((raw) => Number(raw))
		.filter((id) => Number.isSafeInteger(id) && id > 0);
	if (appIds.length === 0 || appIds.length > STEAM_PRICE_BATCH) {
		return c.json({ error: `Ask for 1 to ${STEAM_PRICE_BATCH} Steam apps` }, 400);
	}

	const prices = await fetchSteamRegionalPrices(c.var.deps, currency, appIds);
	return c.json({
		currency,
		prices: Object.fromEntries(prices) as Record<string, GamePrice | null>
	});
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
		return c.json({ error: 'Steam search failed', code: 'steam_search_failed', results: [] }, 502);
	}
});
