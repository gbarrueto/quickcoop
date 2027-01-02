import { toGameTags, type GameTag } from '$lib/domain/game-tags';
import { decodeHTML } from 'entities';
import { z } from 'zod';
import type { ServerDeps } from '../deps';
import { getSavedSteamFriendIds } from '../db/steam-access';
import { hasRequirementDetails } from '$lib/domain/specs';
import { normalizeGameName } from '$lib/domain/matching';
import type { GameCard, GamePrice, ParsedRequirements, TrendingGame } from '$lib/types';
import {
	getCachedListings,
	upsertListings,
	type CachedListing,
	type UpsertListingInput
} from '../db/catalog';
import { chunk } from '../db/chunk';
import { getCacheMany, getOrFetchCached, setCacheMany } from '../db/kv-cache';
import {
	STEAM_CURRENCY_COUNTRIES,
	STEAM_PRICE_BATCH,
	type SteamCurrency
} from '$lib/domain/currency';
export { STEAM_PRICE_BATCH };
import { enrichListingsBatch } from './enrichment';
import {
	buildParsedRequirements,
	fetchJson,
	isSteamId64,
	listingToGameCard,
	mapWithConcurrency,
	normalizeTagsAndCoop,
	type GameCardListingSource
} from './utils';

const STEAM_OPENID_ENDPOINT = 'https://steamcommunity.com/openid/login';
const STEAM_API_BASE = 'https://api.steampowered.com';
const STEAM_STORE_BASE = 'https://store.steampowered.com/api';
const TRENDING_CACHE_KEY = 'steam:trending_multiplayer';
const TRENDING_TTL_SECONDS = 24 * 60 * 60;
const FETCH_TIMEOUT_MS = 10_000;
/** Steam content descriptors for sexual content: adult only (3), frequent nudity or sexual (4). */
const STEAM_ADULT_DESCRIPTORS = new Set([3, 4]);
/** Steam store category id for games that Steam Families can lend. */
const STEAM_FAMILY_SHARING_CATEGORY = 62;
const STEAM_REGIONAL_PRICE_TTL_SECONDS = 6 * 60 * 60;

type SteamOwnedGame = {
	appid: number;
	name?: string;
	playtime_forever?: number;
	/** Lent by the account's Steam family; Steam lists it once the account has played it. */
	family_shared?: boolean;
};

export type SteamProfile = {
	steamId: string;
	name: string;
	avatar: string | null;
	isPrivate: boolean;
};

export type SteamFriend = SteamProfile;

export type SteamWishlistItem = {
	appId: number;
	priority: number;
	dateAdded: number;
};

const WISHLIST_TTL_SECONDS = 5 * 60;
/** Maximum wishlist items kept per Steam account. */
export const STEAM_WISHLIST_MAX_ITEMS = 200;

type SteamPlayerSummary = {
	steamid: string;
	personaname?: string;
	avatar?: string;
	avatarmedium?: string;
	avatarfull?: string;
	communityvisibilitystate?: number;
};

export function steamHeaderImageUrl(appId: number): string {
	return `https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/${appId}/header.jpg`;
}

function getSteamApiKey(): string {
	const key = process.env.STEAM_API_KEY?.trim();
	if (!key) {
		throw new Error('STEAM_API_KEY is not configured');
	}
	return key;
}

type SteamApiOptions = {
	auth?: 'server' | { kind: 'token'; token: string };
	onUnauthorized?: 'null';
	optional?: boolean;
	timeoutMs?: number;
};

export async function callSteamApi<T>(
	deps: ServerDeps,
	path: string,
	params: Record<string, string> = {},
	options: SteamApiOptions = {}
): Promise<T | null> {
	const authParams: Record<string, string> =
		options.auth === 'server'
			? { key: getSteamApiKey() }
			: options.auth
				? { access_token: options.auth.token }
				: {};
	const query = new URLSearchParams({ ...authParams, ...params });
	return fetchJson<T>(deps, `${STEAM_API_BASE}/${path}/?${query}`, {
		timeoutMs: options.timeoutMs ?? FETCH_TIMEOUT_MS,
		onUnauthorized: options.onUnauthorized,
		errorLabel: options.optional ? undefined : `Steam ${path.split('/')[1] ?? path}`
	});
}

