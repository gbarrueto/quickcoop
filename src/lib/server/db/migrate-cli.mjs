// Apply pending migrations to the database in TURSO_DATABASE_URL (default: file:local.db).
// Usage: pnpm db:migrate
import { createClient } from '@libsql/client';
import { runMigrations } from './migrate.ts';

// A deployment without a database URL would migrate a throwaway file and ship anyway.
if (process.env.VERCEL && !process.env.TURSO_DATABASE_URL) {
	console.error('TURSO_DATABASE_URL is not set for this deployment.');
	process.exit(1);
}

const url = process.env.TURSO_DATABASE_URL || 'file:local.db';
const client = createClient({ url, authToken: process.env.TURSO_AUTH_TOKEN || undefined });
await runMigrations(client);
const history = await client.execute('SELECT COUNT(*) AS n FROM "__drizzle_migrations"');
console.log(`${new URL(url).host || url} is at migration ${history.rows[0].n}.`);
client.close();
