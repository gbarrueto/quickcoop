import { createClient, type Client } from '@libsql/client';
import { drizzle, type LibSQLDatabase } from 'drizzle-orm/libsql';
import { runMigrations } from './db/migrate';
import * as schema from './db/schema';

export type Db = LibSQLDatabase<typeof schema>;

/**
 * Everything the server reaches outside its own code: the database and the network.
 *
 * One `ServerDeps` is created per app (`createApi(deps)`) and passed as the first argument to every
 * server function that reads or writes the database, the cache or a store API. Nothing in the
 * server keeps a database or HTTP client of its own, so a test builds an app on an in-memory
 * database and a fake `fetch` without replacing globals.
 */
export type ServerDeps = {
	/** Raw libSQL client, for batches and SQL that Drizzle doesn't cover. */
	client: Client;
	db: Db;
	/** HTTP client for store APIs and metadata sources. */
	fetch: typeof fetch;
	/** Resolves once the schema is ready: applies pending migrations to a local database. */
	ready: () => Promise<void>;
	/** In-process layer in front of `kv_cache`, and the cache fetches still running. */
	memoryCache: Map<string, { value: unknown; expiresAt: number }>;
	inFlightFetches: Map<string, Promise<unknown>>;
};

/**
 * Builds the dependencies of one app. `migrate` applies pending migrations on first use; Turso
 * is migrated by hand with `pnpm db:migrate`, so production passes `false` for it.
 */
export function createServerDeps(options: {
	client: Client;
	fetch?: typeof fetch;
	migrate: boolean;
}): ServerDeps {
	const { client, migrate } = options;
	let readyPromise: Promise<void> | null = null;
	return {
		client,
		db: drizzle(client, { schema }),
		fetch: options.fetch ?? ((input, init) => globalThis.fetch(input, init)),
		ready: () => {
			if (!migrate) return Promise.resolve();
			readyPromise ??= runMigrations(client).catch((err: unknown) => {
				readyPromise = null;
				throw err;
			});
			return readyPromise;
		},
		memoryCache: new Map(),
		inFlightFetches: new Map()
	};
}

/** The app's dependencies from the environment: Turso when configured, else `file:local.db`. */
export function createEnvServerDeps(): ServerDeps {
	const url = process.env.TURSO_DATABASE_URL?.trim() || 'file:local.db';
	return createServerDeps({
		client: createClient({ url, authToken: process.env.TURSO_AUTH_TOKEN || undefined }),
		migrate: url.startsWith('file:') || url === ':memory:'
	});
}