function toPlainText(html: string | null | undefined): string | null {
	if (!html) return null;
	const cleaned = decodeHTML(
		html
			.replace(/<br\s*\/?>/gi, '\n')
			.replace(/<\/(li|p|div)>/gi, '\n')
			.replace(/<[^>]+>/g, ' ')
	)
		.replace(/[ \t\u00a0]+/g, ' ')
		.replace(/\n{2,}/g, '\n')
		.trim();
	return cleaned || null;
}

/** Steam's sign-in page, sending the player back to `returnPath` on this origin. */
export function buildSteamOpenIdUrl(origin: string, returnPath = '/api/steam/callback'): string {
	const cleanOrigin = origin.replace(/\/+$/, '');
	const params = new URLSearchParams({
		'openid.ns': 'http://specs.openid.net/auth/2.0',
		'openid.mode': 'checkid_setup',
		'openid.return_to': `${cleanOrigin}${returnPath}`,
		'openid.realm': cleanOrigin,
		'openid.identity': 'http://specs.openid.net/auth/2.0/identifier_select',
		'openid.claimed_id': 'http://specs.openid.net/auth/2.0/identifier_select'
	});
	return `${STEAM_OPENID_ENDPOINT}?${params.toString()}`;
}

/** Fields Steam must sign, so none of them can be swapped in a real answer. */
const STEAM_SIGNED_FIELDS = [
	'op_endpoint',
	'claimed_id',
	'identity',
	'return_to',
	'response_nonce'
];
const STEAM_NONCE_MAX_AGE_MS = 5 * 60_000;
const STEAM_NONCE_MAX_SKEW_MS = 60_000;

function isFreshSteamNonce(nonce: string | null, now: number): boolean {
	const issued = nonce?.match(/^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z)/)?.[1];
	if (!issued) return false;
	const age = now - Date.parse(issued);
	return age <= STEAM_NONCE_MAX_AGE_MS && age >= -STEAM_NONCE_MAX_SKEW_MS;
}

/**
 * Checks Steam's sign-in answer and returns the SteamID64 it proves, or null.
 */
export async function verifySteamOpenIdCallback(
	deps: ServerDeps,
	params: URLSearchParams,
	expectedReturnTo: string
): Promise<string | null> {
	if (params.get('openid.mode') !== 'id_res') return null;
	if (params.get('openid.return_to') !== expectedReturnTo) return null;
	if (params.get('openid.op_endpoint') !== STEAM_OPENID_ENDPOINT) return null;

	const signed = new Set((params.get('openid.signed') ?? '').split(','));
	if (!STEAM_SIGNED_FIELDS.every((field) => signed.has(field))) return null;

	const claimedId = params.get('openid.claimed_id') ?? '';
	if (params.get('openid.identity') !== claimedId) return null;
	const idMatch = claimedId.match(/^https?:\/\/steamcommunity\.com\/openid\/id\/(\d{17})$/);
	if (!idMatch) return null;
	if (!isFreshSteamNonce(params.get('openid.response_nonce'), Date.now())) return null;

	const verifyParams = new URLSearchParams();
	for (const [key, value] of params.entries()) {
		if (key.startsWith('openid.')) {
			verifyParams.set(key, value);
		}
	}
	verifyParams.set('openid.mode', 'check_authentication');

	const res = await deps.fetch(STEAM_OPENID_ENDPOINT, {
		method: 'POST',
		headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
		body: verifyParams.toString(),
		signal: AbortSignal.timeout(FETCH_TIMEOUT_MS)
	});
	if (!res.ok) return null;

	const body = await res.text();
	return /is_valid\s*:\s*true/i.test(body) ? idMatch[1] : null;
}

