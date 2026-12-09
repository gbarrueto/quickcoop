import { and, desc, eq, inArray } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { hashIdFromString } from '$lib/domain/matching';
import { ensureDbSchema, getDb, getLibsqlClient } from './client';
import { gameListings, games, userGames } from './schema';
import type { GamePrice, ParsedRequirements, RecommendedGame } from '$lib/types';

export type CachedListing = {
	listingId: string;
	gameId: string;
	provider: string;
	storeGameId: string;
	parentListingId: string | null;
	title: string;
	description: string | null;
	images: { type: string; url: string }[];
	requirements: ParsedRequirements | null;
	tags: string[];
	gameTags: string[];
	coopModes: string[];
	rating: number | null;
	maxPlayers: string | null;
	price: GamePrice | null;
	providerMeta: Record<string, unknown>;
	fetchedAt: number;
};

export type UpsertListingInput = {
	storeGameId: string;
	title: string;
	description: string | null;
	images: { type: string; url: string }[];
	requirements: ParsedRequirements | null;
	tags: string[];
	coopModes?: string[];
	rating?: number | null;
	maxPlayers?: string | null;
	price: GamePrice | null;
	providerMeta: Record<string, unknown>;
	kind: 'game' | 'dlc';
	isNsfw?: boolean;
	parentStoreGameId?: string | null;
};

function normalizeName(value: string): string {
	return value
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, ' ')
		.trim()
		.replace(/\s+/g, ' ');
}

function safeParse<T>(raw: string | null | undefined, fallback: T): T {
	if (!raw) return fallback;
	try {
		return JSON.parse(raw) as T;
	} catch {
		return fallback;
	}
}

function hasRealReqs(req: ParsedRequirements | null | undefined): req is ParsedRequirements {
	return Boolean(req && Object.keys(req).length > 0);
}

export function primaryImageUrl(images: { type: string; url: string }[]): string | null {
	return (
		images.find(
			(i) => i.type === 'DieselGameBoxTall' || i.type === 'header' || i.type === 'portrait'
		)?.url ??
		images[0]?.url ??
		null
	);
}

export async function getCachedListings(
	provider: string,
	storeGameIds: string[]
): Promise<Map<string, CachedListing>> {
	const result = new Map<string, CachedListing>();
	if (storeGameIds.length === 0) return result;

	await ensureDbSchema();
	const db = getDb();

	// Chunk IN queries to stay safely below SQLite's bind-variable limit
	for (let i = 0; i < storeGameIds.length; i += 200) {
		const chunk = storeGameIds.slice(i, i + 200);
		const rows = await db
			.select({
				listing: gameListings,
				game: games
			})
			.from(gameListings)
			.innerJoin(games, eq(gameListings.gameId, games.id))
			.where(and(eq(gameListings.provider, provider), inArray(gameListings.storeGameId, chunk)));

		for (const { listing, game } of rows) {
			result.set(listing.storeGameId, {
				listingId: listing.id,
				gameId: listing.gameId,
				provider: listing.provider,
				storeGameId: listing.storeGameId,
				parentListingId: listing.parentListingId,
				title: listing.title,
				description: listing.description ?? game.description,
				images: safeParse(listing.imagesJson, []),
				requirements: safeParse(listing.requirementsJson, null),
				tags: safeParse(listing.tagsJson, []),
				gameTags: safeParse(game.tagsJson, []),
				coopModes: safeParse(game.coopModesJson, []),
				rating: game.rating,
				maxPlayers: game.maxPlayers,
				price: safeParse(listing.priceJson, null),
				providerMeta: safeParse(listing.providerMetaJson, {}),
				fetchedAt: listing.fetchedAt
			});
		}
	}

	return result;
}

/**
 * Upserts canonical `games` and store-specific `game_listings` without creating
 * orphan `games` rows on re-enrichment. Uses batched libSQL writes so importing
 * dozens of games over remote Turso HTTP takes ~1-2 roundtrips instead of N*3.
 */
