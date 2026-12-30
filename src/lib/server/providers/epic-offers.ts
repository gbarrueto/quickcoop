import { z } from 'zod';
import type { CachedListing } from '../db/catalog';
import { saveEpicOffers } from '../db/catalog';
import { chunk } from '../db/chunk';
import { getCacheMany, getOrFetchCached, setCacheMany } from '../db/kv-cache';
import type { ServerDeps } from '../deps';
import { EPIC_TOKEN_URL, EPIC_USER_AGENT, getEpicBasicAuth } from './epic-account';
import { readEpicNamespace } from './epic';
import { fetchJson, mapWithConcurrency } from './utils';

const CATALOG_BASE = 'https://catalog-public-service-prod06.ol.epicgames.com/catalog/api/shared';
const TIMEOUT_MS = 8000;
const OFFERS_PER_REQUEST = 40;
const NAMESPACE_CONCURRENCY = 8;
/** How long a game that Epic does not sell is not asked for again. */
const UNSOLD_TTL_SECONDS = 7 * 24 * 3600;

const optStr = z.string().optional().catch(undefined);

const offerSchema = z.object({
	id: z.string(),
	offerType: optStr,
	effectiveDate: optStr,
	currencyCode: optStr,
	currentPrice: z.number().optional().catch(undefined),
	customAttributes: z
		.record(z.string(), z.object({ value: optStr }))
		.optional()
		.catch(undefined)
});
const namespaceSchema = z.object({ elements: z.array(offerSchema) });
const bulkSchema = z.record(z.string(), offerSchema);

/** A token of QuickCoop's own Epic client, tied to no player. It only lives in memory. */
async function clientToken(deps: ServerDeps): Promise<string | null> {
	let ttlSeconds = 3600;
	const { value } = await getOrFetchCached<string | null>(
		deps,
		'epic:client-token',
		async () => {
			const token = await fetchJson<{ access_token?: string; expires_in?: number }>(
				deps,
				EPIC_TOKEN_URL,
				{
					method: 'POST',
					headers: {
						Authorization: getEpicBasicAuth(),
						'Content-Type': 'application/x-www-form-urlencoded',
						'User-Agent': EPIC_USER_AGENT
					},
					body: 'grant_type=client_credentials&token_type=eg1',
					timeoutMs: TIMEOUT_MS
				}
			);
			ttlSeconds = Math.max(60, (token?.expires_in ?? 3600) - 300);
			return token?.access_token ?? null;
		},
		{ ttlSeconds: () => ttlSeconds, isValid: Boolean, memoryOnly: true }
	);
	return value;
}

async function ask<T>(deps: ServerDeps, token: string, schema: z.ZodType<T>, path: string) {
	const raw = await fetchJson<unknown>(deps, `${CATALOG_BASE}/${path}`, {
		headers: { Authorization: `bearer ${token}`, 'User-Agent': EPIC_USER_AGENT },
		timeoutMs: TIMEOUT_MS
	});
	const parsed = schema.safeParse(raw);
	return parsed.success ? parsed.data : null;
}

/** The name of the page in the store, such as "control" from "control/home". */
function pageSlug(offer: z.infer<typeof offerSchema>): string | null {
	const slug = offer.customAttributes?.['com.epicgames.app.productSlug']?.value?.split('/')[0];
	return slug && /^[a-z0-9][a-z0-9-]*$/i.test(slug) ? slug : null;
}

const offerIdOf = (listing: CachedListing) =>
	typeof listing.providerMeta.offerId === 'string' ? listing.providerMeta.offerId : null;

const unsoldKey = (storeGameId: string) => `epic:unsold:${storeGameId}`;

/** The offer that sells each of these games, looking for it in the store when the catalog lacks it. */
async function resolveOffers(
	deps: ServerDeps,
	token: string,
	listings: CachedListing[]
): Promise<Map<string, string>> {
	const offers = new Map<string, string>();
	for (const listing of listings) {
		const id = offerIdOf(listing);
		if (id) offers.set(listing.storeGameId, id);
	}
	const unknown = listings.filter((listing) => !offers.has(listing.storeGameId));
	const unsold = await getCacheMany<true>(
		deps,
		unknown.map((listing) => unsoldKey(listing.storeGameId))
	);

	const found: Array<{ listingId: string; offerId: string; slug: string | null }> = [];
	const without: Array<[string, true]> = [];
	await mapWithConcurrency(
		unknown.filter((listing) => !unsold.has(unsoldKey(listing.storeGameId))),
		NAMESPACE_CONCURRENCY,
		async (listing) => {
			const namespace = readEpicNamespace(listing.providerMeta);
			if (!namespace) return;
			const answer = await ask(
				deps,
				token,
				namespaceSchema,
				`namespace/${encodeURIComponent(namespace)}/offers?status=ACTIVE&country=US&locale=en&start=0&count=100`
			);
			if (!answer) return;
			const now = new Date().toISOString();
			// Epic dates what it does not sell yet, such as test builds, decades ahead.
			const base = answer.elements.find(
				(offer) => offer.offerType === 'BASE_GAME' && (offer.effectiveDate ?? '') <= now
			);
			if (!base) {
				without.push([unsoldKey(listing.storeGameId), true]);
				return;
			}
			offers.set(listing.storeGameId, base.id);
			found.push({ listingId: listing.listingId, offerId: base.id, slug: pageSlug(base) });
		}
	);
	await Promise.all([saveEpicOffers(deps, found), setCacheMany(deps, without, UNSOLD_TTL_SECONDS)]);
	return offers;
}

export type EpicListPrice = { currency: string; amount: number };

/**
 * What the Epic store charges in a country for each game, in hundredths and before any sale. A
 * game Epic does not sell is missing; the result is null when Epic did not answer.
 */
export async function fetchEpicListPrices(
	deps: ServerDeps,
	listings: CachedListing[],
	country: string
): Promise<Map<string, EpicListPrice> | null> {
	if (listings.length === 0) return new Map();
	const token = await clientToken(deps);
	if (!token) return null;
	const offers = await resolveOffers(deps, token, listings);

	const priceByOffer = new Map<string, EpicListPrice>();
	for (const ids of chunk([...new Set(offers.values())], OFFERS_PER_REQUEST)) {
		const query = new URLSearchParams([
			...ids.map((id) => ['id', id]),
			['country', country],
			['locale', 'en']
		]);
		const answer = await ask(deps, token, bulkSchema, `bulk/offers?${query}`);
		if (!answer) return null;
		for (const offer of Object.values(answer)) {
			if (offer.currencyCode && offer.currentPrice !== undefined) {
				priceByOffer.set(offer.id, { currency: offer.currencyCode, amount: offer.currentPrice });
			}
		}
	}
	return new Map(
		[...offers].flatMap(([storeGameId, offerId]) => {
			const price = priceByOffer.get(offerId);
			return price ? [[storeGameId, price] as const] : [];
		})
	);
}
