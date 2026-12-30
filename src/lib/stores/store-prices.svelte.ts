import { SvelteMap } from 'svelte/reactivity';
import { api, unwrap } from '$lib/api-client';
import { STEAM_PRICE_BATCH, type SteamCurrency } from '$lib/domain/currency';
import { formatGamePrice, isFreePrice } from '$lib/domain/matching';
import { getLocale } from '$lib/paraglide/runtime.js';
import type { GameCard, GamePrice } from '$lib/types';
import { sessionStore } from './session.svelte';

type RegionalPrice =
	| { state: 'loading' }
	| { state: 'read'; price: GamePrice | null }
	| { state: 'unavailable' };

type PricedStore = 'steam' | 'epic';
type PricedGame = { store: PricedStore; id: string };

/** How to ask a store for a game's price; null for a game of no store with regional prices. */
export function pricedGame(
	game: Pick<GameCard, 'platform' | 'appId' | 'storeGameId'>
): PricedGame | null {
	if (game.platform === 'steam') return { store: 'steam', id: String(game.appId) };
	return game.platform === 'epic' ? { store: 'epic', id: game.storeGameId } : null;
}

/** A store's price for the player: without the store's own text, in the format of their language. */
function localText(price: GamePrice | null, currency: SteamCurrency): string | null {
	if (!price) return null;
	const text =
		price.formatted || price.final <= 0
			? formatGamePrice(price)
			: new Intl.NumberFormat(getLocale(), { style: 'currency', currency: price.currency }).format(
					price.final / 100
				);
	// Some countries pay Epic in dollars: a bare "$" would read as the player's own currency.
	return price.currency === 'USD' && currency !== 'USD'
		? (text?.replace(/^\$/, 'US$') ?? null)
		: text;
}

class StorePricesStore {
	/** Keyed by `currency:store:id`; 'failed' when the server could not read it. */
	#prices = new SvelteMap<string, GamePrice | null | 'failed'>();
	/** Games asked for and not yet sent, by currency and store. Not reactive: it is filled while rendering. */
	#queued = new Map<string, { currency: SteamCurrency; store: PricedStore; ids: Set<string> }>();
	#sent = new Set<string>();
	#flushScheduled = false;

	#lookup(currency: SteamCurrency, { store, id }: PricedGame): RegionalPrice {
		const key = `${currency}:${store}:${id}`;
		const known = this.#prices.get(key);
		if (known === 'failed') return { state: 'unavailable' };
		if (known !== undefined) return { state: 'read', price: known };
		this.#enqueue(currency, store, id, key);
		return { state: 'loading' };
	}

	/**
	 * Formatted price to show for a game: with a preferred currency, what its store charges where
	 * that currency is used (null while loading or when it has no price there); otherwise the
	 * catalog price. Epic's own catalog often lacks one: then its price in dollars is looked up.
	 */
	formattedPrice(
		game: PricedGame | null,
		catalog: GamePrice | string | null | undefined
	): string | null {
		const fallback =
			typeof catalog === 'string'
				? catalog && catalog !== '—'
					? catalog
					: null
				: formatGamePrice(catalog);
		const alreadyFreeOrOwned =
			typeof catalog === 'string'
				? catalog === 'Free' || catalog === 'Owned'
				: isFreePrice(catalog);
		if (!game || alreadyFreeOrOwned) return fallback;
		const currency =
			sessionStore.preferredCurrency ?? (game.store === 'epic' && fallback === null ? 'USD' : null);
		if (!currency) return fallback;
		const regional = this.#lookup(currency, game);
		if (regional.state === 'read') {
			return localText(regional.price, currency) ?? (game.store === 'epic' ? fallback : null);
		}
		return regional.state === 'loading' ? null : fallback;
	}

	#enqueue(currency: SteamCurrency, store: PricedStore, id: string, key: string): void {
		if (this.#sent.has(key)) return;
		this.#sent.add(key);
		const group = `${currency}:${store}`;
		let queued = this.#queued.get(group);
		if (!queued) this.#queued.set(group, (queued = { currency, store, ids: new Set() }));
		queued.ids.add(id);
		if (this.#flushScheduled) return;
		this.#flushScheduled = true;
		// Every card rendered in the same pass joins one request.
		queueMicrotask(() => void this.#flush());
	}

	async #flush(): Promise<void> {
		this.#flushScheduled = false;
		const queued = [...this.#queued.values()];
		this.#queued.clear();
		for (const { currency, store, ids } of queued) {
			const list = [...ids];
			for (let start = 0; start < list.length; start += STEAM_PRICE_BATCH) {
				await this.#read(currency, store, list.slice(start, start + STEAM_PRICE_BATCH));
			}
		}
	}

	async #read(currency: SteamCurrency, store: PricedStore, ids: string[]): Promise<void> {
		let prices: Record<string, GamePrice | null> = {};
		try {
			const answer =
				store === 'steam'
					? unwrap(api.steam.prices.$get({ query: { currency, appids: ids.join(',') } }))
					: unwrap(api.catalog['epic-prices'].$post({ json: { currency, storeGameIds: ids } }));
			prices = (await answer).prices;
		} catch {
			// Each game below then counts as failed.
		}
		for (const id of ids) {
			const price = prices[id];
			this.#prices.set(`${currency}:${store}:${id}`, price === undefined ? 'failed' : price);
		}
	}
}

export const storePricesStore = new StorePricesStore();
