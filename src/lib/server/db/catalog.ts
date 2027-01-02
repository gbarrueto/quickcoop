import { hasRequirementDetails } from '$lib/domain/specs';
import { and, desc, eq, inArray, isNull, ne, sql, type AnyColumn } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { isUnknownLabel, labelsOfTag, toGameTags, type GameTag } from '$lib/domain/game-tags';
import { hashIdFromString, normalizeGameName } from '$lib/domain/matching';
import { buildTagWeights, scoreRecommendationCandidate } from '$lib/domain/recommendations';
import type { ServerDeps } from '../deps';
import { chunk } from './chunk';
import { gameListings, games, secondaryAccountGames, userGames } from './schema';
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
	price: GamePrice | null;
	providerMeta: Record<string, unknown>;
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

const COVER_TYPES = new Set(['DieselGameBoxTall', 'header', 'portrait']);
/** Used in this order when a listing has none of `COVER_TYPES`. */
const FALLBACK_COVER_TYPES = [
	'OfferImageWide',
	'DieselStoreFrontWide',
	'DieselGameBox',
	'OfferImageTall',
	'DieselStoreFrontTall',
	'Thumbnail'
];

/** The image to use as the cover, or null. Epic also lists videos and logos among its images. */
export function primaryImageUrl(images: { type: string; url: string }[]): string | null {
	const pictures = images.filter((i) => /^https?:/.test(i.url) && !/video|logo/i.test(i.type));
	const cover =
		pictures.find((i) => COVER_TYPES.has(i.type)) ??
		FALLBACK_COVER_TYPES.map((type) => pictures.find((i) => i.type === type)).find(Boolean) ??
		pictures[0];
	return cover?.url ?? null;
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
				price: safeParse(listing.priceJson, null),
				providerMeta: safeParse(listing.providerMetaJson, {})
			});
		}
	}

	return result;
}

/** Saves the rating of games that still have none. */
export async function saveMissingRatings(
	deps: ServerDeps,
	ratings: Array<{ gameId: string; rating: number }>
): Promise<void> {
	const updates = ratings.map(({ gameId, rating }) =>
		deps.db
			.update(games)
			.set({ rating })
			.where(and(eq(games.id, gameId), isNull(games.rating)))
	);
	const [first, ...rest] = updates;
	if (first) await deps.db.batch([first, ...rest]);
}

/** Saves the offer that sells each Epic listing, and its page when the catalog lacks it. */
export async function saveEpicOffers(
	deps: ServerDeps,
	offers: Array<{ listingId: string; offerId: string; slug: string | null }>
): Promise<void> {
	const meta = gameListings.providerMetaJson;
	const updates = offers.map(({ listingId, offerId, slug }) =>
		deps.db
			.update(gameListings)
			.set({
				providerMetaJson: sql`json_set(${meta}, '$.offerId', ${offerId}, '$.slug', coalesce(json_extract(${meta}, '$.slug'), ${slug}))`
			})
			.where(eq(gameListings.id, listingId))
	);
	const [first, ...rest] = updates;
	if (first) await deps.db.batch([first, ...rest]);
}

/** Which of the given Steam apps the catalog knows, and which of those are free to play. */
export async function findFreeSteamApps(
	deps: ServerDeps,
	appIds: number[]
): Promise<{ known: Set<number>; free: Set<number> }> {
	const known = new Set<number>();
	const free = new Set<number>();
	await deps.ready();
	for (const batch of chunk(appIds.map(String))) {
		const rows = await deps.db
			.select({
				storeGameId: gameListings.storeGameId,
				isFree: sql<number>`coalesce(json_extract(${gameListings.priceJson}, '$.initial') = 0 and json_extract(${gameListings.priceJson}, '$.final') = 0, 0)`
			})
			.from(gameListings)
			.where(and(eq(gameListings.provider, 'steam'), inArray(gameListings.storeGameId, batch)));
		for (const row of rows) {
			const appId = Number(row.storeGameId);
			known.add(appId);
			if (row.isFree) free.add(appId);
		}
	}
	return { known, free };
}

/**
 * Upserts canonical `games` and store-specific `game_listings` without creating
 * orphan `games` rows on re-enrichment, in batched libSQL writes.
 */
