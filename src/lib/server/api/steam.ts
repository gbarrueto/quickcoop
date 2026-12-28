import { Hono, type Context } from 'hono';
import { deleteCookie } from 'hono/cookie';
import { z } from 'zod';
import { parseSteamCurrency, type SteamCurrency } from '$lib/domain/currency';
import { isFreePrice } from '$lib/domain/matching';
import { STEAM_WISHLIST_MAX_ACCOUNTS } from '$lib/domain/wishlists';
import type { GameCard, GamePrice } from '$lib/types';
import { findFreeSteamApps, getCachedListings } from '../db/catalog';
import { deleteExternalAccount, getLinkedAccountId, saveExternalAccount } from '../db/accounts';
import {
	applyGameVisibility,
	applyOwnerVisibility,
	applyVisibilityBySteamAccount,
	getSteamAccountVisibility,
	type GameVisibility
} from '../db/game-visibility';
import {
	deleteSteamAccess,
	getSavedSteamGames,
	getSecondarySteamGames,
	steamIdsWithSavedGames
} from '../db/steam-access';
import { deleteSteamFamily } from '../db/steam-family';
import type { ServerDeps } from '../deps';
import { clearSteamProfileImage } from '../profile-image';
import {
	STEAM_PRICE_BATCH,
	buildSteamGameDetails,
	fetchSteamFriends,
	fetchSteamOwnedGames,
	fetchSteamRegionalPrices,
	fetchSteamWishlist,
	getSteamGameRequirements,
	searchSteamGames,
	steamHeaderImageUrl,
	type SteamFriend,
	type SteamWishlistItem
} from '../providers/steam';
import { isSteamId64, mapWithConcurrency } from '../providers/utils';
import {
	PUBLIC_CACHE_CONTROL,
	STEAM_PROOF_COOKIE,
	STEAM_PROOF_LINK_MAX_AGE_SECONDS,
	STEAM_PROOF_TTL_SECONDS,
	findQcoopUsersByAccount,
	mountSteamPopupRoutes,
	onFailure,
	readSteamProof,
	requireUser,
	respondLibrary,
	setHttpOnlyCookie,
	signSteamProof,
	zodJson,
	zodQuery,
	type ApiEnv
} from './shared';
import { canSeeSteamLibrary, viewerSteamIds } from './steam-access';

const STEAM_LIBRARY_MAX_NEW = 30;
const STEAM_WISHLIST_MAX_NEW = 20;
const FREE_GAMES_MAX_APPS = 10_000;
const STEAM_CALLBACK_PATH = '/api/steam/callback';

type SteamCardInput = {
	appId: number;
	name?: string | null;
	playtimeMinutes?: number | null;
};

function steamAccessDenied(c: Context<ApiEnv>, hasViewer: boolean) {
	return c.json(
		{
			error: hasViewer
				? 'You can only see the Steam games of your own accounts and of your Steam friends.'
				: 'Connect your Steam account again to load Steam libraries.',
			code: hasViewer ? 'steam_not_friend' : 'steam_connect_first'
		},
		hasViewer ? 403 : 401
	);
}

function toBasicSteamCard(game: SteamCardInput): GameCard {
	return {
		appId: game.appId,
		storeGameId: String(game.appId),
		name: game.name ?? `Steam App ${game.appId}`,
		imageUrl: steamHeaderImageUrl(game.appId),
		platform: 'steam',
		tags: [],
		rating: null,
		...(game.playtimeMinutes !== undefined ? { playtimeMinutes: game.playtimeMinutes ?? 0 } : {})
	};
}

function steamAppIds(owned: SteamCardInput[]): number[] {
	return [...new Set(owned.map((g) => g.appId).filter((id) => Number.isInteger(id) && id > 0))];
}

function cachedSteamListings(deps: ServerDeps, owned: SteamCardInput[]) {
	return getCachedListings(
		deps,
		'steam',
		steamAppIds(owned).map((id) => String(id))
	);
}

/**
 * An owner's Steam games as cards, with catalog details where known, looking up at most
 * `STEAM_LIBRARY_MAX_NEW` games the catalog lacks. When `visibility` is provided, applies it.
 */
export async function steamLibraryCards(
	deps: ServerDeps,
	owned: SteamCardInput[],
	visibility: GameVisibility | null,
	cachedMap?: Awaited<ReturnType<typeof getCachedListings>>
): Promise<GameCard[]> {
	const detailed = await buildSteamGameDetails(deps, steamAppIds(owned), {
		maxNew: STEAM_LIBRARY_MAX_NEW,
		cachedMap: cachedMap ?? (await cachedSteamListings(deps, owned))
	});
	const detailedByApp = new Map(detailed.map((g) => [g.appId, g]));
	const games = owned.map((g) => {
		const found = detailedByApp.get(g.appId);
		if (!found) return toBasicSteamCard(g);
		return g.playtimeMinutes !== undefined
			? { ...found, playtimeMinutes: g.playtimeMinutes ?? 0 }
			: found;
	});
	return visibility ? applyGameVisibility(deps, visibility, games) : games;
}

