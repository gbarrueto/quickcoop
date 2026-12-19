import { Hono } from 'hono';
import { deleteCookie } from 'hono/cookie';
import { HTTPException } from 'hono/http-exception';
import { getAuth } from '../auth';
import { DuplicateAccountLinkError } from '../db/external-accounts';
import { SecondaryAccountError } from '../db/secondary-accounts';
import { SteamFamilyError } from '../db/steam-family';
import type { ServerDeps } from '../deps';
import { EpicAuthCodeError } from '../providers/epic-auth';
import { SteamTokenError } from '../providers/steam-access';
import { admin } from './admin';
import { catalog } from './catalog';
import { epic } from './epic';
import { me } from './me';
import { secondaryAccounts } from './secondary-accounts';
import {
	STEAM_PROOF_COOKIE,
	clearGuestEpicSnapshot,
	safeErrorMessage,
	type ApiEnv
} from './shared';
import { steam } from './steam';
import { steamFamily } from './steam-family';
import { steamSync } from './steam-sync';

const PUBLIC_API_PREFIXES = [
	'/api/auth',
	'/api/trending',
	'/api/gamepass',
	'/api/steam/search',
	'/api/steam/requirements',
	'/api/steam/prices',
	'/api/catalog/',
	'/api/admin/'
];

/** Builds the app's HTTP API on the given dependencies. */
export function createApi(deps: ServerDeps) {
	return new Hono<ApiEnv>()
		.basePath('/api')
		.onError((err, c) => {
			if (err instanceof DuplicateAccountLinkError) {
				return c.json({ error: err.message, code: err.code, params: err.params }, 409);
			}
			if (err instanceof SecondaryAccountError) {
				return c.json(
					{ error: err.message, code: err.code, params: err.params },
					err.problem === 'limit' ? 403 : 409
				);
			}
			if (err instanceof SteamFamilyError) {
				return c.json({ error: err.message, code: err.code, params: err.params }, 400);
			}
			if (err instanceof EpicAuthCodeError) {
				return c.json({ error: err.message, code: 'epic_code_rejected' }, 400);
			}
			if (err instanceof SteamTokenError) {
				return c.json({ error: err.message, code: err.code }, 400);
			}
			if (err instanceof HTTPException) {
				return c.json({ error: err.message }, err.status);
			}
			console.error(`[${c.req.path}] failed:`, safeErrorMessage(err));
			const failure = c.get('failure');
			if (failure) {
				return c.json(
					{ error: failure.error, code: failure.code, ...failure.extra },
					failure.status
				);
			}
			return c.json({ error: 'Internal Server Error' }, 500);
		})
		.use('*', async (c, next) => {
			c.set('deps', deps);
			c.set('userId', null);
			c.set('user', null);

			const cookieHeader = c.req.header('cookie') ?? '';
			const isPublic = PUBLIC_API_PREFIXES.some((prefix) => c.req.path.startsWith(prefix));
			if (!isPublic && cookieHeader.includes('better-auth.session_token')) {
				try {
					await deps.ready();
					const session = await getAuth(deps).api.getSession({ headers: c.req.raw.headers });
					if (session?.user) {
						c.set('userId', session.user.id);
						c.set('user', {
							id: session.user.id,
							email: session.user.email,
							name: session.user.name
						});
					}
				} catch {
					// Invalid or expired session cookie leaves the request anonymous.
				}
			}
			await next();
		})
		.post('/auth/discard-guest', async (c) => {
			deleteCookie(c, STEAM_PROOF_COOKIE, { path: '/' });
			await clearGuestEpicSnapshot(c);
			return c.json({ discarded: true });
		})
		.all('/auth/*', async (c) => {
			await deps.ready();
			return getAuth(deps).handler(c.req.raw);
		})
		.route('/me', me)
		.route('/secondary-accounts', secondaryAccounts)
		.route('/steam/family', steamFamily)
		.route('/steam/access', steamSync)
		.route('/steam', steam)
		.route('/epic', epic)
		.route('/', catalog)
		.route('/admin', admin);
}

export type AppType = ReturnType<typeof createApi>;
