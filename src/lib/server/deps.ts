import { createClient, type Client } from '@libsql/client';
import { drizzle, type LibSQLDatabase } from 'drizzle-orm/libsql';
import { runMigrations } from './db/migrate';
import * as schema from './db/schema';
import { createEnvImageStore, type ImageStore } from './image-store';
import { instrumentClient, instrumentFetch } from './timing';

/** Everything the server reaches outside its own code: the database, image storage and the network. */
export type ServerDeps = {
	/** Raw libSQL client, for batches and SQL that Drizzle doesn't cover. */
	client: Client;
	db: LibSQLDatabase<typeof schema>;
	/** HTTP client for store APIs and metadata sources. */
	fetch: typeof fetch;
	/** Object store for uploaded profile images, or null when unconfigured. */
	imageStore: ImageStore | null;
	/** Resolves once the schema is ready: applies pending migrations to a local database. */
	ready: () => Promise<void>;
	/** In-process layer in front of `kv_cache`, and the cache fetches still running. */
	memoryCache: Map<string, { value: unknown; expiresAt: number }>;
	inFlightFetches: Map<string, Promise<unknown>>;
};

/** Builds the dependencies of one app. `migrate` applies pending migrations on first use. */
export function createServerDeps(options: {
	client: Client;
	fetch?: typeof fetch;
	imageStore?: ImageStore | null;
	migrate: boolean;
}): ServerDeps {
	const { client: rawClient, migrate } = options;
	const client = instrumentClient(rawClient);
	const baseFetch: typeof fetch = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
	let readyPromise: Promise<void> | null = null;
	return {
		client,
		db: drizzle(client, { schema }),
		fetch: instrumentFetch(baseFetch),
		imageStore: options.imageStore ?? null,
		ready: () => {
			if (!migrate) return Promise.resolve();
			// Run one-time local migrations on the raw client so bootstrap doesn't skew request metrics.
			readyPromise ??= runMigrations(rawClient).catch((err: unknown) => {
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
		imageStore: createEnvImageStore(),
		migrate: url.startsWith('file:') || url === ':memory:'
	});
}
