import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { anonymous } from 'better-auth/plugins';
import { eq } from 'drizzle-orm';
import { ensureDbSchema, getDb } from './db/client';
import * as schema from './db/schema';

let authInstance: ReturnType<typeof createAuth> | null = null;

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

function createAuth() {
	return betterAuth({
		baseURL: process.env.BETTER_AUTH_URL || process.env.PUBLIC_APP_URL || 'http://localhost:5173',
		basePath: '/api/auth',
		secret: process.env.BETTER_AUTH_SECRET || 'dev-only-secret-change-in-production-32b',
		trustedOrigins: buildTrustedOrigins(),
		database: drizzleAdapter(getDb(), {
			provider: 'sqlite',
			schema
		}),
		emailAndPassword: {
			enabled: true
		},
		plugins: [
			anonymous({
				onLinkAccount: async ({ anonymousUser, newUser }) => {
					await ensureDbSchema();
					const db = getDb();
					const fromId = anonymousUser.user.id;
					const toId = newUser.user.id;

					// Migrate linked Steam/Epic external accounts from anonymous session to registered user
					const anonAccounts = await db
						.select()
						.from(schema.externalAccounts)
						.where(eq(schema.externalAccounts.userId, fromId));

					for (const acc of anonAccounts) {
						try {
							await db
								.update(schema.externalAccounts)
								.set({ userId: toId })
								.where(eq(schema.externalAccounts.id, acc.id));
						} catch {
							// Target user already has this provider linked — keep target's link
						}
					}

					// Migrate synced user_games ownership
					const anonGames = await db
						.select()
						.from(schema.userGames)
						.where(eq(schema.userGames.userId, fromId));

					for (const ug of anonGames) {
						await db
							.insert(schema.userGames)
							.values({
								userId: toId,
								listingId: ug.listingId,
								playtimeMinutes: ug.playtimeMinutes,
								lastSyncedAt: ug.lastSyncedAt
							})
							.onConflictDoNothing();
					}
				}
			})
		]
	});
}

export function getAuth() {
	if (!authInstance) {
		authInstance = createAuth();
	}
	return authInstance;
}
