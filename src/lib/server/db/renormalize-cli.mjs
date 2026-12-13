// Recompute games.normalized_name in TURSO_DATABASE_URL (default: file:local.db).
// Usage: pnpm db:renormalize
import { createClient } from '@libsql/client';
import { normalizeGameName } from '../../domain/matching.ts';
import { renormalizeGameNames } from './renormalize.ts';

const url = process.env.TURSO_DATABASE_URL || 'file:local.db';
const client = createClient({ url, authToken: process.env.TURSO_AUTH_TOKEN || undefined });
const report = await renormalizeGameNames(client, normalizeGameName);
console.log(`${new URL(url).host || url}: ${report.updated} names updated.`);
if (report.collisions.length > 0) {
	console.log(`Names shared by more than one game (${report.collisions.length}):`);
	for (const name of report.collisions) console.log(`  ${name}`);
}
client.close();
