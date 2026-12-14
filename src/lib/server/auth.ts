import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import type { ServerDeps } from './deps';
import * as schema from './db/schema';

/** One Better Auth instance per app, since each app has its own database. */
const authByDeps = new WeakMap<ServerDeps, ReturnType<typeof createAuth>>();

function buildTrustedOrigins(): string[] {
	const origins = new Set<string>(['http://localhost:5173', 'http://127.0.0.1:5173']);
	for (const raw of [
		process.env.BETTER_AUTH_URL,
		process.env.PUBLIC_APP_URL,
		process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : undefined
	]) {
		if (!raw) continue;
		try {
			origins.add(new URL(raw).origin);
		} catch {
			// Ignore malformed env URL
		}
	}
	return [...origins];
}

const DEV_FALLBACK_SECRET = 'dev-only-secret-change-in-production-32b';

export function getAuthSecret(options?: { allowTokenKeyFallback?: boolean }): string {
	const secret =
		process.env.BETTER_AUTH_SECRET?.trim() ||
		(options?.allowTokenKeyFallback ? process.env.TOKEN_ENCRYPTION_KEY?.trim() : undefined);
	if (secret) return secret;
	if (process.env.NODE_ENV === 'production') {
		throw new Error(
			options?.allowTokenKeyFallback
				? 'BETTER_AUTH_SECRET or TOKEN_ENCRYPTION_KEY must be set in production'
				: 'BETTER_AUTH_SECRET must be configured in production'
		);
	}
	return DEV_FALLBACK_SECRET;
}

function createAuth(deps: ServerDeps) {
	const baseURL =
		process.env.BETTER_AUTH_URL ||
		process.env.PUBLIC_APP_URL ||
		(process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : 'http://localhost:5173');

	return betterAuth({
		baseURL,
		basePath: '/api/auth',
		secret: getAuthSecret(),
		trustedOrigins: buildTrustedOrigins(),
		database: drizzleAdapter(deps.db, {
			provider: 'sqlite',
			schema
		}),
		emailAndPassword: {
			enabled: true
		}
	});
}

export function getAuth(deps: ServerDeps) {
	let auth = authByDeps.get(deps);
	if (!auth) {
		auth = createAuth(deps);
		authByDeps.set(deps, auth);
	}
	return auth;
}