export async function upsertListings(
	deps: ServerDeps,
	provider: string,
	inputs: UpsertListingInput[],
	existingCache?: Map<string, CachedListing>,
	options?: { overrideNullPrice?: boolean }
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
		const mergedPrice =
			options?.overrideNullPrice && input.price === null
				? null
				: (input.price ?? prev?.price ?? null);
		const mergedRating = input.rating ?? prev?.rating ?? null;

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

type EpicLibraryOwner = { userId: string } | { accountId: string };

/** Replaces the Epic listings linked to a user's main account or a secondary account. */
export async function replaceEpicOwnedListings(
	deps: ServerDeps,
	owner: EpicLibraryOwner,
	listingIds: string[],
	options?: { preserveExistingOnTruncated?: boolean }
): Promise<void> {
	await deps.ready();
	const db = deps.db;
	const uniqueIds = [...new Set(listingIds)];
	const statements: Array<Parameters<typeof db.batch>[0][number]> = [];

	if ('userId' in owner) {
		const now = Date.now();
		if (!options?.preserveExistingOnTruncated) {
			const epicListings = db
				.select({ id: gameListings.id })
				.from(gameListings)
				.where(eq(gameListings.provider, 'epic'));
			statements.push(
				db
					.delete(userGames)
					.where(
						and(eq(userGames.userId, owner.userId), inArray(userGames.listingId, epicListings))
					)
			);
		}
		for (const batch of chunk(uniqueIds)) {
			statements.push(
				db
					.insert(userGames)
					.values(
						batch.map((listingId) => ({ userId: owner.userId, listingId, lastSyncedAt: now }))
					)
					.onConflictDoUpdate({
						target: [userGames.userId, userGames.listingId],
						set: { lastSyncedAt: sql`excluded.last_synced_at` }
					})
			);
		}
	} else {
		if (!options?.preserveExistingOnTruncated) {
			statements.push(
				db.delete(secondaryAccountGames).where(eq(secondaryAccountGames.accountId, owner.accountId))
			);
		}
		for (const batch of chunk(uniqueIds)) {
			statements.push(
				db
					.insert(secondaryAccountGames)
					.values(batch.map((listingId) => ({ accountId: owner.accountId, listingId })))
					.onConflictDoNothing()
			);
		}
	}

	if (statements.length > 0) {
		await db.batch(statements as [(typeof statements)[0], ...typeof statements]);
	}
}

/** Epic listings linked to a user's main account or a secondary account. */
export async function getEpicOwnedListings(deps: ServerDeps, owner: EpicLibraryOwner) {
	await deps.ready();
	const columns = {
		storeGameId: gameListings.storeGameId,
		title: gameListings.title,
		parentListingId: gameListings.parentListingId,
		kind: games.kind,
		providerMetaJson: gameListings.providerMetaJson
	};
	const rows =
		'userId' in owner
			? await deps.db
					.select(columns)
					.from(userGames)
					.innerJoin(gameListings, eq(userGames.listingId, gameListings.id))
					.innerJoin(games, eq(gameListings.gameId, games.id))
					.where(and(eq(userGames.userId, owner.userId), eq(gameListings.provider, 'epic')))
			: await deps.db
					.select(columns)
					.from(secondaryAccountGames)
					.innerJoin(gameListings, eq(secondaryAccountGames.listingId, gameListings.id))
					.innerJoin(games, eq(gameListings.gameId, games.id))
					.where(eq(secondaryAccountGames.accountId, owner.accountId));
	return rows.map((row) => ({
		storeGameId: row.storeGameId,
		title: row.title,
		parentListingId: row.parentListingId,
		kind: row.kind,
		providerMeta: safeParse<Record<string, unknown>>(row.providerMetaJson, {})
	}));
}

/** Whether a JSON list of store labels has one that stands for the tag. */
function hasLabelOf(column: AnyColumn, tag: GameTag) {
	const labels = sql.join(
		labelsOfTag(tag).map((label) => sql`${label}`),
		sql`, `
	);
	return sql`(json_valid(${column}) AND EXISTS (SELECT 1 FROM json_each(${column}) WHERE replace(lower(value), '-', ' ') IN (${labels})))`;
}

const MAX_SQL_RECOMMENDATION_TAGS = 12;

export async function getCatalogRecommendations(
	deps: ServerDeps,
	tags: GameTag[],
	limit = 20
): Promise<RecommendedGame[]> {
	await deps.ready();
	const db = deps.db;

	const weights = buildTagWeights(tags);
	const sqlTagEntries = [...weights.entries()].slice(0, MAX_SQL_RECOMMENDATION_TAGS);
	const poolLimit = limit * 3;

	const ratingBonusSql = sql`CASE WHEN ${games.rating} IS NOT NULL THEN (min(100, max(0, ${games.rating})) / 100.0) * 2.0 ELSE 0 END`;
	const scoreSql =
		sqlTagEntries.length > 0
			? sql`(${sql.join(
					sqlTagEntries.map(
						([tag, weight]) =>
							sql`CASE WHEN ${hasLabelOf(games.tagsJson, tag)} OR ${hasLabelOf(games.coopModesJson, tag)} THEN ${weight} ELSE 0 END`
					),
					sql` + `
				)} + ${ratingBonusSql})`
			: ratingBonusSql;

	// Rank directly on `games` before loading listings so multi-store games do not consume extra
	// limit slots and older high-scoring titles are not hidden behind recently updated rows.
	const candidateGames = await db
		.select({
			id: games.id,
			name: games.name,
			description: games.description,
			primaryImageUrl: games.primaryImageUrl,
			tagsJson: games.tagsJson,
			coopModesJson: games.coopModesJson,
			rating: games.rating
		})
		.from(games)
		.where(and(eq(games.kind, 'game'), eq(games.isNsfw, false)))
		.orderBy(desc(scoreSql), desc(sql`COALESCE(${games.rating}, -1)`), desc(games.updatedAt))
		.limit(poolLimit);

	if (candidateGames.length === 0) return [];

	const scored = candidateGames
		.map((game) => {
			const gameTags = toGameTags([
				...safeParse<string[]>(game.tagsJson, []),
				...safeParse<string[]>(game.coopModesJson, [])
			]);
			return {
				game,
				categories: gameTags.toSorted((a, b) => Number(weights.has(b)) - Number(weights.has(a))),
				score: scoreRecommendationCandidate(gameTags, weights, game.rating)
			};
		})
		.toSorted(
			(a, b) =>
				b.score - a.score ||
				(b.game.rating ?? -1) - (a.game.rating ?? -1) ||
				a.game.name.localeCompare(b.game.name, 'en')
		)
		.slice(0, limit);

	type ListingPick = {
		gameId: string;
		provider: string;
		storeGameId: string;
		description: string | null;
		priceJson: string | null;
	};
	const listingsByGameId = new Map<string, ListingPick[]>();
	for (const batch of chunk(scored.map((entry) => entry.game.id))) {
		const rows = await db
			.select({
				gameId: gameListings.gameId,
				provider: gameListings.provider,
				storeGameId: gameListings.storeGameId,
				description: gameListings.description,
				priceJson: gameListings.priceJson
			})
			.from(gameListings)
			.where(inArray(gameListings.gameId, batch));

		for (const row of rows) {
			const list = listingsByGameId.get(row.gameId);
			if (list) list.push(row);
			else listingsByGameId.set(row.gameId, [row]);
		}
	}

	return scored.map(({ game, categories }) => {
		const listings = listingsByGameId.get(game.id) ?? [];
		const steamListing = listings.find((l) => l.provider === 'steam');
		const primaryListing = steamListing ?? listings[0];
		const steamAppId = steamListing ? Number(steamListing.storeGameId) || null : null;
		const appId =
			steamAppId ?? (Number(primaryListing?.storeGameId) || hashIdFromString(game.name));
		const price =
			safeParse<GamePrice | null>(steamListing?.priceJson, null) ??
			listings
				.map((l) => safeParse<GamePrice | null>(l.priceJson, null))
				.find((p): p is GamePrice => p !== null) ??
			null;
		const description =
			game.description ??
			primaryListing?.description ??
			listings.find((l) => l.description)?.description ??
			'';

		return {
			appId,
			steamAppId,
			name: game.name,
			imageUrl: game.primaryImageUrl ?? '',
			categories,
			rating: game.rating,
			description,
			price: price?.formatted ?? ''
		};
	});
}

type CurationMissingField = 'price' | 'rating' | 'tags' | 'image' | 'description';
type CurationMissingFilter = CurationMissingField | 'any';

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
		.innerJoin(games, eq(gameListings.gameId, games.id))
		// Stores give add-ons neither ratings nor genres: they would count as incomplete forever.
		.where(ne(games.kind, 'dlc'));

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

	const unknownTags = new Map<string, number>();

	for (const { listing, game } of rows) {
		for (const label of safeParse<string[]>(listing.tagsJson, []).filter(isUnknownLabel)) {
			unknownTags.set(label, (unknownTags.get(label) ?? 0) + 1);
		}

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

	return { summary, listings, unknownTags: Object.fromEntries(unknownTags) };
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
	}
): Promise<boolean> {
	const existingCache = await getCachedListings(deps, patch.provider, [patch.storeGameId]);
	const existing = existingCache.get(patch.storeGameId);
	if (!existing) return false;

	await upsertListings(
		deps,
		patch.provider,
		[
			{
				storeGameId: patch.storeGameId,
				title: existing.title,
				description: patch.description ?? null,
				images: patch.images ?? [],
				requirements: null,
				tags: patch.tags ?? [],
				coopModes: patch.coopModes,
				rating: patch.rating ?? null,
				price: patch.price === undefined ? existing.price : patch.price,
				providerMeta: {},
				kind: 'game'
			}
		],
		existingCache,
		{ overrideNullPrice: patch.price === null }
	);
	return true;
}
