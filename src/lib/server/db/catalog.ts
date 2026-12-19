import { hasRequirementDetails } from '$lib/domain/specs';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { hashIdFromString, normalizeGameName } from '$lib/domain/matching';
import type { ServerDeps } from '../deps';
import { chunk } from './chunk';
import { gameListings, games, userGames } from './schema';
import type { GamePrice, ParsedRequirements, RecommendedGame } from '$lib/types';
import { isStoreId, STORE_IDS, type StoreId } from '$lib/platforms';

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

export function safeParse<T>(raw: string | null | undefined, fallback: T): T {
	if (!raw) return fallback;
	try {
		return JSON.parse(raw) as T;
	} catch {
		return fallback;
	}
}

function dedupe<T>(a: T[], b: T[]): T[] {
	return [...new Set([...a, ...b])];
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
	deps: ServerDeps,
	provider: string,
	storeGameIds: string[]
): Promise<Map<string, CachedListing>> {
	const result = new Map<string, CachedListing>();
	if (storeGameIds.length === 0) return result;

	await deps.ready();
	const db = deps.db;

	for (const batch of chunk(storeGameIds)) {
		const rows = await db
			.select({ listing: gameListings, game: games })
			.from(gameListings)
			.innerJoin(games, eq(gameListings.gameId, games.id))
			.where(and(eq(gameListings.provider, provider), inArray(gameListings.storeGameId, batch)));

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
 * orphan `games` rows on re-enrichment, in batched libSQL writes.
 */
export async function upsertListings(
	deps: ServerDeps,
	provider: string,
	inputs: UpsertListingInput[],
	existingCache?: Map<string, CachedListing>
): Promise<Map<string, string>> {
	const listingIdByStoreId = new Map<string, string>();
	if (inputs.length === 0) return listingIdByStoreId;

	await deps.ready();
	const db = deps.db;
	const now = Date.now();

	const existing =
		existingCache ??
		(await getCachedListings(
			deps,
			provider,
			inputs.map((i) => i.storeGameId)
		));

	// Process base games before DLCs so parentStoreGameId resolves cleanly
	const ordered = [
		...inputs.filter((i) => i.kind === 'game'),
		...inputs.filter((i) => i.kind === 'dlc')
	];

	const normsToLookup = [
		...new Set(
			ordered
				.filter((i) => !existing.has(i.storeGameId) && i.kind === 'game')
				.map((i) => normalizeGameName(i.title))
				.filter(Boolean)
		)
	];

	const canonicalByNorm = new Map<string, { id: string; tags: string[]; coopModes: string[] }>();
	for (const batch of chunk(normsToLookup)) {
		const rows = await db
			.select({
				id: games.id,
				normalizedName: games.normalizedName,
				tagsJson: games.tagsJson,
				coopModesJson: games.coopModesJson
			})
			.from(games)
			.where(and(eq(games.kind, 'game'), inArray(games.normalizedName, batch)));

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

	const statements: Array<Parameters<typeof db.batch>[0][number]> = [];

	for (const input of ordered) {
		const prev = existing.get(input.storeGameId);
		const norm = normalizeGameName(input.title);
		const mergedTags = dedupe(prev?.tags ?? [], input.tags);
		const mergedCoop = dedupe(prev?.coopModes ?? [], input.coopModes ?? []);
		const mergedImages = input.images.length > 0 ? input.images : (prev?.images ?? []);
		const mergedDesc = input.description ?? prev?.description ?? null;
		const mergedReqs = hasRequirementDetails(input.requirements)
			? input.requirements
			: hasRequirementDetails(prev?.requirements)
				? prev.requirements
				: (input.requirements ?? prev?.requirements ?? null);
		const mergedPrice = input.price ?? prev?.price ?? null;
		const mergedRating = input.rating ?? prev?.rating ?? null;
		const mergedMaxPlayers = input.maxPlayers ?? prev?.maxPlayers ?? null;

		let gameId = prev?.gameId;
		let gameUpdate: { tags: string[]; coopModes: string[]; image: string | null } | null = null;

		if (!gameId && input.kind === 'game' && norm) {
			const canonicalMatch = canonicalByNorm.get(norm);
			if (canonicalMatch) {
				gameId = canonicalMatch.id;
				canonicalMatch.tags = dedupe(canonicalMatch.tags, mergedTags);
				canonicalMatch.coopModes = dedupe(canonicalMatch.coopModes, mergedCoop);
				gameUpdate = {
					tags: canonicalMatch.tags,
					coopModes: canonicalMatch.coopModes,
					image: null
				};
			}
		} else if (prev) {
			gameUpdate = {
				tags: dedupe(prev.gameTags, mergedTags),
				coopModes: dedupe(prev.coopModes, mergedCoop),
				image: primaryImageUrl(mergedImages)
			};
		}

		if (!gameId) {
			gameId = randomUUID();
			if (input.kind === 'game' && norm) {
				canonicalByNorm.set(norm, { id: gameId, tags: mergedTags, coopModes: mergedCoop });
			}
			statements.push(
				db.insert(games).values({
					id: gameId,
					normalizedName: norm || input.storeGameId,
					name: input.title,
					description: mergedDesc,
					primaryImageUrl: primaryImageUrl(mergedImages),
					tagsJson: JSON.stringify(mergedTags),
					coopModesJson: JSON.stringify(mergedCoop),
					rating: mergedRating,
					maxPlayers: mergedMaxPlayers,
					kind: input.kind,
					isNsfw: Boolean(input.isNsfw),
					createdAt: now,
					updatedAt: now
				})
			);
		} else if (gameUpdate) {
			statements.push(
				db
					.update(games)
					.set({
						...(mergedDesc != null ? { description: mergedDesc } : {}),
						...(gameUpdate.image != null ? { primaryImageUrl: gameUpdate.image } : {}),
						tagsJson: JSON.stringify(gameUpdate.tags),
						coopModesJson: JSON.stringify(gameUpdate.coopModes),
						...(mergedRating != null ? { rating: mergedRating } : {}),
						...(mergedMaxPlayers != null ? { maxPlayers: mergedMaxPlayers } : {}),
						...(input.isNsfw !== undefined ? { isNsfw: input.isNsfw } : {}),
						updatedAt: now
					})
					.where(eq(games.id, gameId))
			);
		}

		const parentListingId = input.parentStoreGameId
			? (listingIdByStoreId.get(input.parentStoreGameId) ?? prev?.parentListingId ?? null)
			: (prev?.parentListingId ?? null);

		const listingId = prev?.listingId ?? randomUUID();
		const listingFields = {
			title: input.title,
			description: mergedDesc,
			imagesJson: JSON.stringify(mergedImages),
			requirementsJson: mergedReqs ? JSON.stringify(mergedReqs) : null,
			tagsJson: JSON.stringify(mergedTags),
			priceJson: mergedPrice ? JSON.stringify(mergedPrice) : null,
			providerMetaJson: JSON.stringify({ ...prev?.providerMeta, ...input.providerMeta }),
			parentListingId,
			fetchedAt: now
		};

		statements.push(
			db
				.insert(gameListings)
				.values({
					id: listingId,
					gameId,
					provider,
					storeGameId: input.storeGameId,
					...listingFields
				})
				.onConflictDoUpdate({
					target: [gameListings.provider, gameListings.storeGameId],
					set: listingFields
				})
		);

		listingIdByStoreId.set(input.storeGameId, listingId);
	}

	for (const batch of chunk(statements, 80)) {
		await db.batch(batch as [(typeof batch)[0], ...typeof batch]);
	}

	return listingIdByStoreId;
}

export async function replaceUserGamesByProvider(
	deps: ServerDeps,
	userId: string,
	provider: string,
	entries: Array<{ listingId: string; playtimeMinutes?: number }>,
	options?: { preserveExistingOnTruncated?: boolean }
): Promise<void> {
	await deps.ready();
	const db = deps.db;
	const now = Date.now();
	const statements: Array<Parameters<typeof db.batch>[0][number]> = [];

	if (!options?.preserveExistingOnTruncated) {
		const providerListings = db
			.select({ id: gameListings.id })
			.from(gameListings)
			.where(eq(gameListings.provider, provider));
		statements.push(
			db
				.delete(userGames)
				.where(and(eq(userGames.userId, userId), inArray(userGames.listingId, providerListings)))
		);
	}

	for (const batch of chunk(entries)) {
		statements.push(
			db
				.insert(userGames)
				.values(
					batch.map((entry) => ({
						userId,
						listingId: entry.listingId,
						playtimeMinutes: entry.playtimeMinutes ?? 0,
						lastSyncedAt: now
					}))
				)
				.onConflictDoUpdate({
					target: [userGames.userId, userGames.listingId],
					set: {
						playtimeMinutes: sql`excluded.playtime_minutes`,
						lastSyncedAt: sql`excluded.last_synced_at`
					}
				})
		);
	}

	if (statements.length > 0) {
		await db.batch(statements as [(typeof statements)[0], ...typeof statements]);
	}
}

export const LISTING_SUMMARY_COLUMNS = {
	storeGameId: gameListings.storeGameId,
	title: gameListings.title,
	parentListingId: gameListings.parentListingId,
	kind: games.kind,
	providerMetaJson: gameListings.providerMetaJson
};

export function toListingSummary(row: {
	storeGameId: string;
	title: string;
	parentListingId: string | null;
	kind: string;
	providerMetaJson: string;
}) {
	return {
		storeGameId: row.storeGameId,
		title: row.title,
		parentListingId: row.parentListingId,
		kind: row.kind,
		providerMeta: safeParse<Record<string, unknown>>(row.providerMetaJson, {})
	};
}

export async function getUserLibraryByProvider(deps: ServerDeps, userId: string, provider: string) {
	await deps.ready();
	const rows = await deps.db
		.select(LISTING_SUMMARY_COLUMNS)
		.from(userGames)
		.innerJoin(gameListings, eq(userGames.listingId, gameListings.id))
		.innerJoin(games, eq(gameListings.gameId, games.id))
		.where(and(eq(userGames.userId, userId), eq(gameListings.provider, provider)));
	return rows.map(toListingSummary);
}

export async function getCatalogRecommendations(
	deps: ServerDeps,
	tags: string[],
	limit = 20
): Promise<RecommendedGame[]> {
	await deps.ready();
	const db = deps.db;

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
			steamAppId: listing?.provider === 'steam' ? Number(listing.storeGameId) || null : null,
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

type CurationMissingField = 'price' | 'rating' | 'tags' | 'image' | 'description';
export type CurationMissingFilter = CurationMissingField | 'any';

const emptySummary = () => ({
	total: 0,
	curated: 0,
	missingPrice: 0,
	missingRating: 0,
	missingTags: 0,
	missingImage: 0,
	missingDescription: 0
});

export async function getCatalogCurationReport(
	deps: ServerDeps,
	options: {
		provider?: string;
		missing?: CurationMissingFilter;
		limit?: number;
	} = {}
) {
	await deps.ready();
	const providerFilter = options.provider?.trim() || 'epic';
	const missingFilter: CurationMissingFilter = options.missing ?? 'price';
	const limit = Math.min(500, Math.max(1, options.limit ?? 200));

	const rows = await deps.db
		.select({ listing: gameListings, game: games })
		.from(gameListings)
		.innerJoin(games, eq(gameListings.gameId, games.id));

	const summary = Object.fromEntries(STORE_IDS.map((id) => [id, emptySummary()])) as Record<
		StoreId,
		ReturnType<typeof emptySummary>
	>;

	const listings: Array<{
		provider: string;
		storeGameId: string;
		title: string;
		epicNamespace: string | null;
		offerId: string | null;
		missingFields: CurationMissingField[];
	}> = [];

	for (const { listing, game } of rows) {
		const checks: Array<[CurationMissingField, keyof ReturnType<typeof emptySummary>, boolean]> = [
			['price', 'missingPrice', safeParse<GamePrice | null>(listing.priceJson, null) !== null],
			['rating', 'missingRating', game.rating !== null && game.rating !== undefined],
			[
				'tags',
				'missingTags',
				safeParse<string[]>(listing.tagsJson, []).length > 0 ||
					safeParse<string[]>(game.tagsJson, []).length > 0
			],
			[
				'image',
				'missingImage',
				safeParse<{ type: string; url: string }[]>(listing.imagesJson, []).length > 0 ||
					Boolean(game.primaryImageUrl)
			],
			[
				'description',
				'missingDescription',
				Boolean((listing.description ?? game.description)?.trim())
			]
		];

		const bucket = isStoreId(listing.provider) ? summary[listing.provider] : null;
		if (bucket) {
			bucket.total += 1;
			if (checks.slice(0, 4).every(([, , ok]) => ok)) bucket.curated += 1;
		}

		const missingFields: CurationMissingField[] = [];
		for (const [field, bucketKey, ok] of checks) {
			if (!ok) {
				missingFields.push(field);
				if (bucket) bucket[bucketKey] += 1;
			}
		}

		if (listings.length >= limit) continue;
		if (providerFilter !== 'all' && listing.provider !== providerFilter) continue;

		const matchesMissing =
			missingFilter === 'any' ? missingFields.length > 0 : missingFields.includes(missingFilter);
		if (!matchesMissing) continue;

		const meta = safeParse<Record<string, unknown>>(listing.providerMetaJson, {});
		const epicNamespace =
			typeof meta.epicNamespace === 'string'
				? meta.epicNamespace
				: typeof meta.namespace === 'string'
					? meta.namespace
					: null;
		const offerId = typeof meta.offerId === 'string' ? meta.offerId : null;

		listings.push({
			provider: listing.provider,
			storeGameId: listing.storeGameId,
			title: listing.title,
			epicNamespace,
			offerId,
			missingFields
		});
	}

	return { summary, listings };
}

/**
 * Curation patch: fills missing tags, price, images, rating or description on existing listings.
 */
export async function patchListingCuration(
	deps: ServerDeps,
	patch: {
		provider: string;
		storeGameId: string;
		tags?: string[];
		coopModes?: string[];
		price?: GamePrice | null;
		images?: { type: string; url: string }[];
		description?: string | null;
		rating?: number | null;
		maxPlayers?: string | null;
	}
): Promise<boolean> {
	const existing = (await getCachedListings(deps, patch.provider, [patch.storeGameId])).get(
		patch.storeGameId
	);
	if (!existing) return false;

	const db = deps.db;
	const now = Date.now();
	const nextListingTags = patch.tags ? dedupe(existing.tags, patch.tags) : existing.tags;
	const nextGameTags = patch.tags ? dedupe(existing.gameTags, patch.tags) : existing.gameTags;
	const nextGameCoop = patch.coopModes ? dedupe(existing.coopModes, patch.coopModes) : undefined;
	const nextImages = patch.images?.length ? patch.images : existing.images;
	const nextPrimaryImage = patch.images?.length ? primaryImageUrl(nextImages) : null;

	await db.batch([
		db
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
			.where(eq(gameListings.id, existing.listingId)),
		db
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
			.where(eq(games.id, existing.gameId))
	]);

	return true;
}
