import { AUTH_POPUP_CHANNEL } from '$lib/auth-popup';
import { zValidator } from '@hono/zod-validator';
import { and, eq, inArray } from 'drizzle-orm';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { Context } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { createMiddleware } from 'hono/factory';
import { stream } from 'hono/streaming';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import { z } from 'zod';
import { getAuthSecret } from '../auth';
import { getCachedListings } from '../db/catalog';
import { chunk } from '../db/chunk';
import {
	DuplicateAccountLinkError,
	getLinkedAccountId,
	type EpicFriend
} from '../db/external-accounts';
import { applyOwnerVisibility } from '../db/game-visibility';
import { deleteCache, getCache } from '../db/kv-cache';
import { externalAccounts, user as userTable } from '../db/schema';
import { SecondaryAccountError } from '../db/secondary-accounts';
import type { ServerDeps } from '../deps';
import { countPendingEpicPublicEnrichment, loadEpicGamesFromSnapshot } from '../providers/epic';
import {
	exchangeEpicAuthCode,
	revokeEpicAccessToken,
	type EpicTokenResponse
} from '../providers/epic-auth';
import { buildSteamOpenIdUrl, verifySteamOpenIdCallback } from '../providers/steam';
import { isSteamId64 } from '../providers/utils';

export const EPIC_SESSION_COOKIE = 'qcoop_epic_session';
export const EPIC_GUEST_SNAPSHOT_TTL = 7 * 24 * 60 * 60;
export const EPIC_GUEST_MIGRATE_MAX_AGE_MS = 60 * 60 * 1000;
export const STEAM_PROOF_COOKIE = 'qcoop_steam_proof';
export const STEAM_PROOF_TTL_SECONDS = 30 * 24 * 60 * 60;
export const STEAM_PROOF_LINK_MAX_AGE_SECONDS = 24 * 60 * 60;
const EPIC_LIBRARY_MAX_NEW = 35;

export type EpicGuestSnapshot = {
	accountId: string;
	displayName: string | null;
	storeGameIds: string[];
	friends: EpicFriend[];
	friendsSynced: boolean;
	syncedAt: number;
};

export type ApiFailure = {
	status: ContentfulStatusCode;
	code: string;
	error: string;
	extra?: Record<string, unknown>;
};

export type ApiEnv = {
	Variables: {
		deps: ServerDeps;
		userId: string | null;
		user: { id: string; email: string; name: string } | null;
		failure?: ApiFailure;
	};
};

type AuthedEnv = { Variables: Omit<ApiEnv['Variables'], 'userId'> & { userId: string } };
type SteamEnv = {
	Variables: Omit<ApiEnv['Variables'], 'userId'> & { userId: string; steamId: string };
};

export function safeErrorMessage(err: unknown): string {
	return err instanceof Error ? `${err.name}: ${err.message}` : 'unknown error';
}

/** Declares the fallback error response `api.onError()` returns for unexpected failures on a route. */
export function onFailure(
	status: ContentfulStatusCode,
	code: string,
	error: string,
	extra?: Record<string, unknown>
) {
	return createMiddleware<ApiEnv>(async (c, next) => {
		c.set('failure', { status, code, error, extra });
		await next();
	});
}

export function requireUser(error: string, code: string) {
	return createMiddleware<AuthedEnv>(async (c, next) => {
		if (!c.get('userId')) return c.json({ error, code }, 401);
		await next();
	});
}

export function requireLinkedSteam(
	signInError: string,
	signInCode: string,
	steamError: string,
	steamCode: string
) {
	return createMiddleware<SteamEnv>(async (c, next) => {
		const userId = c.get('userId');
		if (!userId) return c.json({ error: signInError, code: signInCode }, 401);
		const steamId = await getLinkedAccountId(c.var.deps, userId, 'steam');
		if (!steamId) return c.json({ error: steamError, code: steamCode }, 409);
		c.set('steamId', steamId);
		await next();
	});
}

type ValidationIssues = z.core.$ZodIssue[];
type ValidationErrorBody =
	| Record<string, unknown>
	| ((issues: ValidationIssues) => Record<string, unknown>);

function invalidBody(errBody: ValidationErrorBody, issues: ValidationIssues) {
	return typeof errBody === 'function' ? errBody(issues) : errBody;
}

/**
 * Validates the JSON body with `schema`, answering 400 with `errBody` when it is missing, malformed
 * or invalid. The body is parsed whatever its Content-Type says.
 */
export function zodJson<T extends z.ZodType>(schema: T, errBody: ValidationErrorBody) {
	return createMiddleware<ApiEnv, string, { in: { json: z.input<T> }; out: { json: z.output<T> } }>(
		async (c, next) => {
			const parsed = schema.safeParse(await c.req.json().catch(() => null));
			if (!parsed.success) return c.json(invalidBody(errBody, parsed.error.issues), 400);
			c.req.addValidatedData('json', parsed.data as object);
			await next();
		}
	);
}

