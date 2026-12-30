import { z } from 'zod';
import { baseGameTitle, isSameGameTitle } from '$lib/domain/game-titles';
import { formatGamePrice } from '$lib/domain/matching';
import type { GamePrice } from '$lib/types';
import { chunk } from '../db/chunk';
import type { ServerDeps } from '../deps';
import { fetchJson } from './utils';

const BASE_URL = 'https://api.isthereanydeal.com';
const TIMEOUT_MS = 5000;
const SHOP_IDS: Record<'steam' | 'epic', number> = { steam: 61, epic: 16 };
/** The most games ITAD prices in one request. */
const PRICE_BATCH = 200;
/** How many other editions of a game are read for their reviews. */
const MAX_EDITIONS = 4;

const optStr = z.string().optional().catch(undefined);
const optNum = z.number().optional().catch(undefined);

const lookupSchema = z.object({
	found: z.boolean(),
	game: z.object({ id: optStr }).optional().catch(undefined)
});
const searchSchema = z.array(z.object({ id: z.string(), title: z.string() }));
const idsByTitleSchema = z.record(z.string(), z.string().nullable());
const infoSchema = z.object({
	reviews: z
		.array(
			z.object({
				score: z.number().nullish().catch(null),
				source: optStr,
				count: z.number().nullish().catch(null)
			})
		)
		.optional()
		.catch(undefined)
});
const amountSchema = z.object({ amount: z.number(), currency: z.string() });
const pricesSchema = z.array(
	z.object({
		id: z.string(),
		deals: z.array(
			z.object({
				shop: z.object({ id: optNum }).optional().catch(undefined),
				price: amountSchema,
				regular: amountSchema.optional().catch(undefined),
				cut: optNum
			})
		)
	})
);

function apiKey(): string | undefined {
	return process.env.ITAD_API_KEY?.trim() || undefined;
}

export function hasItadConfig(): boolean {
	return Boolean(apiKey());
}

/** ITAD's answer, or null when it failed or sent something else. */
async function ask<T>(
	deps: ServerDeps,
	schema: z.ZodType<T>,
	path: string,
	params: Record<string, string>,
	body?: unknown
): Promise<T | null> {
	const url = new URL(BASE_URL + path);
	url.searchParams.set('key', apiKey() ?? '');
	for (const [name, value] of Object.entries(params)) url.searchParams.set(name, value);
	const raw = await fetchJson<unknown>(deps, url, {
		timeoutMs: TIMEOUT_MS,
		...(body !== undefined && {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify(body)
		})
	});
	const parsed = schema.safeParse(raw);
	return parsed.success ? parsed.data : null;
}

export type PlayerReviews = { score: number; count: number };

/** Steam's player reviews of a game: null when it has none, undefined when ITAD did not answer. */
async function readReviews(
	deps: ServerDeps,
	id: string
): Promise<PlayerReviews | null | undefined> {
	const info = await ask(deps, infoSchema, '/games/info/v2', { id });
	if (!info) return undefined;
	const steam = info.reviews?.find((review) => review.source === 'Steam');
	return steam?.score && steam.count ? { score: steam.score, count: steam.count } : null;
}

/**
 * The player reviews on Steam of a game, also when another store sells it. A game that Steam only
 * sells in another edition, such as Control, takes the reviews of the edition with the most.
 * Undefined when ITAD did not answer.
 */
export async function fetchPlayerReviews(
	deps: ServerDeps,
	game: { title: string; steamAppId?: number | null },
	minCount: number
): Promise<PlayerReviews | null | undefined> {
	if (!apiKey() || !game.title.trim()) return null;
	const found = await ask(
		deps,
		lookupSchema,
		'/games/lookup/v1',
		game.steamAppId ? { appid: String(game.steamAppId) } : { title: game.title.trim() }
	);
	const id = found?.found ? found.game?.id : undefined;
	const own = id ? await readReviews(deps, id) : null;
	if (own && own.count >= minCount) return own;

	const editions = await ask(deps, searchSchema, '/games/search/v1', {
		title: baseGameTitle(game.title),
		results: '20'
	});
	if (!found || own === undefined || !editions) return undefined;
	const others = await Promise.all(
		editions
			.filter((entry) => entry.id !== id && isSameGameTitle(entry.title, game.title))
			.slice(0, MAX_EDITIONS)
			.map((entry) => readReviews(deps, entry.id))
	);
	const best = others.reduce<PlayerReviews | null>(
		(most, entry) => (entry && entry.count > (most?.count ?? 0) ? entry : most),
		null
	);
	if (best && best.count >= minCount) return best;
	return others.includes(undefined) ? undefined : null;
}

function toGamePrice(deal: z.infer<typeof pricesSchema>[number]['deals'][number]): GamePrice {
	// In hundredths for every currency, like Steam's prices.
	const final = Math.round(deal.price.amount * 100);
	const initial = deal.regular ? Math.round(deal.regular.amount * 100) : final;
	const cut = deal.cut ?? (initial > 0 ? ((initial - final) / initial) * 100 : 0);
	const price: GamePrice = {
		currency: deal.price.currency,
		initial,
		final,
		discountPercent: Math.max(0, Math.round(cut)),
		formatted: ''
	};
	return { ...price, formatted: formatGamePrice(price) ?? '' };
}

/**
 * What a store charges for these titles in a country. A title without a price there maps to null;
 * the whole result is null when ITAD did not answer.
 */
export async function fetchStorePrices(
	deps: ServerDeps,
	store: 'steam' | 'epic',
	titles: string[],
	country = 'US'
): Promise<Map<string, GamePrice | null> | null> {
	if (!apiKey()) return null;
	const wanted = [...new Set(titles.map((title) => title.trim()).filter(Boolean))];
	const prices = new Map<string, GamePrice | null>(wanted.map((title) => [title, null]));
	if (wanted.length === 0) return prices;

	const names = [...new Set(wanted.flatMap((title) => [title, baseGameTitle(title)]))];
	const ids = await ask(deps, idsByTitleSchema, '/lookup/id/title/v1', {}, names);
	if (!ids) return null;

	const shop = SHOP_IDS[store];
	const priceById = new Map<string, GamePrice>();
	const found = [...new Set(Object.values(ids).filter((id): id is string => id !== null))];
	for (const batch of chunk(found, PRICE_BATCH)) {
		const rows = await ask(
			deps,
			pricesSchema,
			'/games/prices/v3',
			{ country, shops: String(shop) },
			batch
		);
		if (!rows) return null;
		for (const row of rows) {
			const deal = row.deals.find((entry) => entry.shop?.id === shop);
			if (deal) priceById.set(row.id, toGamePrice(deal));
		}
	}
	for (const title of wanted) {
		const own = priceById.get(ids[title] ?? '') ?? priceById.get(ids[baseGameTitle(title)] ?? '');
		if (own) prices.set(title, own);
	}
	return prices;
}
