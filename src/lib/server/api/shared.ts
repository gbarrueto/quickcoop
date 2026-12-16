import { AUTH_POPUP_CHANNEL } from '$lib/auth-popup';
import type { ServerDeps } from '../deps';
import type { Context } from 'hono';
import { getCookie, deleteCookie, setCookie } from 'hono/cookie';
import { and, eq, inArray } from 'drizzle-orm';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { GameCard } from '$lib/types';
import { getAuthSecret } from '../auth';
import { deleteCache, getCache } from '../db/kv-cache';
import { externalAccounts, user as userTable } from '../db/schema';
import type { EpicFriend } from '../db/epic-accounts';
import { buildSteamOpenIdUrl, verifySteamOpenIdCallback } from '../providers/steam';

export const EPIC_SESSION_COOKIE = 'qcoop_epic_session';
export const EPIC_GUEST_SNAPSHOT_TTL = 7 * 24 * 60 * 60; // 7 days
export const EPIC_GUEST_MIGRATE_MAX_AGE_MS = 60 * 60 * 1000; // 60 minutes (limits shared-PC link window)
export const STEAM_PROOF_COOKIE = 'qcoop_steam_proof';
/**
 * How long a browser keeps showing the Steam account it signed in with. Guests read their own
 * library and their friends' with it, so it outlasts a day of play.
 */
export const STEAM_PROOF_TTL_SECONDS = 30 * 24 * 60 * 60;
/** How recent a Steam sign-in must be to link that account to a QuickCoop account. */
export const STEAM_PROOF_LINK_MAX_AGE_SECONDS = 24 * 60 * 60;

export type EpicGuestSnapshot = {
	accountId: string;
	displayName: string | null;
	storeGameIds: string[];
	friends: EpicFriend[];
	friendsSynced: boolean;
	syncedAt: number;
};

export type ApiEnv = {
	Variables: {
		/** The app's database and network clients, set by `createApi` on every request. */
		deps: ServerDeps;
		userId: string | null;
		user: { id: string; email: string; name: string } | null;
	};
};

