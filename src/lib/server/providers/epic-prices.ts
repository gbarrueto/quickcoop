import { STEAM_CURRENCY_COUNTRIES, type SteamCurrency } from '$lib/domain/currency';
import type { GamePrice } from '$lib/types';
import { getCachedListings } from '../db/catalog';
import { getCacheMany, setCacheMany } from '../db/kv-cache';
import type { ServerDeps } from '../deps';
import { fetchEpicListPrices, type EpicListPrice } from './epic-offers';
import { fetchStorePrices } from './itad';

const PRICE_TTL_SECONDS = 6 * 60 * 60;

type PriceEntry = { price: GamePrice | null };

const priceKey = (currency: SteamCurrency, storeGameId: string) =>
	`epic:price:v2:${currency}:${storeGameId}`;

/**
 * ITAD knows the sales but few countries; Epic knows every country but not the sales. Without a
 * local price in ITAD, its discount applies to Epic's: a sale takes the same share everywhere.
 */
function localPrice(
	currency: SteamCurrency,
	sale: GamePrice | null,
	list: EpicListPrice | undefined
): GamePrice | null {
	if (!list || sale?.currency === currency) return sale;
	const discountPercent = sale?.discountPercent ?? 0;
	return {
		currency: list.currency,
		initial: list.amount,
		final: Math.round(list.amount * (1 - discountPercent / 100)),
		discountPercent,
		formatted: ''
	};
}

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

	const listings = [
		...(
			await getCachedListings(
				deps,
				'epic',
				ids.filter((id) => !prices.has(id))
			)
		).values()
	];
	const country = STEAM_CURRENCY_COUNTRIES[currency];
	const [sales, listPrices] = await Promise.all([
		fetchStorePrices(
			deps,
			'epic',
			listings.map((listing) => listing.title),
			country
		),
		fetchEpicListPrices(deps, listings, country)
	]);
	if (!sales && !listPrices) return prices;
	const fresh = listings.map((listing) => {
		const sale = sales?.get(listing.title.trim()) ?? null;
		return [
			listing.storeGameId,
			localPrice(currency, sale, listPrices?.get(listing.storeGameId))
		] as const;
	});
	for (const [id, price] of fresh) prices.set(id, price);
	await setCacheMany<PriceEntry>(
		deps,
		fresh.map(([id, price]) => [priceKey(currency, id), { price }]),
		PRICE_TTL_SECONDS
	);
	return prices;
}
