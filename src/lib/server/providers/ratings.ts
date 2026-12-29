import { saveMissingRatings, type CachedListing } from '../db/catalog';
import { getCacheMany, setCacheMany } from '../db/kv-cache';
import type { ServerDeps } from '../deps';
import { fetchIgdbRating, fetchItadRating, hasRatingSource } from './enrichment';
import { mapWithConcurrency } from './utils';

type RatedProvider = 'steam' | 'epic';

/** How many games one request looks up; the rest are left as pending. */
const RATING_LOOKUPS = 16;
/** IGDB takes four requests per second. */
const LOOKUP_CONCURRENCY = 4;
/** How long a game without a rating anywhere is not asked for again. */
const UNRATED_TTL_SECONDS = 14 * 24 * 3600;
/** The wait after a source failed: without one, the same games would fill every request. */
const FAILED_TTL_SECONDS = 3600;

const unratedKey = (provider: RatedProvider, storeGameId: string) =>
	`rating:none:${provider}:${storeGameId}`;

/**
 * The ratings of these catalog listings, looking up outside the ones the catalog lacks and
 * saving what it finds. `pending` counts those left for another request.
 */
export async function completeRatings(
	deps: ServerDeps,
	provider: RatedProvider,
	listings: CachedListing[]
): Promise<{ ratings: Record<string, number>; pending: number }> {
	const ratings: Record<string, number> = {};
	const missing: CachedListing[] = [];
	for (const listing of listings) {
		if (listing.rating !== null) ratings[listing.storeGameId] = listing.rating;
		else missing.push(listing);
	}
	if (missing.length === 0 || !hasRatingSource()) return { ratings, pending: 0 };

	const unrated = await getCacheMany<true>(
		deps,
		missing.map((listing) => unratedKey(provider, listing.storeGameId))
	);
	const open = missing.filter((entry) => !unrated.has(unratedKey(provider, entry.storeGameId)));
	const batch = open.slice(0, RATING_LOOKUPS);

	const found: Array<{ gameId: string; rating: number }> = [];
	const without: Array<[string, true]> = [];
	const failed: Array<[string, true]> = [];
	await mapWithConcurrency(batch, LOOKUP_CONCURRENCY, async (listing) => {
		const steamAppId = provider === 'steam' ? Number(listing.storeGameId) : null;
		const itad = await fetchItadRating(deps, { title: listing.title, steamAppId });
		const igdb =
			itad.rating === null
				? await fetchIgdbRating(deps, listing.title)
				: { answered: true, rating: null };
		const rating = itad.rating ?? igdb.rating;
		if (rating !== null) {
			ratings[listing.storeGameId] = rating;
			found.push({ gameId: listing.gameId, rating });
		} else {
			const answered = itad.answered && igdb.answered;
			(answered ? without : failed).push([unratedKey(provider, listing.storeGameId), true]);
		}
	});
	await Promise.all([
		saveMissingRatings(deps, found),
		setCacheMany(deps, without, UNRATED_TTL_SECONDS),
		setCacheMany(deps, failed, FAILED_TTL_SECONDS)
	]);
	return { ratings, pending: open.length - batch.length };
}
