import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { eq } from 'drizzle-orm';
import type { ServerDeps } from './deps';
import * as schema from './db/schema';

function createAuth(deps: ServerDeps) {
	const pendingDeletedImageUrls = new Map<string, string>();
	const envUrls = [
		process.env.BETTER_AUTH_URL,
		process.env.PUBLIC_APP_URL,
		process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : undefined,
		// The branch address of a preview, which stays the same across its deployments.
		process.env.VERCEL_BRANCH_URL ? `https://${process.env.VERCEL_BRANCH_URL}` : undefined
	].filter((raw): raw is string => Boolean(raw));

	const origins = new Set(['http://localhost:5173', 'http://127.0.0.1:5173']);
	for (const raw of envUrls) {
		const parsed = URL.parse(raw);
		if (parsed) origins.add(parsed.origin);
	}

	return betterAuth({
		baseURL: envUrls[0] ?? 'http://localhost:5173',
		basePath: '/api/auth',
		secret: getAuthSecret(),
		trustedOrigins: [...origins],
		database: drizzleAdapter(deps.db, {
			provider: 'sqlite',
			schema
		}),
		emailAndPassword: {
			enabled: true
		},
		user: {
			deleteUser: {
				enabled: true,
				beforeDelete: async (u) => {
					// Capture the uploaded blob URL before the user row is deleted, then remove it only after deletion succeeds.
					const row = await deps.db
						.select({
							url: schema.user.profileImageUrl,
							source: schema.user.profileImageSource
						})
						.from(schema.user)
						.where(eq(schema.user.id, u.id))
						.get();
					if (row?.source === 'upload' && row.url) {
						pendingDeletedImageUrls.set(u.id, row.url);
					} else {
						pendingDeletedImageUrls.delete(u.id);
					}
				},
				afterDelete: async (u) => {
					const url = pendingDeletedImageUrls.get(u.id);
					pendingDeletedImageUrls.delete(u.id);
					if (url && deps.imageStore) {
						await deps.imageStore.remove(url).catch((err: unknown) => {
							const msg = err instanceof Error ? `${err.name}: ${err.message}` : 'unknown error';
							console.error('[auth/delete-user] failed to remove profile image:', msg);
						});
					}
				}
			}
		}
	});
}

/** One Better Auth instance per app, since each app has its own database. */
const authByDeps = new WeakMap<ServerDeps, ReturnType<typeof createAuth>>();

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

export function getAuth(deps: ServerDeps) {
	let auth = authByDeps.get(deps);
	if (!auth) {
		auth = createAuth(deps);
		authByDeps.set(deps, auth);
	}
	return auth;
}