/** Public name, avatar and visibility of Steam accounts; unknown ids are left out. */
export async function fetchSteamProfiles(
	deps: ServerDeps,
	steamIds: string[]
): Promise<SteamProfile[]> {
	if (steamIds.length === 0) return [];
	const chunkResults = await mapWithConcurrency(chunk(steamIds, 100), 3, async (batch) => {
		const data = await callSteamApi<{ response?: { players?: SteamPlayerSummary[] } }>(
			deps,
			'ISteamUser/GetPlayerSummaries/v2',
			{ steamids: batch.join(',') },
			{ auth: 'server', optional: true }
		);
		return Array.isArray(data?.response?.players) ? data.response.players : [];
	});

	return chunkResults.flat().map((p) => ({
		steamId: p.steamid,
		name: p.personaname?.trim() || p.steamid,
		avatar: p.avatarfull || p.avatarmedium || p.avatar || null,
		isPrivate: p.communityvisibilitystate !== 3
	}));
}

/**
 * Finds the Steam account a person typed: a SteamID64, a profile URL
 * (`steamcommunity.com/profiles/<id>` or `/id/<name>`) or a custom URL name.
 */
export async function resolveSteamAccount(deps: ServerDeps, input: string): Promise<string | null> {
	const text = input.trim();
	if (!text) return null;

	const profileId = text.match(/steamcommunity\.com\/profiles\/(\d{17})/i)?.[1];
	if (profileId) return profileId;
	if (isSteamId64(text)) return text;

	const vanity =
		text.match(/steamcommunity\.com\/id\/([^/?#\s]+)/i)?.[1] ??
		(/^[\w-]{2,32}$/.test(text) ? text : null);
	if (!vanity) return null;

	const data = await callSteamApi<{ response?: { success?: number; steamid?: string } }>(
		deps,
		'ISteamUser/ResolveVanityURL/v1',
		{ vanityurl: vanity },
		{ auth: 'server' }
	);
	return data?.response?.success === 1 && data.response.steamid ? data.response.steamid : null;
}

/**
 * `include_all_free_games` brings free library games that were never played or lack a license,
 * which `include_played_free_games` alone misses.
 */
const STEAM_OWNED_GAMES_PARAMS = {
	include_appinfo: '1',
	include_played_free_games: '1',
	include_all_free_games: '1'
};

export async function requestSteamOwnedGames(
	deps: ServerDeps,
	steamId: string,
	options?: SteamApiOptions,
	withBorrowed = false
): Promise<{ game_count?: number; games?: SteamOwnedGame[] } | null> {
	const data = await callSteamApi<{
		response?: { game_count?: number; games?: SteamOwnedGame[] };
	}>(
		deps,
		'IPlayerService/GetOwnedGames/v1',
		{
			steamid: steamId,
			...STEAM_OWNED_GAMES_PARAMS,
			...(withBorrowed ? { include_family_licenses: '1' } : {})
		},
		{ auth: 'server', ...options }
	);
	return data ? (data.response ?? {}) : null;
}

/**
 * An account's games with QuickCoop's key. `borrowed` holds those its Steam family lent, without
 * their owner; it is empty unless `withBorrowed`.
 */
export async function fetchSteamOwnedGames(
	deps: ServerDeps,
	steamId: string,
	{ withBorrowed = false }: { withBorrowed?: boolean } = {}
): Promise<{ games: SteamOwnedGame[]; borrowed: SteamOwnedGame[]; isPrivate: boolean }> {
	const response = await requestSteamOwnedGames(deps, steamId, undefined, withBorrowed);
	const listed = Array.isArray(response?.games) ? response.games : [];

	if (listed.length > 0) {
		return {
			games: listed.filter((game) => !game.family_shared),
			borrowed: listed.filter((game) => game.family_shared),
			isPrivate: false
		};
	}

	const [profile] = await fetchSteamProfiles(deps, [steamId]);
	const gamesHidden = response?.games === undefined && response?.game_count === undefined;

	return { games: [], borrowed: [], isPrivate: Boolean(profile?.isPrivate) || gamesHidden };
}

const steamWishlistItemSchema = z.object({
	appid: z.number().int().positive(),
	priority: z.number().int().min(0).optional().catch(0),
	date_added: z.number().int().min(0).optional().catch(0)
});

const steamWishlistResponseSchema = z.object({
	response: z
		.object({
			items: z.array(z.unknown()).optional()
		})
		.optional()
});

function parseSteamWishlist(raw: unknown): SteamWishlistItem[] {
	const parsed = steamWishlistResponseSchema.safeParse(raw);
	if (!parsed.success || !Array.isArray(parsed.data.response?.items)) return [];

	const byAppId = new Map<number, SteamWishlistItem>();
	for (const entry of parsed.data.response.items) {
		const item = steamWishlistItemSchema.safeParse(entry);
		if (!item.success) continue;
		const next: SteamWishlistItem = {
			appId: item.data.appid,
			priority: item.data.priority ?? 0,
			dateAdded: item.data.date_added ?? 0
		};
		const prev = byAppId.get(next.appId);
		if (!prev) {
			byAppId.set(next.appId, next);
		} else {
			const nextRank = next.priority > 0 ? next.priority : Number.POSITIVE_INFINITY;
			const prevRank = prev.priority > 0 ? prev.priority : Number.POSITIVE_INFINITY;
			if (nextRank < prevRank) byAppId.set(next.appId, next);
		}
	}

	return [...byAppId.values()]
		.toSorted((a, b) => {
			const rankA = a.priority > 0 ? a.priority : Number.POSITIVE_INFINITY;
			const rankB = b.priority > 0 ? b.priority : Number.POSITIVE_INFINITY;
			const priorityCmp = rankA === rankB ? 0 : rankA < rankB ? -1 : 1;
			return priorityCmp || b.dateAdded - a.dateAdded || a.appId - b.appId;
		})
		.slice(0, STEAM_WISHLIST_MAX_ITEMS);
}

async function requestSteamWishlist(
	deps: ServerDeps,
	steamId: string
): Promise<SteamWishlistItem[] | null> {
	const raw = await callSteamApi<unknown>(
		deps,
		'IWishlistService/GetWishlist/v1',
		{ steamid: steamId },
		{ auth: 'server', onUnauthorized: 'null', optional: true }
	);
	return raw === null ? null : parseSteamWishlist(raw);
}

/**
 * The Steam wishlist items of `steamId`, capped at `STEAM_WISHLIST_MAX_ITEMS` with ranked and
 * newest items kept first. Empty when the wishlist is empty, private or unavailable.
 */
export async function fetchSteamWishlist(
	deps: ServerDeps,
	steamId: string
): Promise<SteamWishlistItem[]> {
	const { value } = await getOrFetchCached<SteamWishlistItem[]>(
		deps,
		`steam:wishlist:${steamId}`,
		async () => (await requestSteamWishlist(deps, steamId)) ?? [],
		{
			ttlSeconds: WISHLIST_TTL_SECONDS,
			memoryOnly: true,
			isValid: (items) => items.length > 0
		}
	);
	return value;
}

const FRIEND_IDS_TTL_SECONDS = 5 * 60;

export async function requestSteamFriendList(
	deps: ServerDeps,
	steamId: string,
	options?: SteamApiOptions
): Promise<string[] | null> {
	const data = await callSteamApi<{ friendslist?: { friends?: Array<{ steamid?: string }> } }>(
		deps,
		'ISteamUser/GetFriendList/v1',
		{ steamid: steamId, relationship: 'friend' },
		{ auth: 'server', onUnauthorized: 'null', ...options }
	);
	const friends = data?.friendslist?.friends;
	if (!friends) return null;
	return friends.map((f) => f.steamid ?? '').filter(isSteamId64);
}

async function readSteamFriendIds(deps: ServerDeps, steamId: string): Promise<string[] | null> {
	return (
		(await requestSteamFriendList(deps, steamId)) ?? (await getSavedSteamFriendIds(deps, steamId))
	);
}

function friendIdsCacheKey(steamId: string): string {
	return `steam:friend-ids:${steamId}`;
}

export function forgetSteamFriendIds(deps: ServerDeps, steamId: string): void {
	deps.memoryCache.delete(friendIdsCacheKey(steamId));
}

/**
 * The SteamID64s of an account's Steam friends; empty when the list is private and was not saved.
 */
export async function fetchSteamFriendIds(deps: ServerDeps, steamId: string): Promise<Set<string>> {
	const { value } = await getOrFetchCached<string[]>(
		deps,
		friendIdsCacheKey(steamId),
		async () => (await readSteamFriendIds(deps, steamId)) ?? [],
		{ ttlSeconds: FRIEND_IDS_TTL_SECONDS, memoryOnly: true }
	);
	return new Set(value);
}

export async function fetchSteamFriends(
	deps: ServerDeps,
	steamId: string
): Promise<{ friends: SteamFriend[]; isPrivate: boolean }> {
	const rawIds = await readSteamFriendIds(deps, steamId);
	if (rawIds === null) return { friends: [], isPrivate: true };
	if (rawIds.length === 0) {
		const [self] = await fetchSteamProfiles(deps, [steamId]);
		return { friends: [], isPrivate: Boolean(self?.isPrivate) };
	}

	return { friends: await describeSteamFriends(deps, rawIds), isPrivate: false };
}

/** The public profiles of the given Steam accounts, sorted by name. */
export async function describeSteamFriends(
	deps: ServerDeps,
	steamIds: string[]
): Promise<SteamFriend[]> {
	const profiles = await fetchSteamProfiles(deps, steamIds);
	return profiles.toSorted((a, b) => a.name.localeCompare(b.name));
}

function parseSteamRequirements(html: string): ParsedRequirements | null {
	const text = toPlainText(html) ?? '';
	if (!text) return null;
	const entries = text
		.split('\n')
		.map((l) => l.trim())
		.filter(Boolean)
		.flatMap((line) => {
			const i = line.indexOf(':');
			return i === -1 ? [] : ([[line.slice(0, i), line.slice(i + 1)]] as Array<[string, string]>);
		});
	return buildParsedRequirements(entries, text);
}

const optStr = z.string().optional().catch(undefined);
const optNum = z.number().optional().catch(undefined);

const steamPriceOverviewSchema = z.object({
	currency: z.string(),
	initial: z.number(),
	final: z.number(),
	discount_percent: z.number(),
	final_formatted: z.string()
});

const steamAppDetailsSchema = z.object({
	name: z.string().min(1),
	type: optStr,
	header_image: optStr,
	short_description: optStr,
	is_free: z.boolean().optional().catch(undefined),
	content_descriptors: z
		.object({ ids: z.array(z.number().int()).optional().catch(undefined) })
		.optional()
		.catch(undefined),
	genres: z
		.array(z.object({ description: optStr }))
		.optional()
		.catch(undefined),
	categories: z
		.array(z.object({ id: optNum, description: optStr }))
		.optional()
		.catch(undefined),
	price_overview: steamPriceOverviewSchema.optional().catch(undefined),
	pc_requirements: z.object({ minimum: optStr, recommended: optStr }).optional().catch(undefined),
	fullgame: z
		.object({ appid: z.union([z.string(), z.number()]).optional().catch(undefined) })
		.optional()
		.catch(undefined)
});

const steamPriceBatchSchema = z.record(
	z.string(),
	z
		.object({
			success: z.boolean().optional(),
			data: z
				.object({ price_overview: steamPriceOverviewSchema.optional().catch(undefined) })
				.optional()
				.catch(undefined)
		})
		.catch({})
);

function mapSteamPrice(overview: z.infer<typeof steamPriceOverviewSchema>): GamePrice {
	return {
		currency: overview.currency,
		initial: overview.initial,
		final: overview.final,
		discountPercent: overview.discount_percent,
		formatted: overview.final_formatted
	};
}

/** The store details of `appId`, or null when Steam has none. With `errorLabel`, a failed read throws instead. */
async function fetchSteamAppDetails(
	deps: ServerDeps,
	appId: number,
	errorLabel?: string
): Promise<UpsertListingInput | null> {
	const url = `${STEAM_STORE_BASE}/appdetails?appids=${appId}&l=english&cc=us`;
	const json = await fetchJson<Record<string, { success?: boolean; data?: unknown }>>(deps, url, {
		timeoutMs: FETCH_TIMEOUT_MS,
		errorLabel
	});
	const entry = json?.[String(appId)];
	const parsed = entry?.success ? steamAppDetailsSchema.safeParse(entry.data) : null;
	if (!parsed?.success) return null;

	const d = parsed.data;
	const { tags, coopModes } = normalizeTagsAndCoop(
		(d.genres ?? []).map((g) => g.description),
		(d.categories ?? []).map((c) => c.description)
	);
	const descriptorIds = d.content_descriptors?.ids ?? [];
	const isNsfw = descriptorIds.some((id) => STEAM_ADULT_DESCRIPTORS.has(id));
	const price: GamePrice | null = d.is_free
		? { currency: 'USD', initial: 0, final: 0, discountPercent: 0, formatted: 'Free' }
		: d.price_overview
			? mapSteamPrice(d.price_overview)
			: null;

	const pcReq = d.pc_requirements?.minimum || d.pc_requirements?.recommended || '';
	const imageUrl = d.header_image || steamHeaderImageUrl(appId);
	const familySharing = (d.categories ?? []).some((c) => c.id === STEAM_FAMILY_SHARING_CATEGORY);

	return {
		storeGameId: String(appId),
		title: decodeHTML(d.name).trim(),
		description: toPlainText(d.short_description),
		images: [{ type: 'header', url: imageUrl }],
		// Persist `{}` when Steam confirmed no PC requirements so future lookups avoid re-fetching.
		requirements: (pcReq ? parseSteamRequirements(pcReq) : null) ?? {},
		tags,
		coopModes,
		// The store only gives a critics' score; ratings here are the players'.
		rating: null,
		price,
		providerMeta: {
			appId,
			isNsfw,
			contentDescriptorIds: descriptorIds,
			familySharing
		},
		kind: d.type === 'dlc' ? 'dlc' : 'game',
		isNsfw,
		parentStoreGameId: d.fullgame?.appid ? String(d.fullgame.appid) : null
	};
}

type RegionalPriceEntry = { price: GamePrice | null };

function regionalPriceKey(currency: SteamCurrency, appId: number): string {
	return `steam:price:${currency}:${appId}`;
}

async function fetchRegionalPriceBatch(
	deps: ServerDeps,
	currency: SteamCurrency,
	appIds: number[]
): Promise<Map<number, GamePrice | null> | null> {
	const country = STEAM_CURRENCY_COUNTRIES[currency].toLowerCase();
	// `appdetails` takes several apps at once only with `filters=price_overview`.
	const url = `${STEAM_STORE_BASE}/appdetails?appids=${appIds.join(',')}&filters=price_overview&cc=${country}`;
	const raw = await fetchJson<unknown>(deps, url, { timeoutMs: FETCH_TIMEOUT_MS });
	const parsed = steamPriceBatchSchema.safeParse(raw);
	if (!parsed.success) return null;

	const prices = new Map<number, GamePrice | null>();
	for (const appId of appIds) {
		const entry = parsed.data[String(appId)];
		if (!entry) continue;
		const overview = entry.success ? entry.data?.price_overview : undefined;
		prices.set(appId, overview ? mapSteamPrice(overview) : null);
	}
	return prices;
}

/**
 * The price of each app in the Steam store that sells in `currency`. An app Steam sells at no
 * price there maps to null; an app missing from the result could not be read now.
 */
export async function fetchSteamRegionalPrices(
	deps: ServerDeps,
	currency: SteamCurrency,
	appIds: number[]
): Promise<Map<number, GamePrice | null>> {
	const ids = [...new Set(appIds)];
	const cached = await getCacheMany<RegionalPriceEntry>(
		deps,
		ids.map((id) => regionalPriceKey(currency, id))
	);
	const prices = new Map<number, GamePrice | null>();
	const missing: number[] = [];
	for (const id of ids) {
		const entry = cached.get(regionalPriceKey(currency, id));
		if (entry) prices.set(id, entry.price);
		else missing.push(id);
	}

	for (const idsBatch of chunk(missing, STEAM_PRICE_BATCH)) {
		const batch = await fetchRegionalPriceBatch(deps, currency, idsBatch);
		if (!batch) continue;
		for (const [id, price] of batch) prices.set(id, price);
		await setCacheMany<RegionalPriceEntry>(
			deps,
			[...batch].map(([id, price]) => [regionalPriceKey(currency, id), { price }]),
			STEAM_REGIONAL_PRICE_TTL_SECONDS
		);
	}
	return prices;
}

function flaggedByOldAdultRule(listing: CachedListing): boolean {
	return (
		listing.providerMeta?.isNsfw === true &&
		!Array.isArray(listing.providerMeta?.contentDescriptorIds)
	);
}

function toSteamGameCard(source: GameCardListingSource): GameCard {
	const appId = Number(source.storeGameId) || 0;
	const card = listingToGameCard(source, {
		platform: 'steam',
		appId,
		fallbackImageUrl: steamHeaderImageUrl(appId)
	});
	const familySharing = source.providerMeta?.familySharing;
	return typeof familySharing === 'boolean' ? { ...card, familySharing } : card;
}

export async function buildSteamGameDetails(
	deps: ServerDeps,
	appIds: number[],
	options?: { maxNew?: number; cachedMap?: Map<string, CachedListing> }
): Promise<GameCard[]> {
	const uniqueIds = [...new Set(appIds.filter((id) => Number.isInteger(id) && id > 0))];
	if (uniqueIds.length === 0) return [];

	const maxNew = options?.maxNew ?? 40;

	const cachedMap =
		options?.cachedMap ??
		(await getCachedListings(
			deps,
			'steam',
			uniqueIds.map((id) => String(id))
		));

	const missingIds = uniqueIds
		.filter((id) => {
			const cached = cachedMap.get(String(id));
			return !cached || flaggedByOldAdultRule(cached);
		})
		.slice(0, Math.max(0, maxNew));

	const fetchedInputs = await mapWithConcurrency(missingIds, 5, (id) =>
		fetchSteamAppDetails(deps, id)
	);
	const upsertInputs = fetchedInputs.filter((d): d is UpsertListingInput => d !== null);

	await enrichListingsBatch(deps, upsertInputs, { provider: 'steam' });

	const newlyUpsertedIds = await upsertListings(deps, 'steam', upsertInputs, cachedMap);
	const inputByStoreId = new Map(upsertInputs.map((i) => [i.storeGameId, i]));

	const games: GameCard[] = [];
	for (const appId of uniqueIds) {
		const storeId = String(appId);
		const source =
			(newlyUpsertedIds.has(storeId) ? inputByStoreId.get(storeId) : undefined) ??
			cachedMap.get(storeId);
		if (source) games.push(toSteamGameCard(source));
	}

	return games;
}

async function findExactSteamMatchId(deps: ServerDeps, searchName: string): Promise<number> {
	const targetNorm = normalizeGameName(searchName);
	if (!targetNorm) return 0;
	const matches = await searchSteamGames(deps, searchName.trim(), 5);
	const exact = matches.find((match) => normalizeGameName(match.name) === targetNorm);
	return exact?.appId ?? 0;
}

export async function getSteamGameRequirements(
	deps: ServerDeps,
	appId: number,
	searchName?: string
): Promise<ParsedRequirements | null> {
	let targetId = Number.isInteger(appId) && appId > 0 ? appId : 0;
	if (targetId === 0 && searchName?.trim()) {
		targetId = await findExactSteamMatchId(deps, searchName);
	}
	if (targetId <= 0) return null;

	const tryRequirements = async (id: number): Promise<ParsedRequirements | null | undefined> => {
		const storeId = String(id);
		const cache = await getCachedListings(deps, 'steam', [storeId]);
		const existing = cache.get(storeId);
		if (existing && existing.requirements !== null) {
			return hasRequirementDetails(existing.requirements) ? existing.requirements : null;
		}
		const details = await fetchSteamAppDetails(deps, id, 'Steam appdetails');
		if (!details) return undefined;
		await upsertListings(deps, 'steam', [details], cache);
		return hasRequirementDetails(details.requirements) ? details.requirements : null;
	};

	const first = await tryRequirements(targetId);
	if (first !== undefined) return first;

	if (!searchName?.trim()) return null;
	const fallbackId = await findExactSteamMatchId(deps, searchName);
	if (!fallbackId || fallbackId === targetId) return null;
	return (await tryRequirements(fallbackId)) ?? null;
}

export async function searchSteamGames(
	deps: ServerDeps,
	term: string,
	limit = 6
): Promise<Array<{ appId: number; name: string; imageUrl: string; tags: GameTag[] }>> {
	const cleaned = term.trim();
	if (!cleaned) return [];

	const url = `${STEAM_STORE_BASE}/storesearch/?term=${encodeURIComponent(cleaned)}&l=english&cc=US`;
	const data = await fetchJson<{
		items?: Array<{ id?: number; name?: string; tiny_image?: string }>;
	}>(deps, url, { timeoutMs: FETCH_TIMEOUT_MS, errorLabel: 'Steam storesearch' });
	const items = (data?.items ?? [])
		.filter((item): item is { id: number; name: string; tiny_image?: string } =>
			Boolean(item.id && item.name)
		)
		.slice(0, Math.max(1, limit));

	if (items.length === 0) return [];

	const cached = await getCachedListings(
		deps,
		'steam',
		items.map((i) => String(i.id))
	);

	return items.map((item) => ({
		appId: item.id,
		name: decodeHTML(item.name).trim(),
		imageUrl: item.tiny_image || steamHeaderImageUrl(item.id),
		tags: toGameTags(cached.get(String(item.id))?.tags ?? [])
	}));
}

export async function fetchTrendingMultiplayer(deps: ServerDeps): Promise<{
	source: string;
	updatedAt: string;
	games: TrendingGame[];
	cached: boolean;
}> {
	const { value, cached } = await getOrFetchCached<{
		source: string;
		updatedAt: string;
		games: TrendingGame[];
	}>(
		deps,
		TRENDING_CACHE_KEY,
		async () => {
			const data = await callSteamApi<{
				response?: { ranks?: Array<{ rank: number; appid: number; peak_in_game?: number }> };
			}>(deps, 'ISteamChartsService/GetMostPlayedGames/v1');
			const ranks = (data?.response?.ranks ?? []).slice(0, 25);

			const detailed = await mapWithConcurrency(ranks, 5, (entry) =>
				fetchSteamAppDetails(deps, entry.appid)
			);

			const games: TrendingGame[] = detailed
				.filter((info): info is UpsertListingInput =>
					Boolean(info && !info.isNsfw && (info.coopModes?.length ?? 0) > 0)
				)
				.slice(0, 12)
				.map((info) => ({
					name: info.title,
					stores: ['Steam'],
					imageUrl: info.images[0]?.url ?? ''
				}));

			return {
				source: 'Steam Charts',
				updatedAt: new Date().toISOString(),
				games
			};
		},
		{
			ttlSeconds: TRENDING_TTL_SECONDS,
			isValid: (payload) => payload.games.length > 0
		}
	);
	return { ...value, cached };
}
