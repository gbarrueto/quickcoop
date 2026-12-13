import { Hono, type Context } from 'hono';
import { getCookie, setCookie, deleteCookie } from 'hono/cookie';
import { z } from 'zod';
import { and, eq, inArray } from 'drizzle-orm';
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import type { GameCard } from '$lib/types';
import { getAuth } from '../auth';
import { ensureDbSchema, getDb } from '../db/client';
import {
	getCachedListings,
	getCatalogCurationReport,
	getCatalogRecommendations,
	getUserLibraryByProvider,
	patchListingCuration,
	replaceUserGamesByProvider,
	type CurationMissingFilter
} from '../db/catalog';
import { deleteCache, getCache, setCache } from '../db/kv-cache';
import { externalAccounts, user as userTable } from '../db/schema';
import {
	buildSteamGameDetails,
	buildSteamOpenIdUrl,
	fetchSteamFriends,
	fetchSteamOwnedGames,
	fetchTrendingMultiplayer,
	getSteamGameRequirements,
	searchSteamGames,
	verifySteamOpenIdCallback,
	type SteamOwnedGame
} from '../providers/steam';
import {
	assertEpicAccountAvailable,
	countPendingEpicPublicEnrichment,
	deleteEpicAccount,
	DuplicateAccountLinkError,
	EpicAuthCodeError,
	exchangeEpicAuthCode,
	fetchEpicCatalogBulkForSync,
	fetchEpicFriends,
	fetchEpicLibraryRecords,
	getEpicAccountSnapshot,
	loadEpicGamesFromSnapshot,
	persistEpicBasicListings,
	revokeEpicAccessToken,
	saveEpicSnapshot,
	type EpicFriend,
	type EpicTokenResponse
} from '../providers/epic';
import { fetchGamePassCatalog } from '../providers/gamepass';
import { enrichGameMetadata } from '../providers/enrichment';
import { mapWithConcurrency } from '../providers/utils';
import { hashIdFromString } from '$lib/domain/matching';

const EPIC_SESSION_COOKIE = 'qcoop_epic_session';
const EPIC_GUEST_SNAPSHOT_TTL = 7 * 24 * 60 * 60; // 7 days
const EPIC_GUEST_MIGRATE_MAX_AGE_MS = 60 * 60 * 1000; // 60 minutes (limits shared-PC link window)
const STEAM_PROOF_COOKIE = 'qcoop_steam_proof';
const STEAM_PROOF_TTL_SECONDS = 24 * 60 * 60; // 24 hours

type EpicGuestSnapshot = {
	accountId: string;
	displayName: string | null;
	storeGameIds: string[];
	friends: EpicFriend[];
	friendsSynced: boolean;
	syncedAt: number;
};

type ResolvedEpicCaller =
	| {
			kind: 'user';
			userId: string;
			accountId: string;
			displayName: string | null;
			friends: EpicFriend[];
			friendsSynced: boolean;
			lastSyncedAt: number | null;
	  }
	| {
			kind: 'guest';
			sessionId: string;
			accountId: string;
			displayName: string | null;
			storeGameIds: string[];
			friends: EpicFriend[];
			friendsSynced: boolean;
			lastSyncedAt: number;
	  };

type ApiEnv = {
	Variables: {
		userId: string | null;
		user: { id: string; email: string; name: string; isAnonymous?: boolean } | null;
	};
};

const STEAM_LIBRARY_MAX_NEW = 30;
const EPIC_LIBRARY_MAX_NEW = 35;

function ndjsonLibraryStream<T>(
	progress: { newGames: number; batchSize: number },
	work: () => Promise<T>,
	errorMessage: string
): Response {
	const encoder = new TextEncoder();
	const stream = new ReadableStream<Uint8Array>({
		async start(controller) {
			try {
				controller.enqueue(
					encoder.encode(`${JSON.stringify({ type: 'progress', ...progress })}\n`)
				);
				const data = await work();
				controller.enqueue(encoder.encode(`${JSON.stringify({ type: 'done', data })}\n`));
			} catch (err) {
				console.error('[api/library-stream] failed:', err);
				controller.enqueue(
					encoder.encode(`${JSON.stringify({ type: 'error', status: 502, error: errorMessage })}\n`)
				);
			} finally {
				controller.close();
			}
		}
	});
	return new Response(stream, {
		headers: {
			'Content-Type': 'application/x-ndjson; charset=utf-8',
			'Cache-Control': 'no-cache, no-transform',
			'X-Accel-Buffering': 'no'
		}
	});
}

function stripRequirementsRawText(game: GameCard): GameCard {
	if (!game.requirements) return game;
	const { rawText: _rawText, ...summary } = game.requirements;
	return {
		...game,
		requirements: Object.keys(summary).length > 0 ? summary : null
	};
}