/** Steam friends with the QuickCoop account behind each one; saved reads override Steam privacy. */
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
		qcoopUsername: qcoopBySteamId.get(f.steamId)?.username ?? null,
		qcoopProfileImage: qcoopBySteamId.get(f.steamId)?.profileImage ?? null
	}));
}

const steamIdQuerySchema = z.object({ steamId: z.string().trim().min(1) });
const linkBodySchema = z.object({ steamId: z.string().trim().refine(isSteamId64) });
const requirementsQuerySchema = z
	.object({
		appId: z.coerce.number().catch(0),
		searchName: z
			.string()
			.trim()
			.optional()
			.transform((v) => v || undefined)
	})
	.refine((data) => Boolean(data.appId || data.searchName));
const pricesQuerySchema = z.object({
	currency: z
		.string()
		.optional()
		.transform((v) => parseSteamCurrency(v))
		.refine((v): v is SteamCurrency => v !== null, 'Steam does not price in that currency'),
	appids: z
		.string()
		.default('')
		.transform((raw) =>
			raw
				.split(',')
				.map(Number)
				.filter((id) => Number.isSafeInteger(id) && id > 0)
		)
		.refine(
			(ids) => ids.length > 0 && ids.length <= STEAM_PRICE_BATCH,
			`Ask for 1 to ${STEAM_PRICE_BATCH} Steam apps`
		)
});
const freeGamesSchema = z.object({
	appIds: z.array(z.number().int().positive()).max(FREE_GAMES_MAX_APPS)
});
const wishlistsBodySchema = z.object({
	steamIds: z.array(z.string().trim().refine(isSteamId64)).min(1).max(STEAM_WISHLIST_MAX_ACCOUNTS)
});
const searchQuerySchema = z.object({
	term: z.string().trim().optional(),
	limit: z.coerce
		.number()
		.catch(6)
		.transform((n) => Math.min(10, Math.max(1, n)))
});

