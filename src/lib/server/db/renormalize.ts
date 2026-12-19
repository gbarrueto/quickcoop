import type { Client } from '@libsql/client';
import { chunk } from './chunk';

type RenormalizeReport = {
	updated: number;
	/** Normalized names that more than one base game now shares. */
	collisions: string[];
};

/**
 * Recompute `games.normalized_name` with `normalize`. Run it after the normalizer changes, or the
 * catalog stops finding existing games by name and creates duplicates. Safe to run again.
 */
export async function renormalizeGameNames(
	client: Client,
	normalize: (name: string) => string
): Promise<RenormalizeReport> {
	const rows = await client.execute('SELECT id, name, normalized_name, kind FROM games');
	const changes = rows.rows
		.map((row) => ({
			id: String(row.id),
			current: String(row.normalized_name),
			next: normalize(String(row.name))
		}))
		.filter((row) => row.next !== row.current);

	for (const batch of chunk(changes)) {
		await client.batch(
			batch.map((row) => ({
				sql: 'UPDATE games SET normalized_name = ? WHERE id = ?',
				args: [row.next, row.id]
			})),
			'write'
		);
	}

	const shared = await client.execute(
		"SELECT normalized_name FROM games WHERE kind = 'game' GROUP BY normalized_name HAVING COUNT(*) > 1"
	);
	return {
		updated: changes.length,
		collisions: shared.rows.map((row) => String(row.normalized_name))
	};
}
