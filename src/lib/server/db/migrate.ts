import type { Client } from '@libsql/client';
import { drizzle } from 'drizzle-orm/libsql';
import { migrate } from 'drizzle-orm/libsql/migrator';

/** Applies pending SQL migrations in `drizzle/`. */
export async function runMigrations(client: Client, migrationsFolder = 'drizzle'): Promise<void> {
	await migrate(drizzle(client), { migrationsFolder });
}