function toBasicSteamCard(game: SteamOwnedGame): GameCard {
	return {
		appId: game.appid,
		storeGameId: String(game.appid),
		name: game.name ?? `Steam App ${game.appid}`,
		imageUrl: `https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/${game.appid}/header.jpg`,
		platform: 'steam',
		tags: [],
		rating: null,
		players: null,
		playtimeMinutes: game.playtime_forever ?? 0
	};
}

async function upsertSteamExternalAccount(
	userId: string,
	steamId: string
): Promise<{ ok: true } | { ok: false; error: string }> {
	await ensureDbSchema();
	const db = getDb();

	const conflict = await db
		.select()
		.from(externalAccounts)
		.where(
			and(eq(externalAccounts.provider, 'steam'), eq(externalAccounts.providerAccountId, steamId))
		)
		.get();

	if (conflict && conflict.userId !== userId) {
		return {
			ok: false,
			error: 'This Steam account is already linked to another QuickCoop user.'
		};
	}

	const now = Date.now();
	await db
		.insert(externalAccounts)
		.values({
			id: conflict?.id ?? randomUUID(),
			userId,
			provider: 'steam',
			providerAccountId: steamId,
			lastSyncedAt: now,
			createdAt: now
		})
		.onConflictDoUpdate({
			target: [externalAccounts.userId, externalAccounts.provider],
			set: { providerAccountId: steamId, lastSyncedAt: now }
		});

	return { ok: true };
}

function safeEqualStrings(a: string, b: string): boolean {
	const bufA = Buffer.from(a);
	const bufB = Buffer.from(b);
	if (bufA.length !== bufB.length) return false;
	return timingSafeEqual(bufA, bufB);
}

function getProofSigningSecret(): string {
	const secret = process.env.BETTER_AUTH_SECRET?.trim() || process.env.TOKEN_ENCRYPTION_KEY?.trim();
	if (secret) return secret;
	if (process.env.NODE_ENV === 'production') {
		throw new Error('BETTER_AUTH_SECRET or TOKEN_ENCRYPTION_KEY must be set in production');
	}
	return 'dev-only-secret-change-in-production-32b';
}

function signSteamProof(steamId: string): string {
	const expiresAt = Date.now() + STEAM_PROOF_TTL_SECONDS * 1000;
	const payload = `${steamId}.${expiresAt}`;
	const sig = createHmac('sha256', getProofSigningSecret()).update(payload).digest('hex');
	return `${payload}.${sig}`;
}

function verifySteamProof(token: string | undefined): string | null {
	if (!token) return null;
	const parts = token.split('.');
	if (parts.length !== 3) return null;
	const [steamId, expiresRaw, sig] = parts;
	if (!/^\d{17}$/.test(steamId)) return null;
	const expiresAt = Number(expiresRaw);
	if (!Number.isFinite(expiresAt) || Date.now() > expiresAt) return null;

	const expectedSig = createHmac('sha256', getProofSigningSecret())
		.update(`${steamId}.${expiresRaw}`)
		.digest('hex');
	if (!safeEqualStrings(sig, expectedSig)) return null;
	return steamId;
}

function getPublicOrigin(c: Context<ApiEnv>): string {
	const envUrl = process.env.PUBLIC_APP_URL?.trim();
	if (envUrl) {
		try {
			return new URL(envUrl).origin;
		} catch {
			// Ignore malformed PUBLIC_APP_URL
		}
	}
	const fwdHost = c.req.header('x-forwarded-host')?.split(',')[0]?.trim();
	if (fwdHost) {
		const fwdProto = c.req.header('x-forwarded-proto')?.split(',')[0]?.trim() || 'https';
		try {
			return new URL(`${fwdProto}://${fwdHost}`).origin;
		} catch {
			// Ignore malformed forwarded headers
		}
	}
	return new URL(c.req.url).origin;
}

async function readGuestEpicSnapshot(
	sessionId: string | undefined
): Promise<EpicGuestSnapshot | null> {
	if (!sessionId) return null;
	return getCache<EpicGuestSnapshot>(`epic:snapshot:${sessionId}`, { skipL1: true });
}

async function clearGuestEpicSnapshot(c: Context<ApiEnv>): Promise<void> {
	const sessionId = getCookie(c, EPIC_SESSION_COOKIE);
	if (!sessionId) return;
	await Promise.all([
		deleteCache(`epic:snapshot:${sessionId}`),
		deleteCache(`epic:ephemeral:${sessionId}`)
	]);
	deleteCookie(c, EPIC_SESSION_COOKIE, { path: '/' });
}