export function zodQuery<T extends z.ZodType>(schema: T, errBody: ValidationErrorBody) {
	return zValidator('query', schema, (result, c) => {
		if (!result.success) return c.json(invalidBody(errBody, result.error.issues), 400);
	});
}

export const epicCodeSchema = z.object({
	authorizationCode: z
		.string()
		.trim()
		.regex(/^[a-f0-9]{16,64}$/i, 'Invalid Epic authorization code format')
});

export function setHttpOnlyCookie(
	c: Context<ApiEnv>,
	name: string,
	value: string,
	maxAge: number,
	path = '/'
): void {
	setCookie(c, name, value, {
		httpOnly: true,
		secure: process.env.NODE_ENV === 'production',
		sameSite: 'Lax',
		path,
		maxAge
	});
}

function ndjsonLibraryStream(
	c: Context,
	progress: { newGames: number; batchSize: number },
	work: () => Promise<unknown>,
	errorMessage: string,
	errorCode?: string
): Response {
	c.header('Content-Type', 'application/x-ndjson; charset=utf-8');
	c.header('Cache-Control', 'no-cache, no-transform');
	c.header('X-Accel-Buffering', 'no');
	return stream(c, async (s) => {
		try {
			await s.writeln(JSON.stringify({ type: 'progress', ...progress }));
			await s.writeln(JSON.stringify({ type: 'done', data: await work() }));
		} catch (err) {
			console.error('[api/library-stream] failed:', safeErrorMessage(err));
			await s.writeln(
				JSON.stringify({
					type: 'error',
					status: 502,
					error: errorMessage,
					...(errorCode ? { code: errorCode } : {})
				})
			);
		}
	});
}

/** Sends a library payload as JSON, or as an NDJSON progress stream when requested and work is pending. */
export async function respondLibrary<T>(
	c: Context,
	opts: {
		pendingCount: number;
		maxNew: number;
		wantsStream: boolean;
		errorMessage: string;
		errorCode: string;
		buildPayload: () => Promise<T>;
	}
): Promise<Response> {
	if (opts.wantsStream && opts.pendingCount > 0) {
		return ndjsonLibraryStream(
			c,
			{ newGames: opts.pendingCount, batchSize: Math.min(opts.pendingCount, opts.maxNew) },
			opts.buildPayload,
			opts.errorMessage,
			opts.errorCode
		);
	}
	return c.json(await opts.buildPayload());
}

/** Loads an Epic library snapshot with enrichment, owner visibility and optional NDJSON streaming. */
export async function respondEpicLibrary<T>(
	c: Context,
	opts: {
		deps: ServerDeps;
		storeGameIds: string[];
		ownerUserId: string | null;
		errorMessage: string;
		wrap: (games: Awaited<ReturnType<typeof loadEpicGamesFromSnapshot>>) => T;
	}
): Promise<Response> {
	const deps = opts.deps;
	const cachedMap = await getCachedListings(deps, 'epic', opts.storeGameIds);
	const pendingCount = countPendingEpicPublicEnrichment(opts.storeGameIds, cachedMap);
	return respondLibrary(c, {
		pendingCount,
		maxNew: EPIC_LIBRARY_MAX_NEW,
		wantsStream: c.req.query('stream') === '1',
		errorMessage: opts.errorMessage,
		errorCode: 'epic_library_failed',
		buildPayload: async () => {
			const games = await loadEpicGamesFromSnapshot(deps, opts.storeGameIds, {
				maxEnrich: EPIC_LIBRARY_MAX_NEW,
				cachedMap
			});
			return opts.wrap(await applyOwnerVisibility(deps, opts.ownerUserId, games));
		}
	});
}