export function ndjsonLibraryStream<T>(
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

export function stripRequirementsRawText(game: GameCard): GameCard {
	if (!game.requirements) return game;
	const { rawText: _rawText, ...summary } = game.requirements;
	return {
		...game,
		requirements: Object.keys(summary).length > 0 ? summary : null
	};
}

export function safeEqualStrings(a: string, b: string): boolean {
	const bufA = Buffer.from(a);
	const bufB = Buffer.from(b);
	if (bufA.length !== bufB.length) return false;
	return timingSafeEqual(bufA, bufB);
}

export function signSteamProof(steamId: string): string {
	const expiresAt = Date.now() + STEAM_PROOF_TTL_SECONDS * 1000;
	const payload = `${steamId}.${expiresAt}`;
	const sig = createHmac('sha256', getAuthSecret({ allowTokenKeyFallback: true }))
		.update(payload)
		.digest('hex');
	return `${payload}.${sig}`;
}

/**
 * The SteamID64 a browser proved with a Steam sign-in, or null. `maxAgeSeconds` also refuses a
 * sign-in older than that, for actions that need a recent one.
 */
export function verifySteamProof(
	token: string | undefined,
	options: { maxAgeSeconds?: number } = {}
): string | null {
	if (!token) return null;
	const parts = token.split('.');
	if (parts.length !== 3) return null;
	const [steamId, expiresRaw, sig] = parts;
	if (!/^\d{17}$/.test(steamId)) return null;
	const expiresAt = Number(expiresRaw);
	if (!Number.isFinite(expiresAt) || Date.now() > expiresAt) return null;
	if (options.maxAgeSeconds !== undefined) {
		const signedAt = expiresAt - STEAM_PROOF_TTL_SECONDS * 1000;
		if (Date.now() - signedAt > options.maxAgeSeconds * 1000) return null;
	}

	const expectedSig = createHmac('sha256', getAuthSecret({ allowTokenKeyFallback: true }))
		.update(`${steamId}.${expiresRaw}`)
		.digest('hex');
	if (!safeEqualStrings(sig, expectedSig)) return null;
	return steamId;
}

const STEAM_STATE_COOKIE = 'qcoop_steam_state';
const STEAM_STATE_TTL_SECONDS = 10 * 60;

/**
 * Sends the browser to Steam's sign-in, coming back to `returnPath`. A random value goes in a
 * short-lived cookie and in the return address, so only the browser that started the sign-in can
 * finish it: someone else's Steam answer can't be slipped into this browser.
 */
export function redirectToSteamSignIn(c: Context<ApiEnv>, returnPath: string): Response {
	const state = randomBytes(16).toString('hex');
	setCookie(c, STEAM_STATE_COOKIE, state, {
		httpOnly: true,
		secure: process.env.NODE_ENV === 'production',
		sameSite: 'Lax',
		path: '/api',
		maxAge: STEAM_STATE_TTL_SECONDS
	});
	return c.redirect(buildSteamOpenIdUrl(getPublicOrigin(c), `${returnPath}?state=${state}`));
}

/**
 * The SteamID64 that Steam's answer proves, for a sign-in this browser started; null otherwise.
 * The cookie is cleared, so each sign-in finishes once.
 */
export async function finishSteamSignIn(
	c: Context<ApiEnv>,
	returnPath: string
): Promise<string | null> {
	const state = getCookie(c, STEAM_STATE_COOKIE);
	deleteCookie(c, STEAM_STATE_COOKIE, { path: '/api' });
	if (!state || !safeEqualStrings(state, c.req.query('state') ?? '')) return null;
	return verifySteamOpenIdCallback(
		c.var.deps,
		new URL(c.req.url).searchParams,
		`${getPublicOrigin(c)}${returnPath}?state=${state}`
	);
}

export function getPublicOrigin(c: Context<ApiEnv>): string {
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

export async function readGuestEpicSnapshot(
	deps: ServerDeps,
	sessionId: string | undefined
): Promise<EpicGuestSnapshot | null> {
	if (!sessionId) return null;
	return getCache<EpicGuestSnapshot>(deps, `epic:snapshot:${sessionId}`, { skipL1: true });
}

export async function clearGuestEpicSnapshot(c: Context<ApiEnv>): Promise<void> {
	const deps = c.var.deps;
	const sessionId = getCookie(c, EPIC_SESSION_COOKIE);
	if (!sessionId) return;
	await deleteCache(deps, `epic:snapshot:${sessionId}`);
	deleteCookie(c, EPIC_SESSION_COOKIE, { path: '/' });
}

/** Maps store account ids to the QuickCoop users that linked them, in chunked queries. */
export async function findQcoopUsersByAccount(
	deps: ServerDeps,
	provider: 'steam' | 'epic',
	accountIds: string[]
): Promise<Map<string, { userId: string; username: string }>> {
	const found = new Map<string, { userId: string; username: string }>();
	if (accountIds.length === 0) return found;
	await deps.ready();
	const db = deps.db;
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

export function popupCallbackHtml(origin: string, payload: Record<string, unknown>): string {
	return `<!doctype html>
<html>
<head><meta charset="utf-8"><title>QCoop Auth</title></head>
<body style="background:#171626;color:#f2f2f2;font-family:system-ui,sans-serif;display:grid;place-items:center;height:100vh;margin:0">
  <p>Authentication complete. You can close this window.</p>
  <script>
    var payload = ${escapeJsString(JSON.stringify(payload))};
    try {
      if (window.opener) window.opener.postMessage(payload, ${escapeJsString(origin)});
    } catch (e) {}
    // Steam's sign-in form drops the link to the opener; the channel still reaches QuickCoop.
    try {
      var channel = new BroadcastChannel(${escapeJsString(AUTH_POPUP_CHANNEL)});
      channel.postMessage(payload);
      channel.close();
    } catch (e) {}
    window.close();
  </script>
</body>
</html>`;
}