async function resolveCallerEpicSnapshot(c: Context<ApiEnv>): Promise<ResolvedEpicCaller | null> {
	const userId = c.get('userId');
	if (userId) {
		const snapshot = await getEpicAccountSnapshot(userId);
		if (!snapshot) return null;
		return {
			kind: 'user',
			userId,
			accountId: snapshot.accountId,
			displayName: snapshot.displayName,
			friends: snapshot.friends ?? [],
			friendsSynced: snapshot.friends !== null,
			lastSyncedAt: snapshot.lastSyncedAt
		};
	}

	const sessionId = getCookie(c, EPIC_SESSION_COOKIE);
	if (!sessionId) return null;
	const guest = await readGuestEpicSnapshot(sessionId);
	if (!guest) return null;
	return {
		kind: 'guest',
		sessionId,
		accountId: guest.accountId,
		displayName: guest.displayName,
		storeGameIds: guest.storeGameIds,
		friends: guest.friends,
		friendsSynced: guest.friendsSynced,
		lastSyncedAt: guest.syncedAt
	};
}

async function callerOwnsSteamId(c: Context<ApiEnv>, steamId: string): Promise<boolean> {
	if (verifySteamProof(getCookie(c, STEAM_PROOF_COOKIE)) === steamId) return true;
	const userId = c.get('userId');
	if (!userId) return false;
	await ensureDbSchema();
	const linked = await getDb()
		.select({ id: externalAccounts.providerAccountId })
		.from(externalAccounts)
		.where(and(eq(externalAccounts.userId, userId), eq(externalAccounts.provider, 'steam')))
		.get();
	return linked?.id === steamId;
}

/** Maps store account ids to the QuickCoop users that linked them, in chunked queries. */
async function findQcoopUsersByAccount(
	provider: 'steam' | 'epic',
	accountIds: string[]
): Promise<Map<string, { userId: string; username: string }>> {
	const found = new Map<string, { userId: string; username: string }>();
	if (accountIds.length === 0) return found;
	await ensureDbSchema();
	const db = getDb();
	for (let i = 0; i < accountIds.length; i += 200) {
		const matches = await db
			.select({
				providerAccountId: externalAccounts.providerAccountId,
				userId: externalAccounts.userId,
				username: userTable.name
			})
			.from(externalAccounts)
			.innerJoin(userTable, eq(externalAccounts.userId, userTable.id))
			.where(
				and(
					eq(externalAccounts.provider, provider),
					inArray(externalAccounts.providerAccountId, accountIds.slice(i, i + 200))
				)
			);
		for (const m of matches) {
			found.set(m.providerAccountId, { userId: m.userId, username: m.username });
		}
	}
	return found;
}

function escapeJsString(value: string): string {
	return JSON.stringify(value).replace(/</g, '\\u003c');
}

function popupCallbackHtml(origin: string, payload: Record<string, unknown>): string {
	return `<!doctype html>
<html>
<head><meta charset="utf-8"><title>QCoop Auth</title></head>
<body style="background:#171626;color:#f2f2f2;font-family:system-ui,sans-serif;display:grid;place-items:center;height:100vh;margin:0">
  <p>Authentication complete. You can close this window.</p>
  <script>
    try {
      if (window.opener) {
        window.opener.postMessage(${escapeJsString(JSON.stringify(payload))}, ${escapeJsString(origin)});
      }
    } catch (e) {}
    window.close();
  </script>
</body>
</html>`;
}

export const api = new Hono<ApiEnv>().basePath('/api');

const PUBLIC_API_PREFIXES = [
	'/api/auth',
	'/api/trending',
	'/api/gamepass',
	'/api/steam/search',
	'/api/steam/requirements',
	'/api/catalog/',
	'/api/admin/'
];

// Resolve Better Auth session only on session-aware routes that actually carry a cookie
api.use('*', async (c, next) => {
	c.set('userId', null);
	c.set('user', null);

	const cookieHeader = c.req.header('cookie') ?? '';
	const isPublic =
		PUBLIC_API_PREFIXES.some((prefix) => c.req.path.startsWith(prefix)) ||
		(c.req.path === '/api/steam/library' && c.req.query('enrich') === 'false');

	if (!isPublic && cookieHeader.includes('better-auth.session_token')) {
		try {
			await ensureDbSchema();
			const session = await getAuth().api.getSession({ headers: c.req.raw.headers });
			if (session?.user) {
				c.set('userId', session.user.id);
				c.set('user', {
					id: session.user.id,
					email: session.user.email,
					name: session.user.name,
					isAnonymous: (session.user as { isAnonymous?: boolean }).isAnonymous ?? false
				});
			}
		} catch {
			// Anonymous visitor without valid session cookie
		}
	}

	await next();
});

