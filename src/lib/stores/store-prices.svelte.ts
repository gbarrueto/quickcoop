import { SvelteMap } from 'svelte/reactivity';
import { apiClient } from '$lib/api-client';
import type { SteamCurrency } from '$lib/domain/currency';
import { formatGamePrice } from '$lib/domain/matching';
import type { GamePrice } from '$lib/types';
import { sessionStore } from './session.svelte';

/** Most apps one request asks the server for, as `/api/steam/prices` accepts. */
const PRICES_PER_REQUEST = 100;

type RegionalPrice =
	| { state: 'loading' }
	| { state: 'read'; price: GamePrice | null }
	| { state: 'unavailable' };

function isFree(price: GamePrice | null | undefined): boolean {
	return price != null && price.initial === 0 && price.final === 0;
}

class StorePricesStore {
	/** Keyed by `currency:appId`; 'failed' when the server could not read it. */
	#prices = new SvelteMap<string, GamePrice | null | 'failed'>();
	/** Apps asked for and not yet sent, by currency. Not reactive: it is filled while rendering. */
	#queued = new Map<SteamCurrency, Set<number>>();
	#sent = new Set<string>();
	#flushScheduled = false;

	#lookup(steamAppId: number): RegionalPrice {
		const currency = sessionStore.preferredCurrency;
		if (!currency) return { state: 'unavailable' };
		const key = `${currency}:${steamAppId}`;
		const known = this.#prices.get(key);
		if (known === 'failed') return { state: 'unavailable' };
		if (known !== undefined) return { state: 'read', price: known };
		this.#enqueue(currency, steamAppId, key);
		return { state: 'loading' };
	}

	/**
	 * Formatted price to show for a game: for a Steam game with a preferred currency, the price in
	 * it (null while loading or when Steam has none there); otherwise the catalog price.
	 */
	formattedPrice(
		steamAppId: number | null | undefined,
		catalog: GamePrice | string | null | undefined
	): string | null {
		const fallback =
			typeof catalog === 'string'
				? catalog && catalog !== '—'
					? catalog
					: null
				: formatGamePrice(catalog);
		const alreadyFreeOrOwned =
			typeof catalog === 'string' ? catalog === 'Free' || catalog === 'Owned' : isFree(catalog);
		if (!steamAppId || alreadyFreeOrOwned) return fallback;
		const regional = this.#lookup(steamAppId);
		if (regional.state === 'read') return formatGamePrice(regional.price);
		return regional.state === 'loading' ? null : fallback;
	}

	#enqueue(currency: SteamCurrency, appId: number, key: string): void {
		if (this.#sent.has(key)) return;
		this.#sent.add(key);
		let ids = this.#queued.get(currency);
		if (!ids) this.#queued.set(currency, (ids = new Set()));
		ids.add(appId);
		if (this.#flushScheduled) return;
		this.#flushScheduled = true;
		// Every card rendered in the same pass joins one request.
		queueMicrotask(() => void this.#flush());
	}

	async #flush(): Promise<void> {
		this.#flushScheduled = false;
		const queued = [...this.#queued];
		this.#queued.clear();
		for (const [currency, set] of queued) {
			const ids = [...set];
			for (let start = 0; start < ids.length; start += PRICES_PER_REQUEST) {
				await this.#read(currency, ids.slice(start, start + PRICES_PER_REQUEST));
			}
		}
	}

	async #read(currency: SteamCurrency, ids: number[]): Promise<void> {
		let prices: Record<string, GamePrice | null> = {};
		try {
			prices = (await apiClient.steamPrices(currency, ids)).prices;
		} catch {
			// Each app below then counts as failed.
		}
		for (const id of ids) {
			const price = prices[String(id)];
			this.#prices.set(`${currency}:${id}`, price === undefined ? 'failed' : price);
		}
	}
}

export const storePricesStore = new StorePricesStore();
