import { createClient, type Client } from '@libsql/client';
import { drizzle, type LibSQLDatabase } from 'drizzle-orm/libsql';
import { clearMemoryCache } from './kv-cache';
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

const BOOTSTRAP_STATEMENTS = [
	`CREATE TABLE IF NOT EXISTS user (
		id TEXT PRIMARY KEY,
		name TEXT NOT NULL,
		email TEXT NOT NULL UNIQUE,
		email_verified INTEGER NOT NULL DEFAULT 0,
		image TEXT,
		is_anonymous INTEGER NOT NULL DEFAULT 0,
		player_specs_json TEXT,
		created_at INTEGER NOT NULL,
		updated_at INTEGER NOT NULL
	)`,
	`CREATE TABLE IF NOT EXISTS session (
		id TEXT PRIMARY KEY,
		expires_at INTEGER NOT NULL,
		token TEXT NOT NULL UNIQUE,
		created_at INTEGER NOT NULL,
		updated_at INTEGER NOT NULL,
		ip_address TEXT,
		user_agent TEXT,
		user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE
	)`,
	`CREATE TABLE IF NOT EXISTS account (
		id TEXT PRIMARY KEY,
		account_id TEXT NOT NULL,
		provider_id TEXT NOT NULL,
		user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
		access_token TEXT,
		refresh_token TEXT,
		id_token TEXT,
		access_token_expires_at INTEGER,
		refresh_token_expires_at INTEGER,
		scope TEXT,
		password TEXT,
		created_at INTEGER NOT NULL,
		updated_at INTEGER NOT NULL
	)`,
	`CREATE TABLE IF NOT EXISTS verification (
		id TEXT PRIMARY KEY,
		identifier TEXT NOT NULL,
		value TEXT NOT NULL,
		expires_at INTEGER NOT NULL,
		created_at INTEGER,
		updated_at INTEGER
	)`,
	`CREATE TABLE IF NOT EXISTS external_accounts (
		id TEXT PRIMARY KEY,
		user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
		provider TEXT NOT NULL,
		provider_account_id TEXT NOT NULL,
		display_name TEXT,
		avatar_url TEXT,
		friends_json TEXT,
		encrypted_access_token TEXT,
		encrypted_refresh_token TEXT,
		token_expires_at INTEGER,
		last_synced_at INTEGER,
		created_at INTEGER NOT NULL
	)`,
	`CREATE UNIQUE INDEX IF NOT EXISTS ext_accounts_provider_id_uidx ON external_accounts(provider, provider_account_id)`,
	`CREATE UNIQUE INDEX IF NOT EXISTS ext_accounts_user_provider_uidx ON external_accounts(user_id, provider)`,
	`CREATE TABLE IF NOT EXISTS games (
		id TEXT PRIMARY KEY,
		normalized_name TEXT NOT NULL,
		name TEXT NOT NULL,
		description TEXT,
		primary_image_url TEXT,
		tags_json TEXT NOT NULL DEFAULT '[]',
		coop_modes_json TEXT NOT NULL DEFAULT '[]',
		rating INTEGER,
		max_players TEXT,
		kind TEXT NOT NULL DEFAULT 'game',
		is_nsfw INTEGER NOT NULL DEFAULT 0,
		created_at INTEGER NOT NULL,
		updated_at INTEGER NOT NULL
	)`,
	`CREATE INDEX IF NOT EXISTS games_normalized_name_idx ON games(normalized_name)`,
	`CREATE TABLE IF NOT EXISTS game_listings (
		id TEXT PRIMARY KEY,
		game_id TEXT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
		provider TEXT NOT NULL,
		store_game_id TEXT NOT NULL,
		title TEXT NOT NULL,
		description TEXT,
		images_json TEXT NOT NULL DEFAULT '[]',
		requirements_json TEXT,
		tags_json TEXT NOT NULL DEFAULT '[]',
		price_json TEXT,
		provider_meta_json TEXT NOT NULL DEFAULT '{}',
		parent_listing_id TEXT,
		fetched_at INTEGER NOT NULL
	)`,
	`CREATE UNIQUE INDEX IF NOT EXISTS game_listings_provider_store_id_uidx ON game_listings(provider, store_game_id)`,
	`CREATE INDEX IF NOT EXISTS game_listings_game_id_idx ON game_listings(game_id)`,
	`CREATE TABLE IF NOT EXISTS user_games (
		user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
		listing_id TEXT NOT NULL REFERENCES game_listings(id) ON DELETE CASCADE,
		playtime_minutes INTEGER NOT NULL DEFAULT 0,
		last_synced_at INTEGER NOT NULL,
		PRIMARY KEY (user_id, listing_id)
	)`,
	`CREATE TABLE IF NOT EXISTS kv_cache (
		key TEXT PRIMARY KEY,
		value_json TEXT NOT NULL,
		expires_at INTEGER NOT NULL,
		updated_at INTEGER NOT NULL
	)`
];

export function ensureDbSchema(): Promise<void> {
	if (!schemaReadyPromise) {
		const url = process.env.TURSO_DATABASE_URL?.trim() || '';
		const isLocal = isTestClient || !url || url.startsWith('file:') || url === ':memory:';
		if (!isLocal) {
			schemaReadyPromise = Promise.resolve();
			return schemaReadyPromise;
		}
		schemaReadyPromise = (async () => {
			const client = getLibsqlClient();
			await client.batch(BOOTSTRAP_STATEMENTS, 'write');
			// Idempotent additive column for pre-existing local SQLite databases
			try {
				await client.execute('ALTER TABLE external_accounts ADD COLUMN friends_json TEXT');
			} catch (err) {
				const msg = err instanceof Error ? err.message : String(err);
				if (!/duplicate column/i.test(msg)) throw err;
			}
			// Enforce zero-token policy on any pre-existing local SQLite database
			await client.batch(
				[
					`UPDATE external_accounts
						SET encrypted_access_token = NULL,
							encrypted_refresh_token = NULL,
							token_expires_at = NULL
						WHERE provider = 'epic'
						  AND (encrypted_access_token IS NOT NULL
						    OR encrypted_refresh_token IS NOT NULL
						    OR token_expires_at IS NOT NULL)`,
					`DELETE FROM kv_cache WHERE key LIKE 'epic:ephemeral:%'`
				],
				'write'
			);
		})().catch((err) => {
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
