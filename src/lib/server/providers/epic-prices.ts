import { STEAM_CURRENCY_COUNTRIES, type SteamCurrency } from '$lib/domain/currency';
import type { GamePrice } from '$lib/types';
import { getCachedListings } from '../db/catalog';
import { getCacheMany, setCacheMany } from '../db/kv-cache';
import type { ServerDeps } from '../deps';
import { fetchStorePrices } from './itad';

const PRICE_TTL_SECONDS = 6 * 60 * 60;

type PriceEntry = { price: GamePrice | null };

const priceKey = (currency: SteamCurrency, storeGameId: string) =>
	`epic:price:${currency}:${storeGameId}`;

/**
 * What the Epic store charges for these catalog games where `currency` is used, in the currency
 * Epic charges there. A game without a price maps to null; one missing could not be read now.
 */
export async function fetchEpicRegionalPrices(
	deps: ServerDeps,
	currency: SteamCurrency,
	storeGameIds: string[]
): Promise<Map<string, GamePrice | null>> {
	const ids = [...new Set(storeGameIds)];
	const cached = await getCacheMany<PriceEntry>(
		deps,
		ids.map((id) => priceKey(currency, id))
	);
	const prices = new Map<string, GamePrice | null>();
	for (const id of ids) {
		const entry = cached.get(priceKey(currency, id));
		if (entry) prices.set(id, entry.price);
	}

	const listings = await getCachedListings(
		deps,
		'epic',
		ids.filter((id) => !prices.has(id))
	);
	const read = await fetchStorePrices(
		deps,
		'epic',
		[...listings.values()].map((listing) => listing.title),
		STEAM_CURRENCY_COUNTRIES[currency]
	);
	if (!read) return prices;
	const fresh = [...listings.values()].map(
		(listing) => [listing.storeGameId, read.get(listing.title.trim()) ?? null] as const
	);
	for (const [id, price] of fresh) prices.set(id, price);
	await setCacheMany<PriceEntry>(
		deps,
		fresh.map(([id, price]) => [priceKey(currency, id), { price }]),
		PRICE_TTL_SECONDS
	);
	return prices;
}