/** Exchanges an Epic authorization code, runs `fn` with the transient token, and revokes it in `finally`. */
export async function readEpicWithCode<T>(
	deps: ServerDeps,
	authorizationCode: string,
	fn: (tokens: EpicTokenResponse) => Promise<T>
): Promise<{ tokens: EpicTokenResponse; result: T }> {
	const tokens = await exchangeEpicAuthCode(deps, authorizationCode);
	let result: T;
	try {
		result = await fn(tokens);
	} finally {
		await revokeEpicAccessToken(deps, tokens.access_token);
	}
	return { tokens, result };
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
	if (!isSteamId64(steamId)) return null;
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

export function readSteamProof(c: Context, maxAgeSeconds?: number): string | null {
	return verifySteamProof(
		getCookie(c, STEAM_PROOF_COOKIE),
		maxAgeSeconds !== undefined ? { maxAgeSeconds } : undefined
	);
}

const STEAM_STATE_COOKIE = 'qcoop_steam_state';
const STEAM_STATE_TTL_SECONDS = 10 * 60;

function getPublicOrigin(c: Context<ApiEnv>): string {
	const envUrl = process.env.PUBLIC_APP_URL?.trim();
	const parsedEnv = envUrl ? URL.parse(envUrl) : null;
	if (parsedEnv) return parsedEnv.origin;

	const fwdHost = c.req.header('x-forwarded-host')?.split(',')[0]?.trim();
	if (fwdHost) {
		const fwdProto = c.req.header('x-forwarded-proto')?.split(',')[0]?.trim() || 'https';
		const parsedFwd = URL.parse(`${fwdProto}://${fwdHost}`);
		if (parsedFwd) return parsedFwd.origin;
	}
	return new URL(c.req.url).origin;
}

function redirectToSteamSignIn(c: Context<ApiEnv>, returnPath: string): Response {
	const state = randomBytes(16).toString('hex');
	setHttpOnlyCookie(c, STEAM_STATE_COOKIE, state, STEAM_STATE_TTL_SECONDS, '/api');
	return c.redirect(buildSteamOpenIdUrl(getPublicOrigin(c), `${returnPath}?state=${state}`));
}

async function finishSteamSignIn(c: Context<ApiEnv>, returnPath: string): Promise<string | null> {
	const state = getCookie(c, STEAM_STATE_COOKIE);
	deleteCookie(c, STEAM_STATE_COOKIE, { path: '/api' });
	if (!state || !safeEqualStrings(state, c.req.query('state') ?? '')) return null;
	return verifySteamOpenIdCallback(
		c.var.deps,
		new URL(c.req.url).searchParams,
		`${getPublicOrigin(c)}${returnPath}?state=${state}`
	);
}

/** `value` as a JavaScript literal that is safe inside an inline `<script>`. */
function toScriptLiteral(value: unknown): string {
	return JSON.stringify(value).replace(/</g, '\\u003c');
}

function popupCallbackHtml(origin: string, payload: Record<string, unknown>): string {
	return `<!doctype html>
<html>
<head><meta charset="utf-8"><title>QCoop Auth</title></head>
<body style="background:#171626;color:#f2f2f2;font-family:system-ui,sans-serif;display:grid;place-items:center;height:100vh;margin:0">
  <p>Authentication complete. You can close this window.</p>
  <script>
    var payload = ${toScriptLiteral(payload)};
    try {
      if (window.opener) window.opener.postMessage(payload, ${toScriptLiteral(origin)});
    } catch (e) {}
    // Steam's sign-in form drops the link to the opener; the channel still reaches QuickCoop.
    try {
      var channel = new BroadcastChannel(${toScriptLiteral(AUTH_POPUP_CHANNEL)});
      channel.postMessage(payload);
      channel.close();
    } catch (e) {}
    window.close();
  </script>
</body>
</html>`;
}

/** Registers Steam OpenID popup `/login` and `/callback` routes on `router`. */
export function mountSteamPopupRoutes(
	router: import('hono').Hono<ApiEnv>,
	opts: {
		prefix: string;
		callbackPath: string;
		errorType: string;
		unconfirmed: { error: string; code: string };
		fallback: { error: string; code: string };
		onVerified: (
			c: Context<ApiEnv>,
			steamId: string,
			reply: (payload: Record<string, unknown>) => Response
		) => Promise<Response>;
		precheck?: (
			c: Context<ApiEnv>,
			reply: (payload: Record<string, unknown>) => Response
		) => Response | null;
	}
) {
	return router
		.get(`${opts.prefix}/login`, (c) => redirectToSteamSignIn(c, opts.callbackPath))
		.get(`${opts.prefix}/callback`, async (c) => {
			const origin = getPublicOrigin(c);
			const reply = (payload: Record<string, unknown>) =>
				c.html(popupCallbackHtml(origin, payload));
			const blocked = opts.precheck?.(c, reply);
			if (blocked) return blocked;

			try {
				const steamId = await finishSteamSignIn(c, opts.callbackPath);
				if (!steamId) {
					return reply({ type: opts.errorType, ...opts.unconfirmed });
				}
				return await opts.onVerified(c, steamId, reply);
			} catch (err) {
				if (err instanceof DuplicateAccountLinkError || err instanceof SecondaryAccountError) {
					return reply({
						type: opts.errorType,
						error: err.message,
						code: err.code,
						params: err.params
					});
				}
				console.error(`[${opts.callbackPath}] failed:`, safeErrorMessage(err));
				return reply({ type: opts.errorType, ...opts.fallback });
			}
		});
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
	for (const batch of chunk(accountIds)) {
		const matches = await deps.db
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
					inArray(externalAccounts.providerAccountId, batch)
				)
			);
		for (const m of matches) {
			found.set(m.providerAccountId, { userId: m.userId, username: m.username });
		}
	}
	return found;
}