export const steam = mountSteamPopupRoutes(new Hono<ApiEnv>(), {
	prefix: '',
	callbackPath: STEAM_CALLBACK_PATH,
	errorType: 'steam-auth-error',
	unconfirmed: { error: 'Steam OpenID verification failed', code: 'steam_openid_failed' },
	fallback: { error: 'Could not sign in with Steam.', code: 'steam_sign_in_failed' },
	onVerified: async (c, steamId, reply) => {
		const userId = c.get('userId');
		if (userId) {
			const prevSteamId = await getLinkedAccountId(c.var.deps, userId, 'steam');
			await saveExternalAccount(c.var.deps, userId, 'steam', steamId);
			if (prevSteamId && prevSteamId !== steamId) {
				await clearSteamProfileImage(c.var.deps, userId);
			}
		} else {
			setHttpOnlyCookie(c, STEAM_PROOF_COOKIE, signSteamProof(steamId), STEAM_PROOF_TTL_SECONDS);
		}
		return reply({ type: 'steam-auth-success', steamId });
	}
})
	.post(
		'/link',
		requireUser('Sign in to QuickCoop first.', 'sign_in_required'),
		zodJson(linkBodySchema, { error: 'Invalid steamId' }),
		async (c) => {
			const deps = c.var.deps;
			const userId = c.get('userId');
			const { steamId } = c.req.valid('json');
			const proofSteamId = readSteamProof(c, STEAM_PROOF_LINK_MAX_AGE_SECONDS);
			if (!proofSteamId || proofSteamId !== steamId) {
				return c.json(
					{ error: 'Sign in with Steam again to link this account.', code: 'steam_link_again' },
					403
				);
			}

			const existingSteamId = await getLinkedAccountId(deps, userId, 'steam');
			if (existingSteamId) {
				if (existingSteamId === steamId) {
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

			await saveExternalAccount(deps, userId, 'steam', steamId);
			deleteCookie(c, STEAM_PROOF_COOKIE, { path: '/' });
			return c.json({ linked: true, steamId });
		}
	)
	.post('/disconnect', async (c) => {
		const deps = c.var.deps;
		const userId = c.get('userId');
		if (userId) {
			await deleteExternalAccount(deps, userId, 'steam');
			// The family, saved read and Steam-sourced avatar belong to the user's own Steam account.
			await deleteSteamFamily(deps, userId);
			await deleteSteamAccess(deps, userId);
			await clearSteamProfileImage(deps, userId);
		}
		deleteCookie(c, STEAM_PROOF_COOKIE, { path: '/' });
		return c.json({ success: true });
	})
	.get(
		'/library',
		onFailure(502, 'steam_library_failed', 'Failed to load Steam library'),
		zodQuery(steamIdQuerySchema, { error: 'steamId is required' }),
		async (c) => {
			const deps = c.var.deps;
			const { steamId } = c.req.valid('query');
			if (!(await canSeeSteamLibrary(c, steamId))) {
				return steamAccessDenied(c, (await viewerSteamIds(c)).length > 0);
			}

			const enrich = c.req.query('enrich') !== 'false';
			const wantsStream = c.req.query('stream') === '1';

			const [ownerVisibility, ownedLive] = await Promise.all([
				getSteamAccountVisibility(deps, steamId),
				fetchSteamOwnedGames(deps, steamId, { withBorrowed: true })
			]);
			const toCardInput = (g: (typeof ownedLive.games)[number]): SteamCardInput => ({
				appId: g.appid,
				name: g.name,
				playtimeMinutes: g.playtime_forever ?? 0
			});
			let ownedGames = ownedLive.games.map(toCardInput);
			const borrowedGames = ownedLive.borrowed.map(toCardInput);
			let isPrivate = ownedLive.isPrivate;
			let savedAt: number | null = null;
			if (isPrivate) {
				const userId = c.get('userId');
				const saved =
					(await getSavedSteamGames(deps, steamId)) ??
					(userId ? await getSecondarySteamGames(deps, userId, steamId) : null);
				if (saved) {
					isPrivate = false;
					ownedGames = saved.games.map((g) => ({
						appId: g.appId,
						name: g.name,
						playtimeMinutes: g.playtimeMinutes
					}));
					savedAt = saved.syncedAt;
				}
			}
			if (isPrivate || ownedGames.length + borrowedGames.length === 0) {
				return c.json({
					steamId,
					isPrivate,
					savedAt,
					games: [] as GameCard[],
					borrowed: [] as GameCard[]
				});
			}
			const allGames = [...ownedGames, ...borrowedGames];
			const borrowedIds = new Set(borrowedGames.map((game) => game.appId));
			const payload = (cards: GameCard[]) => ({
				steamId,
				isPrivate: false,
				savedAt,
				games: cards.filter((card) => !borrowedIds.has(card.appId)),
				borrowed: cards.filter((card) => borrowedIds.has(card.appId))
			});
			if (!enrich) {
				return c.json(
					payload(await applyGameVisibility(deps, ownerVisibility, allGames.map(toBasicSteamCard)))
				);
			}

			const cachedMap = await cachedSteamListings(deps, allGames);
			const uncachedCount = steamAppIds(allGames).filter((id) => !cachedMap.has(String(id))).length;
			return respondLibrary(c, {
				pendingCount: uncachedCount,
				maxNew: STEAM_LIBRARY_MAX_NEW,
				wantsStream,
				errorMessage: 'Failed to load Steam library',
				errorCode: 'steam_library_failed',
				buildPayload: async () =>
					payload(await steamLibraryCards(deps, allGames, ownerVisibility, cachedMap))
			});
		}
	)
	.post(
		'/free-games',
		onFailure(502, 'steam_library_failed', 'Failed to load Steam library'),
		zodJson(freeGamesSchema, { error: 'Send the Steam apps as a list of ids.' }),
		async (c) => {
			const deps = c.var.deps;
			const userId = c.get('userId');
			if (!userId && (await viewerSteamIds(c)).length === 0) return steamAccessDenied(c, false);

			const appIds = [...new Set(c.req.valid('json').appIds)];
			const { known, free } = await findFreeSteamApps(deps, appIds);
			const unknown = appIds.filter((id) => !known.has(id)).slice(0, STEAM_LIBRARY_MAX_NEW);
			const cards = await buildSteamGameDetails(deps, [...free, ...unknown], {
				maxNew: STEAM_LIBRARY_MAX_NEW
			});
			const games = cards.filter((game) => isFreePrice(game.price));
			return c.json({ games: await applyOwnerVisibility(deps, userId, games) });
		}
	)
	.post(
		'/wishlists',
		onFailure(502, 'steam_wishlists_failed', 'Failed to load Steam wishlists'),
		zodJson(wishlistsBodySchema, {
			error: `Send between 1 and ${STEAM_WISHLIST_MAX_ACCOUNTS} Steam accounts.`
		}),
		async (c) => {
			c.header('Cache-Control', 'private, no-store');
			const deps = c.var.deps;
			const userId = c.get('userId');
			const viewer = await viewerSteamIds(c);
			if (!userId && viewer.length === 0) return steamAccessDenied(c, false);

			const uniqueIds = [...new Set(c.req.valid('json').steamIds)];
			const allowedIds = (
				await mapWithConcurrency(uniqueIds, 4, async (steamId) =>
					(await canSeeSteamLibrary(c, steamId)) ? steamId : null
				)
			).filter((id): id is string => id !== null);
			if (allowedIds.length === 0) return steamAccessDenied(c, true);

			const fetched = await mapWithConcurrency(allowedIds, 4, async (steamId) => ({
				steamId,
				items: await fetchSteamWishlist(deps, steamId)
			}));

			const appDemand = new Map<number, { count: number; bestPriority: number }>();
			for (const { items } of fetched) {
				for (const item of items) {
					const rank = item.priority > 0 ? item.priority : Number.POSITIVE_INFINITY;
					const prev = appDemand.get(item.appId);
					if (prev) {
						prev.count += 1;
						if (rank < prev.bestPriority) prev.bestPriority = rank;
					} else {
						appDemand.set(item.appId, { count: 1, bestPriority: rank });
					}
				}
			}
			if (appDemand.size === 0) {
				return c.json({
					games: [] as GameCard[],
					wishlists: {} as Record<string, SteamWishlistItem[]>
				});
			}

			const orderedAppIds = [...appDemand.entries()]
				.toSorted(([idA, a], [idB, b]) => {
					const priorityCmp =
						a.bestPriority === b.bestPriority ? 0 : a.bestPriority < b.bestPriority ? -1 : 1;
					return b.count - a.count || priorityCmp || idA - idB;
				})
				.map(([appId]) => appId);

			const catalogCards = await buildSteamGameDetails(deps, orderedAppIds, {
				maxNew: STEAM_WISHLIST_MAX_NEW
			});
			const viewerCards = await applyOwnerVisibility(deps, userId, catalogCards);
			const cardByAppId = new Map(viewerCards.map((card) => [card.appId, card]));

			const namedByAccount = new Map<string, Array<SteamWishlistItem & { name: string }>>();
			for (const { steamId, items } of fetched) {
				const named = items.flatMap((item) => {
					const card = cardByAppId.get(item.appId);
					return card ? [{ ...item, name: card.name }] : [];
				});
				if (named.length > 0) namedByAccount.set(steamId, named);
			}

			const visibleByAccount = await applyVisibilityBySteamAccount(deps, namedByAccount);
			const wishlists: Record<string, SteamWishlistItem[]> = {};
			const referencedAppIds = new Set<number>();
			for (const [steamId, items] of visibleByAccount) {
				if (items.length === 0) continue;
				wishlists[steamId] = items.map(({ appId, priority, dateAdded }) => {
					referencedAppIds.add(appId);
					return { appId, priority, dateAdded };
				});
			}
			const games = viewerCards.filter((card) => referencedAppIds.has(card.appId));
			return c.json({ games, wishlists });
		}
	)
	.get(
		'/friends',
		onFailure(502, 'steam_friends_failed', 'Failed to load Steam friends'),
		zodQuery(steamIdQuerySchema, { error: 'steamId is required' }),
		async (c) => {
			const { steamId } = c.req.valid('query');
			const viewer = await viewerSteamIds(c);
			if (!viewer.includes(steamId)) {
				return steamAccessDenied(c, viewer.length > 0);
			}
			const result = await fetchSteamFriends(c.var.deps, steamId);
			return c.json({ ...result, friends: await withQcoopFriends(c.var.deps, result.friends) });
		}
	)
	.get(
		'/requirements',
		onFailure(502, 'steam_reqs_failed', 'Failed to fetch game requirements'),
		zodQuery(requirementsQuerySchema, { error: 'appId or searchName is required' }),
		async (c) => {
			const { appId, searchName } = c.req.valid('query');
			const requirements = await getSteamGameRequirements(c.var.deps, appId, searchName);
			if (!requirements) {
				return c.json(
					{ error: 'No minimum PC requirements found for this game', code: 'steam_reqs_not_found' },
					404
				);
			}
			c.header('Cache-Control', PUBLIC_CACHE_CONTROL);
			return c.json({ appId, requirements });
		}
	)
	.get(
		'/prices',
		zodQuery(pricesQuerySchema, (issues) => ({ error: issues[0]?.message ?? 'Invalid query' })),
		async (c) => {
			const { currency, appids } = c.req.valid('query');
			const prices = await fetchSteamRegionalPrices(c.var.deps, currency, appids);
			return c.json({
				currency,
				prices: Object.fromEntries(prices) as Record<string, GamePrice | null>
			});
		}
	)
	.get(
		'/search',
		onFailure(502, 'steam_search_failed', 'Steam search failed', { results: [] }),
		zodQuery(searchQuerySchema, { error: 'Invalid search query' }),
		async (c) => {
			const { term, limit } = c.req.valid('query');
			if (!term) return c.json({ results: [] });
			const results = await searchSteamGames(c.var.deps, term, limit);
			if (results.length > 0) c.header('Cache-Control', PUBLIC_CACHE_CONTROL);
			return c.json({ results });
		}
	);
