import { Hono } from 'hono';
import { deleteCookie } from 'hono/cookie';
import { getAuth } from '../auth';
import type { ServerDeps } from '../deps';
import { admin } from './admin';
import { catalog } from './catalog';
import { epic } from './epic';
import { me } from './me';
import { secondaryAccounts } from './secondary-accounts';
import { STEAM_PROOF_COOKIE, clearGuestEpicSnapshot, type ApiEnv } from './shared';
import { steam } from './steam';
import { steamFamily } from './steam-family';

const PUBLIC_API_PREFIXES = [
	'/api/auth',
	'/api/trending',
	'/api/gamepass',
	'/api/steam/search',
	'/api/steam/requirements',
	'/api/catalog/',
	'/api/admin/'
];

/**
 * Builds the app's HTTP API on the given dependencies. Production builds one from the environment
 * (`createEnvServerDeps`); tests build their own on an in-memory database and a fake `fetch`.
 */
export function createApi(deps: ServerDeps) {
	const api = new Hono<ApiEnv>().basePath('/api');

	api.use('*', async (c, next) => {
		c.set('deps', deps);
		await next();
	});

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
		await deps.ready();
		return getAuth(deps).handler(c.req.raw);
	});

	api.route('/me', me);
	api.route('/secondary-accounts', secondaryAccounts);
	api.route('/steam/family', steamFamily);
	api.route('/steam', steam);
	api.route('/epic', epic);
	api.route('/', catalog);
	api.route('/admin', admin);

	return api;
}