export async function upsertListings(
	provider: string,
	inputs: UpsertListingInput[],
	existingCache?: Map<string, CachedListing>
): Promise<Map<string, string>> {
	const listingIdByStoreId = new Map<string, string>();
	if (inputs.length === 0) return listingIdByStoreId;

	await ensureDbSchema();
	const db = getDb();
	const client = getLibsqlClient();
	const now = Date.now();

	const existing =
		existingCache ??
		(await getCachedListings(
			provider,
			inputs.map((i) => i.storeGameId)
		));

	// Process base games before DLCs so parentStoreGameId resolves cleanly
	const ordered = [
		...inputs.filter((i) => i.kind === 'game'),
		...inputs.filter((i) => i.kind === 'dlc')
	];

	// Pre-fetch all canonical matches in one batched SELECT instead of 1 query per game
	const normsToLookup = [
		...new Set(
			ordered
				.filter((i) => !existing.has(i.storeGameId) && i.kind === 'game')
				.map((i) => normalizeName(i.title))
				.filter(Boolean)
		)
	];

	const canonicalByNorm = new Map<string, { id: string; tags: string[]; coopModes: string[] }>();
	for (let i = 0; i < normsToLookup.length; i += 200) {
		const chunk = normsToLookup.slice(i, i + 200);
		const rows = await db
			.select({
				id: games.id,
				normalizedName: games.normalizedName,
				tagsJson: games.tagsJson,
				coopModesJson: games.coopModesJson
			})
			.from(games)
			.where(and(eq(games.kind, 'game'), inArray(games.normalizedName, chunk)));

		for (const row of rows) {
			if (!canonicalByNorm.has(row.normalizedName)) {
				canonicalByNorm.set(row.normalizedName, {
					id: row.id,
					tags: safeParse<string[]>(row.tagsJson, []),
					coopModes: safeParse<string[]>(row.coopModesJson, [])
				});
			}
		}
	}

	const statements: Array<{ sql: string; args: (string | number | null)[] }> = [];

	for (const input of ordered) {
		const prev = existing.get(input.storeGameId);
		const norm = normalizeName(input.title);
		const mergedTags = [...new Set([...(prev?.tags ?? []), ...input.tags])];
		const mergedCoop = [...new Set([...(prev?.coopModes ?? []), ...(input.coopModes ?? [])])];
		const mergedImages = input.images.length > 0 ? input.images : (prev?.images ?? []);
		const mergedDesc = input.description ?? prev?.description ?? null;
		const mergedReqs = hasRealReqs(input.requirements)
			? input.requirements
			: hasRealReqs(prev?.requirements)
				? prev.requirements
				: (input.requirements ?? prev?.requirements ?? null);
		const mergedPrice = input.price ?? prev?.price ?? null;
		const mergedRating = input.rating ?? prev?.rating ?? null;
		const mergedMaxPlayers = input.maxPlayers ?? prev?.maxPlayers ?? null;

		let gameId = prev?.gameId;

		if (!gameId && input.kind === 'game' && norm) {
			const canonicalMatch = canonicalByNorm.get(norm);
			if (canonicalMatch) {
				gameId = canonicalMatch.id;
				const combinedTags = [...new Set([...canonicalMatch.tags, ...mergedTags])];
				const combinedCoop = [...new Set([...canonicalMatch.coopModes, ...mergedCoop])];
				canonicalMatch.tags = combinedTags;
				canonicalMatch.coopModes = combinedCoop;

				statements.push({
					sql: `UPDATE games
						SET tags_json = ?,
							coop_modes_json = ?,
							rating = COALESCE(?, rating),
							max_players = COALESCE(?, max_players),
							description = COALESCE(?, description),
							updated_at = ?
						WHERE id = ?`,
					args: [
						JSON.stringify(combinedTags),
						JSON.stringify(combinedCoop),
						mergedRating,
						mergedMaxPlayers,
						mergedDesc,
						now,
						gameId
					]
				});
			}
		}

		if (!gameId) {
			gameId = randomUUID();
			const normKey = norm || input.storeGameId;
			if (input.kind === 'game' && norm) {
				canonicalByNorm.set(norm, { id: gameId, tags: mergedTags, coopModes: mergedCoop });
			}
			statements.push({
				sql: `INSERT INTO games (
						id, normalized_name, name, description, primary_image_url,
						tags_json, coop_modes_json, rating, max_players, kind, is_nsfw,
						created_at, updated_at
					) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
				args: [
					gameId,
					normKey,
					input.title,
					mergedDesc,
					primaryImageUrl(mergedImages),
					JSON.stringify(mergedTags),
					JSON.stringify(mergedCoop),
					mergedRating,
					mergedMaxPlayers,
					input.kind,
					input.isNsfw ? 1 : 0,
					now,
					now
				]
			});
		} else if (prev) {
			const combinedGameTags = [...new Set([...prev.gameTags, ...mergedTags])];
			const combinedGameCoop = [...new Set([...prev.coopModes, ...mergedCoop])];
			statements.push({
				sql: `UPDATE games
					SET description = COALESCE(?, description),
						primary_image_url = COALESCE(?, primary_image_url),
						tags_json = ?,
						coop_modes_json = ?,
						rating = COALESCE(?, rating),
						max_players = COALESCE(?, max_players),
						updated_at = ?
					WHERE id = ?`,
				args: [
					mergedDesc,
					primaryImageUrl(mergedImages),
					JSON.stringify(combinedGameTags),
					JSON.stringify(combinedGameCoop),
					mergedRating,
					mergedMaxPlayers,
					now,
					gameId
				]
			});
		}

		const parentListingId = input.parentStoreGameId
			? (listingIdByStoreId.get(input.parentStoreGameId) ?? prev?.parentListingId ?? null)
			: (prev?.parentListingId ?? null);

		const listingId = prev?.listingId ?? randomUUID();
		const imagesJson = JSON.stringify(mergedImages);
		const reqsJson = mergedReqs ? JSON.stringify(mergedReqs) : null;
		const tagsJson = JSON.stringify(mergedTags);
		const priceJson = mergedPrice ? JSON.stringify(mergedPrice) : null;
		const metaJson = JSON.stringify({ ...prev?.providerMeta, ...input.providerMeta });

		statements.push({
			sql: `INSERT INTO game_listings (
					id, game_id, provider, store_game_id, title, description,
					images_json, requirements_json, tags_json, price_json,
					provider_meta_json, parent_listing_id, fetched_at
				) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
				ON CONFLICT(provider, store_game_id) DO UPDATE SET
					title = excluded.title,
					description = excluded.description,
					images_json = excluded.images_json,
					requirements_json = excluded.requirements_json,
					tags_json = excluded.tags_json,
					price_json = excluded.price_json,
					provider_meta_json = excluded.provider_meta_json,
					parent_listing_id = excluded.parent_listing_id,
					fetched_at = excluded.fetched_at`,
			args: [
				listingId,
				gameId,
				provider,
				input.storeGameId,
				input.title,
				mergedDesc,
				imagesJson,
				reqsJson,
				tagsJson,
				priceJson,
				metaJson,
				parentListingId,
				now
			]
		});

		listingIdByStoreId.set(input.storeGameId, listingId);
	}

	for (let i = 0; i < statements.length; i += 80) {
		await client.batch(statements.slice(i, i + 80), 'write');
	}

	return listingIdByStoreId;
}

export async function linkUserGames(
	userId: string,
	entries: Array<{ listingId: string; playtimeMinutes?: number }>
): Promise<void> {
	if (entries.length === 0) return;
	await ensureDbSchema();
	const client = getLibsqlClient();
	const now = Date.now();

	const statements = entries.map((entry) => ({
		sql: `INSERT INTO user_games (user_id, listing_id, playtime_minutes, last_synced_at)
			VALUES (?, ?, ?, ?)
			ON CONFLICT(user_id, listing_id) DO UPDATE SET
				playtime_minutes = excluded.playtime_minutes,
				last_synced_at = excluded.last_synced_at`,
		args: [userId, entry.listingId, entry.playtimeMinutes ?? 0, now]
	}));

	for (let i = 0; i < statements.length; i += 80) {
		await client.batch(statements.slice(i, i + 80), 'write');
	}
}

export async function replaceUserGamesByProvider(
	userId: string,
	provider: string,
	entries: Array<{ listingId: string; playtimeMinutes?: number }>,
	options?: { preserveExistingOnTruncated?: boolean }
): Promise<void> {
	await ensureDbSchema();
	const client = getLibsqlClient();
	const now = Date.now();

	const statements: Array<{ sql: string; args: (string | number | null)[] }> = entries.map(
		(entry) => ({
			sql: `INSERT INTO user_games (user_id, listing_id, playtime_minutes, last_synced_at)
				VALUES (?, ?, ?, ?)
				ON CONFLICT(user_id, listing_id) DO UPDATE SET
					playtime_minutes = excluded.playtime_minutes,
					last_synced_at = excluded.last_synced_at`,
			args: [userId, entry.listingId, entry.playtimeMinutes ?? 0, now]
		})
	);

	if (!options?.preserveExistingOnTruncated) {
		const existingRes = await client.execute({
			sql: `SELECT ug.listing_id
				FROM user_games ug
				INNER JOIN game_listings gl ON gl.id = ug.listing_id
				WHERE ug.user_id = ? AND gl.provider = ?`,
			args: [userId, provider]
		});

		const nextIds = new Set(entries.map((e) => e.listingId));
		const staleIds = existingRes.rows
			.map((r) => String(r.listing_id ?? ''))
			.filter((id) => Boolean(id) && !nextIds.has(id));

		for (let i = 0; i < staleIds.length; i += 100) {
			const chunk = staleIds.slice(i, i + 100);
			const placeholders = chunk.map(() => '?').join(', ');
			statements.push({
				sql: `DELETE FROM user_games WHERE user_id = ? AND listing_id IN (${placeholders})`,
				args: [userId, ...chunk]
			});
		}
	}

	if (statements.length > 0) {
		// Single write batch runs all upserts + stale deletes atomically in one transaction
		await client.batch(statements, 'write');
	}
}

export async function deleteUserGamesByProvider(userId: string, provider: string): Promise<void> {
	await ensureDbSchema();
	const client = getLibsqlClient();
	await client.execute({
		sql: `DELETE FROM user_games
			WHERE user_id = ?
			  AND listing_id IN (SELECT id FROM game_listings WHERE provider = ?)`,
		args: [userId, provider]
	});
}

export async function getUserLibraryByProvider(userId: string, provider?: string) {
	await ensureDbSchema();
	const db = getDb();

	const rows = await db
		.select({
			playtimeMinutes: userGames.playtimeMinutes,
			listing: gameListings,
			game: games
		})
		.from(userGames)
		.innerJoin(gameListings, eq(userGames.listingId, gameListings.id))
		.innerJoin(games, eq(gameListings.gameId, games.id))
		.where(
			provider
				? and(eq(userGames.userId, userId), eq(gameListings.provider, provider))
				: eq(userGames.userId, userId)
		);

	return rows.map(({ listing, game, playtimeMinutes }) => ({
		listingId: listing.id,
		gameId: game.id,
		provider: listing.provider,
		storeGameId: listing.storeGameId,
		parentListingId: listing.parentListingId,
		kind: game.kind,
		title: listing.title,
		description: listing.description ?? game.description,
		images: safeParse<{ type: string; url: string }[]>(listing.imagesJson, []),
		tags: safeParse<string[]>(listing.tagsJson, []),
		coopModes: safeParse<string[]>(game.coopModesJson, []),
		rating: game.rating,
		maxPlayers: game.maxPlayers,
		price: safeParse<GamePrice | null>(listing.priceJson, null),
		requirements: safeParse<ParsedRequirements | null>(listing.requirementsJson, null),
		providerMeta: safeParse<Record<string, unknown>>(listing.providerMetaJson, {}),
		playtimeMinutes
	}));
}

export async function getCatalogRecommendations(
	tags: string[],
	limit = 20
): Promise<RecommendedGame[]> {
	await ensureDbSchema();
	const db = getDb();

	const rows = await db
		.select({
			game: games,
			listing: gameListings
		})
		.from(games)
		.leftJoin(gameListings, eq(gameListings.gameId, games.id))
		.where(and(eq(games.kind, 'game'), eq(games.isNsfw, false)))
		.orderBy(desc(games.updatedAt))
		.limit(150);

	const normalizedTargets = new Set(tags.map((t) => t.toLowerCase()));
	const byGameId = new Map<string, RecommendedGame & { score: number }>();

	for (const { game, listing } of rows) {
		if (byGameId.has(game.id)) continue;
		const gameTags = safeParse<string[]>(game.tagsJson, []);
		const matched = gameTags.filter((t) => normalizedTargets.has(t.toLowerCase()));
		const price = safeParse<GamePrice | null>(listing?.priceJson, null);

		byGameId.set(game.id, {
			appId: Number(listing?.storeGameId) || hashIdFromString(game.name),
			name: game.name,
			imageUrl: game.primaryImageUrl ?? '',
			categories: matched.length > 0 ? matched.slice(0, 3) : gameTags.slice(0, 2),
			rating: game.rating,
			description: game.description ?? listing?.description ?? '',
			price: price?.formatted ?? '',
			score: matched.length
		});
	}

	return [...byGameId.values()]
		.toSorted((a, b) => b.score - a.score || (b.rating ?? 0) - (a.rating ?? 0))
		.slice(0, limit)
		.map(({ score: _score, ...rec }) => rec);
}

export type CurationMissingField = 'price' | 'rating' | 'tags' | 'image' | 'description';
export type CurationMissingFilter = CurationMissingField | 'any';

export type ProviderCurationSummary = {
	total: number;
	curated: number;
	missingPrice: number;
	missingRating: number;
	missingTags: number;
	missingImage: number;
	missingDescription: number;
};

export type IncompleteListingEntry = {
	provider: string;
	storeGameId: string;
	title: string;
	epicNamespace: string | null;
	offerId: string | null;
	missingFields: CurationMissingField[];
};

export type CatalogCurationReport = {
	summary: Record<'steam' | 'epic' | 'xbox', ProviderCurationSummary>;
	listings: IncompleteListingEntry[];
};

function createEmptyProviderSummary(): ProviderCurationSummary {
	return {
		total: 0,
		curated: 0,
		missingPrice: 0,
		missingRating: 0,
		missingTags: 0,
		missingImage: 0,
		missingDescription: 0
	};
}

export async function getCatalogCurationReport(
	options: {
		provider?: string;
		missing?: CurationMissingFilter;
		limit?: number;
	} = {}
): Promise<CatalogCurationReport> {
	await ensureDbSchema();
	const db = getDb();

	const providerFilter = options.provider?.trim() || 'epic';
	const missingFilter: CurationMissingFilter = options.missing ?? 'price';
	const limit = Math.min(500, Math.max(1, options.limit ?? 200));

	const rows = await db
		.select({
			provider: gameListings.provider,
			storeGameId: gameListings.storeGameId,
			title: gameListings.title,
			listingDescription: gameListings.description,
			gameDescription: games.description,
			imagesJson: gameListings.imagesJson,
			primaryImageUrl: games.primaryImageUrl,
			listingTagsJson: gameListings.tagsJson,
			gameTagsJson: games.tagsJson,
			priceJson: gameListings.priceJson,
			rating: games.rating,
			providerMetaJson: gameListings.providerMetaJson
		})
		.from(gameListings)
		.innerJoin(games, eq(gameListings.gameId, games.id));

	const summary: Record<'steam' | 'epic' | 'xbox', ProviderCurationSummary> = {
		steam: createEmptyProviderSummary(),
		epic: createEmptyProviderSummary(),
		xbox: createEmptyProviderSummary()
	};

	const listings: IncompleteListingEntry[] = [];

	for (const row of rows) {
		const hasPrice = safeParse<GamePrice | null>(row.priceJson, null) !== null;
		const hasRating = row.rating !== null && row.rating !== undefined;
		const hasTags =
			safeParse<string[]>(row.listingTagsJson, []).length > 0 ||
			safeParse<string[]>(row.gameTagsJson, []).length > 0;
		const hasImage =
			safeParse<{ type: string; url: string }[]>(row.imagesJson, []).length > 0 ||
			Boolean(row.primaryImageUrl);
		const hasDescription = Boolean((row.listingDescription ?? row.gameDescription)?.trim());

		const missingFields: CurationMissingField[] = [];
		if (!hasPrice) missingFields.push('price');
		if (!hasRating) missingFields.push('rating');
		if (!hasTags) missingFields.push('tags');
		if (!hasImage) missingFields.push('image');
		if (!hasDescription) missingFields.push('description');

		if (row.provider === 'steam' || row.provider === 'epic' || row.provider === 'xbox') {
			const bucket = summary[row.provider];
			bucket.total += 1;
			if (hasPrice && hasRating && hasTags && hasImage) {
				bucket.curated += 1;
			}
			if (!hasPrice) bucket.missingPrice += 1;
			if (!hasRating) bucket.missingRating += 1;
			if (!hasTags) bucket.missingTags += 1;
			if (!hasImage) bucket.missingImage += 1;
			if (!hasDescription) bucket.missingDescription += 1;
		}

		if (listings.length >= limit) continue;
		if (providerFilter !== 'all' && row.provider !== providerFilter) continue;

		const matchesMissing =
			missingFilter === 'any' ? missingFields.length > 0 : missingFields.includes(missingFilter);
		if (!matchesMissing) continue;

		const meta = safeParse<Record<string, unknown>>(row.providerMetaJson, {});
		const epicNamespace =
			typeof meta.epicNamespace === 'string'
				? meta.epicNamespace
				: typeof meta.namespace === 'string'
					? meta.namespace
					: null;
		const offerId = typeof meta.offerId === 'string' ? meta.offerId : null;

		listings.push({
			provider: row.provider,
			storeGameId: row.storeGameId,
			title: row.title,
			epicNamespace,
			offerId,
			missingFields
		});
	}

	return { summary, listings };
}

/**
 * Last-resort curation patch — lets an offline curation script (like curate_epic_offers.py)
 * fill missing tags, price, images, rating or description on existing listings.
 */
export async function patchListingCuration(patch: {
	provider: string;
	storeGameId: string;
	tags?: string[];
	coopModes?: string[];
	price?: GamePrice | null;
	images?: { type: string; url: string }[];
	description?: string | null;
	rating?: number | null;
	maxPlayers?: string | null;
}): Promise<boolean> {
	await ensureDbSchema();
	const db = getDb();

	const joined = await db
		.select({ listing: gameListings, game: games })
		.from(gameListings)
		.innerJoin(games, eq(gameListings.gameId, games.id))
		.where(
			and(
				eq(gameListings.provider, patch.provider),
				eq(gameListings.storeGameId, patch.storeGameId)
			)
		)
		.get();

	if (!joined) return false;
	const { listing: row, game } = joined;

	const now = Date.now();
	const nextListingTags = patch.tags
		? [...new Set([...safeParse<string[]>(row.tagsJson, []), ...patch.tags])]
		: safeParse<string[]>(row.tagsJson, []);
	const nextGameTags = patch.tags
		? [...new Set([...safeParse<string[]>(game.tagsJson, []), ...patch.tags])]
		: safeParse<string[]>(game.tagsJson, []);
	const nextGameCoop = patch.coopModes
		? [...new Set([...safeParse<string[]>(game.coopModesJson, []), ...patch.coopModes])]
		: undefined;
	const nextImages = patch.images?.length
		? patch.images
		: safeParse<{ type: string; url: string }[]>(row.imagesJson, []);

	await db
		.update(gameListings)
		.set({
			tagsJson: JSON.stringify(nextListingTags),
			imagesJson: JSON.stringify(nextImages),
			...(patch.price !== undefined
				? { priceJson: patch.price ? JSON.stringify(patch.price) : null }
				: {}),
			...(patch.description !== undefined ? { description: patch.description } : {}),
			fetchedAt: now
		})
		.where(eq(gameListings.id, row.id));

	const nextPrimaryImage = patch.images?.length ? primaryImageUrl(nextImages) : null;
	await db
		.update(games)
		.set({
			tagsJson: JSON.stringify(nextGameTags),
			...(nextGameCoop ? { coopModesJson: JSON.stringify(nextGameCoop) } : {}),
			...(nextPrimaryImage ? { primaryImageUrl: nextPrimaryImage } : {}),
			...(patch.description != null ? { description: patch.description } : {}),
			...(patch.rating != null ? { rating: patch.rating } : {}),
			...(patch.maxPlayers != null ? { maxPlayers: patch.maxPlayers } : {}),
			updatedAt: now
		})
		.where(eq(games.id, row.gameId));

	return true;
}
