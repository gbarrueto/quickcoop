import { createClient, type Client } from '@libsql/client';
import { drizzle, type LibSQLDatabase } from 'drizzle-orm/libsql';
import { clearMemoryCache } from './kv-cache';
import { runMigrations } from './migrate';
import * as schema from './schema';

let libsqlClient: Client | null = null;
let drizzleDb: LibSQLDatabase<typeof schema> | null = null;
let schemaReadyPromise: Promise<void> | null = null;
let isTestClient = false;

export function getLibsqlClient(): Client {
	if (!libsqlClient) {
		libsqlClient = createClient({
			url: process.env.TURSO_DATABASE_URL || 'file:local.db',
			authToken: process.env.TURSO_AUTH_TOKEN || undefined
		});
	}
	return libsqlClient;
}

export function getDb(): LibSQLDatabase<typeof schema> {
	if (!drizzleDb) {
		drizzleDb = drizzle(getLibsqlClient(), { schema });
	}
	return drizzleDb;
}

/** Apply pending migrations to a local or test database. Turso is migrated with `pnpm db:migrate`. */
export function ensureDbSchema(): Promise<void> {
	if (!schemaReadyPromise) {
		const url = process.env.TURSO_DATABASE_URL?.trim() || '';
		const isLocal = isTestClient || !url || url.startsWith('file:') || url === ':memory:';
		if (!isLocal) {
			schemaReadyPromise = Promise.resolve();
			return schemaReadyPromise;
		}
		schemaReadyPromise = runMigrations(getLibsqlClient()).catch((err) => {
			schemaReadyPromise = null;
			throw err;
		});
	}
	return schemaReadyPromise;
}

/** Test helper to swap in an isolated in-memory libSQL client. */
export function __setTestDbClient(client: Client | null): void {
	libsqlClient = client;
	drizzleDb = client ? drizzle(client, { schema }) : null;
	isTestClient = client !== null;
	schemaReadyPromise = null;
	clearMemoryCache();
}