// ---------------------------------------------------------------------------
// Guest discard & Better Auth pass-through
// ---------------------------------------------------------------------------
api.post('/auth/discard-guest', async (c) => {
	deleteCookie(c, STEAM_PROOF_COOKIE, { path: '/' });
	await clearGuestEpicSnapshot(c);
	return c.json({ discarded: true });
});

api.all('/auth/*', async (c) => {
	await ensureDbSchema();
	return getAuth().handler(c.req.raw);
});

// ---------------------------------------------------------------------------
// Current user profile & linked external accounts
// ---------------------------------------------------------------------------
api.get('/me', async (c) => {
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
		await ensureDbSchema();
		const db = getDb();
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

	const proofSteamId = verifySteamProof(getCookie(c, STEAM_PROOF_COOKIE));
	const guestEpic = await readGuestEpicSnapshot(getCookie(c, EPIC_SESSION_COOKIE));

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

const specsSchema = z.object({
	os: z.string().min(1),
	cpuTier: z.number().int().min(1).max(5),
	gpuTier: z.number().int().min(1).max(5),
	ramGb: z.number().positive(),
	vramGb: z.number().nonnegative(),
	storageGb: z.number().positive()
});

api.patch('/me/specs', async (c) => {
	const userId = c.get('userId');
	if (!userId) return c.json({ saved: false }, 200);

	const parsed = specsSchema.safeParse(await c.req.json().catch(() => null));
	if (!parsed.success) return c.json({ error: 'Invalid specs payload' }, 400);

	await ensureDbSchema();
	await getDb()
		.update(userTable)
		.set({ playerSpecsJson: JSON.stringify(parsed.data), updatedAt: new Date() })
		.where(eq(userTable.id, userId));

	return c.json({ saved: true });
});

// ---------------------------------------------------------------------------
// Steam routes (unified, backed by Turso catalog cache)
// ---------------------------------------------------------------------------
api.get('/steam/login', (c) => {
	const origin = getPublicOrigin(c);
	return c.redirect(buildSteamOpenIdUrl(origin));
});

api.get('/steam/callback', async (c) => {
	const url = new URL(c.req.url);
	const origin = getPublicOrigin(c);
	const expectedReturnTo = `${origin}/api/steam/callback`;

	try {
		const steamId = await verifySteamOpenIdCallback(url.searchParams, expectedReturnTo);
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
			const result = await upsertSteamExternalAccount(userId, steamId);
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

api.post('/steam/link', async (c) => {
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

	await ensureDbSchema();
	const db = getDb();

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

	const result = await upsertSteamExternalAccount(userId, steamId);
	if (!result.ok) {
		return c.json({ error: result.error }, 409);
	}

	deleteCookie(c, STEAM_PROOF_COOKIE, { path: '/' });
	return c.json({ linked: true, steamId });
});

api.post('/steam/disconnect', async (c) => {
	const userId = c.get('userId');
	if (userId) {
		await ensureDbSchema();
		await getDb()
			.delete(externalAccounts)
			.where(and(eq(externalAccounts.userId, userId), eq(externalAccounts.provider, 'steam')));
	}
	deleteCookie(c, STEAM_PROOF_COOKIE, { path: '/' });
	return c.json({ success: true });
});

api.get('/steam/library', async (c) => {
	const steamId = c.req.query('steamId')?.trim();
	if (!steamId) return c.json({ error: 'steamId is required' }, 400);

	const includeNsfw = c.req.query('includeNsfw') === 'true';
	const enrich = c.req.query('enrich') !== 'false';
	const wantsStream = c.req.query('stream') === '1';

	try {
		const owned = await fetchSteamOwnedGames(steamId);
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
			'steam',
			uniqueIds.map((id) => String(id))
		);
		const uncachedCount = uniqueIds.filter((id) => !cachedMap.has(String(id))).length;

		const buildPayload = async () => {
			const { games: detailed, excludedAppIds } = await buildSteamGameDetails(uniqueIds, {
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

api.get('/steam/friends', async (c) => {
	const steamId = c.req.query('steamId')?.trim();
	if (!steamId) return c.json({ error: 'steamId is required' }, 400);

	try {
		const result = await fetchSteamFriends(steamId);
		// Only the owner of this Steam account learns which friends are on QuickCoop.
		const qcoopBySteamId = (await callerOwnsSteamId(c, steamId))
			? await findQcoopUsersByAccount(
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

api.get('/steam/requirements', async (c) => {
	const appId = Number(c.req.query('appId') ?? 0);
	const searchName = c.req.query('searchName')?.trim() || undefined;

	if (!appId && !searchName) {
		return c.json({ error: 'appId or searchName is required' }, 400);
	}

	try {
		const requirements = await getSteamGameRequirements(appId, searchName);
		if (!requirements) {
			return c.json({ error: 'No minimum PC requirements found for this game' }, 404);
		}
		return c.json({ appId, requirements });
	} catch (err) {
		console.error('[api/steam/requirements] failed:', err);
		return c.json({ error: 'Failed to fetch game requirements' }, 502);
	}
});

api.get('/steam/search', async (c) => {
	const term = c.req.query('term')?.trim();
	const limit = Math.min(10, Math.max(1, Number(c.req.query('limit') ?? 6)));
	if (!term) return c.json({ results: [] });

	try {
		const results = await searchSteamGames(term, limit);
		return c.json({ results });
	} catch (err) {
		console.error('[api/steam/search] failed:', err);
		return c.json({ error: 'Steam search failed', results: [] }, 502);
	}
});

// ---------------------------------------------------------------------------
// Epic Games routes (zero-token one-shot sync + immediate session revocation)
// ---------------------------------------------------------------------------
const epicSyncSchema = z.object({
	authorizationCode: z
		.string()
		.trim()
		.regex(/^[a-f0-9]{16,64}$/i, 'Invalid Epic authorization code format')
});

async function handleEpicSync(c: Context<ApiEnv>) {
	const contentType = c.req.header('content-type') ?? '';
	if (!contentType.toLowerCase().includes('application/json')) {
		return c.json({ error: 'Content-Type must be application/json' }, 415);
	}

	const parsed = epicSyncSchema.safeParse(await c.req.json().catch(() => null));
	if (!parsed.success) return c.json({ error: 'Missing or invalid authorizationCode' }, 400);

	try {
		const tokens: EpicTokenResponse = await exchangeEpicAuthCode(parsed.data.authorizationCode);
		const userId = c.get('userId');

		// Phase 1A (authenticated): fetch Epic data and immediately revoke the transient token
		// BEFORE performing any database writes so the live token window stays minimal.
		let libraryResult: Awaited<ReturnType<typeof fetchEpicLibraryRecords>>;
		let friendsResult: { ok: true; friends: EpicFriend[] } | { ok: false; friends: EpicFriend[] };
		let prefetchedBulk: Awaited<ReturnType<typeof fetchEpicCatalogBulkForSync>>;

		try {
			if (userId) {
				await assertEpicAccountAvailable(userId, tokens.account_id);
			}

			[libraryResult, friendsResult] = await Promise.all([
				fetchEpicLibraryRecords(tokens.access_token),
				fetchEpicFriends(tokens.access_token, tokens.account_id)
					.then((friends) => ({ ok: true as const, friends }))
					.catch((err) => {
						console.error(
							'[api/epic/sync] friends fetch failed (library preserved):',
							err instanceof Error ? err.message : 'unknown error'
						);
						return { ok: false as const, friends: [] as EpicFriend[] };
					})
			]);

			prefetchedBulk = await fetchEpicCatalogBulkForSync(
				tokens.access_token,
				libraryResult.records
			);
		} finally {
			// Actively kill the transient Epic session token before any DB persistence
			await revokeEpicAccessToken(tokens.access_token);
		}

		// Phase 1B (zero live token): persist all basic listings + user/guest snapshot
		const { storeGameIds, listingIds, gamesCount } = await persistEpicBasicListings(
			libraryResult.records,
			prefetchedBulk
		);
		const syncedAt = Date.now();

		if (userId) {
			const saved = await saveEpicSnapshot(userId, {
				accountId: tokens.account_id,
				displayName: tokens.displayName ?? null,
				friends: friendsResult.friends,
				friendsSynced: friendsResult.ok,
				syncedAt
			});
			await replaceUserGamesByProvider(
				userId,
				'epic',
				listingIds.map((listingId) => ({ listingId })),
				{ preserveExistingOnTruncated: libraryResult.truncated }
			);
			await clearGuestEpicSnapshot(c);

			return c.json({
				success: true,
				accountId: saved.accountId,
				displayName: saved.displayName,
				gamesCount,
				friendsCount: saved.friends?.length ?? 0,
				friendsSynced: friendsResult.ok,
				lastSyncedAt: syncedAt
			});
		}

		// Guest visitor: preserve existing guest friends if friends fetch failed for same account
		const prevSessionId = getCookie(c, EPIC_SESSION_COOKIE);
		const prevGuest = await readGuestEpicSnapshot(prevSessionId);
		const sameGuestAccount = prevGuest?.accountId === tokens.account_id;
		const finalFriends = friendsResult.ok
			? friendsResult.friends
			: sameGuestAccount
				? (prevGuest?.friends ?? [])
				: [];
		const finalFriendsSynced =
			friendsResult.ok || Boolean(sameGuestAccount && prevGuest?.friendsSynced);

		if (prevSessionId) {
			await Promise.all([
				deleteCache(`epic:snapshot:${prevSessionId}`),
				deleteCache(`epic:ephemeral:${prevSessionId}`)
			]);
		}

		const sessionId = randomUUID();
		await setCache<EpicGuestSnapshot>(
			`epic:snapshot:${sessionId}`,
			{
				accountId: tokens.account_id,
				displayName:
					tokens.displayName ?? (sameGuestAccount ? (prevGuest?.displayName ?? null) : null),
				storeGameIds,
				friends: finalFriends,
				friendsSynced: finalFriendsSynced,
				syncedAt
			},
			EPIC_GUEST_SNAPSHOT_TTL,
			{ skipL1: true }
		);

		setCookie(c, EPIC_SESSION_COOKIE, sessionId, {
			httpOnly: true,
			secure: process.env.NODE_ENV === 'production',
			sameSite: 'Lax',
			path: '/',
			maxAge: EPIC_GUEST_SNAPSHOT_TTL
		});

		return c.json({
			success: true,
			accountId: tokens.account_id,
			displayName: tokens.displayName ?? null,
			gamesCount,
			friendsCount: finalFriends.length,
			friendsSynced: friendsResult.ok,
			lastSyncedAt: syncedAt
		});
	} catch (err) {
		if (err instanceof EpicAuthCodeError) {
			return c.json({ error: err.message }, 400);
		}
		if (err instanceof DuplicateAccountLinkError) {
			return c.json({ error: err.message }, 409);
		}
		console.error(
			'[api/epic/sync] failed:',
			err instanceof Error ? `${err.name}: ${err.message}` : 'unknown error'
		);
		return c.json({ error: 'Failed to sync Epic Games account' }, 500);
	}
}

api.post('/epic/sync', (c) => handleEpicSync(c));

api.post('/epic/auth/migrate', async (c) => {
	const userId = c.get('userId');
	const sessionId = getCookie(c, EPIC_SESSION_COOKIE);
	if (!userId || !sessionId) return c.json({ migrated: false });

	const stored = await readGuestEpicSnapshot(sessionId);
	if (!stored) {
		await clearGuestEpicSnapshot(c);
		return c.json({ migrated: false });
	}

	if (Date.now() - stored.syncedAt > EPIC_GUEST_MIGRATE_MAX_AGE_MS) {
		await clearGuestEpicSnapshot(c);
		return c.json(
			{
				error:
					'Guest Epic sync is too old to link automatically. Please re-sync Epic on your account.'
			},
			409
		);
	}

	try {
		await saveEpicSnapshot(userId, {
			accountId: stored.accountId,
			displayName: stored.displayName,
			friends: stored.friends,
			friendsSynced: stored.friendsSynced,
			syncedAt: stored.syncedAt
		});

		const cached =
			stored.storeGameIds.length > 0
				? await getCachedListings('epic', stored.storeGameIds)
				: new Map();
		const listingIds = stored.storeGameIds
			.map((id) => cached.get(id)?.listingId)
			.filter((id): id is string => Boolean(id));
		await replaceUserGamesByProvider(
			userId,
			'epic',
			listingIds.map((listingId) => ({ listingId }))
		);

		await clearGuestEpicSnapshot(c);
		return c.json({
			migrated: true,
			accountId: stored.accountId,
			lastSyncedAt: stored.syncedAt
		});
	} catch (err) {
		if (err instanceof DuplicateAccountLinkError) {
			return c.json({ error: err.message }, 409);
		}
		console.error(
			'[api/epic/migrate] failed:',
			err instanceof Error ? `${err.name}: ${err.message}` : 'unknown error'
		);
		return c.json({ error: 'Failed to migrate Epic Games snapshot' }, 500);
	}
});

api.post('/epic/auth/disconnect', async (c) => {
	const userId = c.get('userId');
	if (userId) {
		await deleteEpicAccount(userId);
	}
	await clearGuestEpicSnapshot(c);
	return c.json({ success: true });
});

api.get('/epic/library', async (c) => {
	const wantsStream = c.req.query('stream') === '1';

	try {
		const caller = await resolveCallerEpicSnapshot(c);
		if (!caller) {
			return c.json({
				accountId: null,
				synced: false,
				lastSyncedAt: null,
				gamesCount: 0,
				games: [] as GameCard[]
			});
		}

		const storeGameIds =
			caller.kind === 'guest'
				? caller.storeGameIds
				: (await getUserLibraryByProvider(caller.userId, 'epic')).map((row) => row.storeGameId);

		const cachedMap = await getCachedListings('epic', storeGameIds);
		const pendingCount = countPendingEpicPublicEnrichment(storeGameIds, cachedMap);

		const buildPayload = async () => {
			const games = await loadEpicGamesFromSnapshot(storeGameIds, {
				maxEnrich: EPIC_LIBRARY_MAX_NEW,
				cachedMap
			});
			const leanGames = games.map(stripRequirementsRawText);
			return {
				accountId: caller.accountId,
				synced: true,
				lastSyncedAt: caller.lastSyncedAt,
				gamesCount: leanGames.length,
				games: leanGames
			};
		};

		if (wantsStream && pendingCount > 0) {
			return ndjsonLibraryStream(
				{
					newGames: pendingCount,
					batchSize: Math.min(pendingCount, EPIC_LIBRARY_MAX_NEW)
				},
				buildPayload,
				'Failed to load Epic library'
			);
		}

		return c.json(await buildPayload());
	} catch (err) {
		console.error('[api/epic/library] failed:', err);
		return c.json({ error: 'Failed to load Epic library' }, 502);
	}
});

api.get('/epic/friends', async (c) => {
	try {
		const caller = await resolveCallerEpicSnapshot(c);
		if (!caller) {
			return c.json({
				accountId: null,
				synced: false,
				friendsSynced: false,
				lastSyncedAt: null,
				friends: [] as Array<
					EpicFriend & { qcoopUserId: string | null; qcoopUsername: string | null }
				>
			});
		}

		const friends = caller.friends;
		const qcoopByEpicId = await findQcoopUsersByAccount(
			'epic',
			friends.map((f) => f.accountId)
		);

		return c.json({
			accountId: caller.accountId,
			synced: true,
			friendsSynced: caller.friendsSynced,
			lastSyncedAt: caller.lastSyncedAt,
			friends: friends.map((f) => ({
				...f,
				qcoopUserId: qcoopByEpicId.get(f.accountId)?.userId ?? null,
				qcoopUsername: qcoopByEpicId.get(f.accountId)?.username ?? null
			}))
		});
	} catch (err) {
		console.error('[api/epic/friends] failed:', err);
		return c.json({ error: 'Failed to load Epic friends' }, 502);
	}
});

// Returns synced Epic library for a friend who also has a QCoop account (mutual friendship required)
api.get('/epic/friend-library/:userId', async (c) => {
	const friendUserId = c.req.param('userId')?.trim();
	if (!friendUserId) return c.json({ error: 'userId is required' }, 400);

	try {
		const caller = await resolveCallerEpicSnapshot(c);
		if (!caller) {
			return c.json(
				{ error: 'Sync your Epic Games account first to compare Epic libraries.' },
				401
			);
		}

		const target = await getEpicAccountSnapshot(friendUserId);
		if (!target) {
			return c.json({ error: 'Forbidden' }, 403);
		}

		const isSelf = caller.kind === 'user' && caller.userId === friendUserId;
		if (!isSelf) {
			const callerListsTarget = caller.friends.some((f) => f.accountId === target.accountId);
			const targetListsCaller = (target.friends ?? []).some(
				(f) => f.accountId === caller.accountId
			);
			if (!callerListsTarget || !targetListsCaller) {
				return c.json(
					{
						error:
							'Mutual Epic friendship required. Both accounts must be synced on QuickCoop to share Epic libraries.'
					},
					403
				);
			}
		}

		const rows = await getUserLibraryByProvider(friendUserId, 'epic');
		const games = rows
			.filter(
				(row) => row.kind !== 'dlc' && !row.parentListingId && row.providerMeta?.kind !== 'dlc'
			)
			.map((row) => ({
				appId: hashIdFromString(row.storeGameId),
				name: row.title
			}));

		return c.json({ userId: friendUserId, games });
	} catch (err) {
		console.error('[api/epic/friend-library] failed:', err);
		return c.json({ error: 'Failed to load friend Epic library' }, 502);
	}
});

// ---------------------------------------------------------------------------
// Game Pass, Trending & Catalog Recommendations
// ---------------------------------------------------------------------------
api.get('/gamepass', async (c) => {
	try {
		const games = await fetchGamePassCatalog();
		if (games.length > 0) {
			c.header('Cache-Control', 'public, max-age=300, s-maxage=3600, stale-while-revalidate=86400');
		}
		return c.json({ games });
	} catch (err) {
		console.error('[api/gamepass] failed:', err);
		return c.json({ error: 'Failed to load Game Pass catalog', games: [] as GameCard[] }, 502);
	}
});

api.get('/trending', async (c) => {
	try {
		const payload = await fetchTrendingMultiplayer();
		if (payload.games.length > 0) {
			c.header('Cache-Control', 'public, max-age=300, s-maxage=3600, stale-while-revalidate=86400');
		}
		return c.json(payload);
	} catch (err) {
		console.error('[api/trending] failed:', err);
		return c.json({ error: 'Failed to load trending games', games: [] }, 502);
	}
});

api.get('/catalog/recommendations', async (c) => {
	const rawTags = c.req.query('tags') ?? '';
	const tags = rawTags
		.split(',')
		.map((t) => t.trim())
		.filter(Boolean);

	const candidates = await getCatalogRecommendations(tags, 20);
	return c.json({ candidates });
});

// ---------------------------------------------------------------------------
// Last-resort curation & optional adapter enrichment endpoint
// ---------------------------------------------------------------------------
const curateItemSchema = z.object({
	provider: z.enum(['steam', 'epic', 'xbox']),
	storeGameId: z.string().min(1),
	title: z.string().optional(),
	enrichFromAdapters: z.boolean().optional(),
	tags: z.array(z.string()).optional(),
	coopModes: z.array(z.string()).optional(),
	description: z.string().nullable().optional(),
	rating: z.number().min(0).max(100).nullable().optional(),
	maxPlayers: z.string().nullable().optional(),
	images: z.array(z.object({ type: z.string(), url: z.string().url() })).optional(),
	price: z
		.object({
			currency: z.string(),
			initial: z.number(),
			final: z.number(),
			discountPercent: z.number(),
			formatted: z.string()
		})
		.nullable()
		.optional()
});

const curatePayloadSchema = z.object({
	items: z.array(curateItemSchema).min(1).max(200)
});

const VALID_CURATE_PROVIDERS = new Set(['epic', 'steam', 'xbox', 'all']);
const VALID_CURATE_MISSING = new Set<CurationMissingFilter>([
	'price',
	'rating',
	'tags',
	'image',
	'description',
	'any'
]);

api.get('/admin/curate', async (c) => {
	const expectedSecret = process.env.CURATION_SECRET?.trim();
	const providedSecret = c.req.header('x-curation-secret') ?? '';
	if (!expectedSecret || !safeEqualStrings(providedSecret, expectedSecret)) {
		return c.json({ error: 'Unauthorized' }, 401);
	}

	const rawProvider = c.req.query('provider')?.trim() || 'epic';
	const provider = VALID_CURATE_PROVIDERS.has(rawProvider) ? rawProvider : 'epic';
	const rawMissing = c.req.query('missing')?.trim() || 'price';
	const missing: CurationMissingFilter = VALID_CURATE_MISSING.has(
		rawMissing as CurationMissingFilter
	)
		? (rawMissing as CurationMissingFilter)
		: 'price';
	const rawLimit = Number(c.req.query('limit') ?? 200);
	const limit = Math.min(500, Math.max(1, Number.isFinite(rawLimit) ? rawLimit : 200));

	const { summary, listings } = await getCatalogCurationReport({ provider, missing, limit });

	return c.json({ provider, missing, count: listings.length, summary, listings });
});

api.post('/admin/curate', async (c) => {
	const expectedSecret = process.env.CURATION_SECRET?.trim();
	const providedSecret = c.req.header('x-curation-secret') ?? '';
	if (!expectedSecret || !safeEqualStrings(providedSecret, expectedSecret)) {
		return c.json({ error: 'Unauthorized' }, 401);
	}

	const parsed = curatePayloadSchema.safeParse(await c.req.json().catch(() => null));
	if (!parsed.success) {
		return c.json({ error: 'Invalid curation payload', issues: parsed.error.issues }, 400);
	}

	const prepared = await mapWithConcurrency(parsed.data.items, 4, async (item) => {
		let tags = item.tags;
		let coopModes = item.coopModes;
		let rating = item.rating;
		let maxPlayers = item.maxPlayers;
		let price = item.price;

		if (
			item.enrichFromAdapters &&
			item.title &&
			(item.provider === 'steam' || item.provider === 'epic')
		) {
			const enriched = await enrichGameMetadata(item.title, item.provider);
			if (enriched) {
				tags = [...new Set([...(tags ?? []), ...enriched.tags])];
				coopModes = [...new Set([...(coopModes ?? []), ...enriched.coopModes])];
				rating = rating ?? enriched.rating;
				maxPlayers = maxPlayers ?? enriched.maxPlayers;
				price = price ?? enriched.price;
			}
		}

		return {
			provider: item.provider,
			storeGameId: item.storeGameId,
			tags,
			coopModes,
			description: item.description,
			rating,
			maxPlayers,
			images: item.images,
			price
		};
	});

	let updated = 0;
	let notFound = 0;

	for (const patch of prepared) {
		const ok = await patchListingCuration(patch);
		if (ok) updated += 1;
		else notFound += 1;
	}

	return c.json({ updated, notFound });
});
