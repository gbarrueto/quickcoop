import type { Client } from '@libsql/client';
import { drizzle } from 'drizzle-orm/libsql';
import { migrate } from 'drizzle-orm/libsql/migrator';
import { readMigrationFiles } from 'drizzle-orm/migrator';

/** Applies pending SQL migrations in `drizzle/`, recording the baseline for pre-migration databases. */
export async function runMigrations(client: Client, migrationsFolder = 'drizzle'): Promise<void> {
	await client.execute(
		'CREATE TABLE IF NOT EXISTS "__drizzle_migrations" (id SERIAL PRIMARY KEY, hash text NOT NULL, created_at numeric)'
	);
	const history = await client.execute('SELECT COUNT(*) AS n FROM "__drizzle_migrations"');
	if (Number(history.rows[0]?.n ?? 0) === 0) {
		const existing = await client.execute(
			"SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'user'"
		);
		if (existing.rows.length > 0) {
			const columns = await client.execute('PRAGMA table_info(external_accounts)');
			if (!columns.rows.some((row) => row.name === 'friends_json')) {
				await client.execute('ALTER TABLE external_accounts ADD COLUMN friends_json text');
			}
			const [baseline] = readMigrationFiles({ migrationsFolder });
			await client.execute({
				sql: 'INSERT INTO "__drizzle_migrations" (hash, created_at) VALUES (?, ?)',
				args: [baseline.hash, baseline.folderMillis]
			});
		}
	}
	await migrate(drizzle(client), { migrationsFolder });
}
