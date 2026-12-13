import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { getDb } from './db/client';
import * as schema from './db/schema';

let authInstance: ReturnType<typeof createAuth> | null = null;
let authDbRef: ReturnType<typeof getDb> | null = null;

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

function createAuth() {
	const baseURL =
		process.env.BETTER_AUTH_URL ||
		process.env.PUBLIC_APP_URL ||
		(process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : 'http://localhost:5173');

	return betterAuth({
		baseURL,
		basePath: '/api/auth',
		secret: getAuthSecret(),
		trustedOrigins: buildTrustedOrigins(),
		database: drizzleAdapter(getDb(), {
			provider: 'sqlite',
			schema
		}),
		emailAndPassword: {
			enabled: true
		}
	});
}

export function getAuth() {
	const db = getDb();
	if (!authInstance || authDbRef !== db) {
		authDbRef = db;
		authInstance = createAuth();
	}
	return authInstance;
}
