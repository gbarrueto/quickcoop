import type { ServerDeps } from '../deps';
import { getSavedSteamFriendIds } from '../db/steam-access';
import { hasRequirementDetails } from '$lib/domain/specs';
import { isCoopOrMultiplayerLabel, normalizeGameName } from '$lib/domain/matching';
import type { GameCard, GamePrice, ParsedRequirements, TrendingGame } from '$lib/types';
import {
	getCachedListings,
	upsertListings,
	type CachedListing,
	type UpsertListingInput
} from '../db/catalog';
import { getCacheMany, getOrFetchCached, setCacheMany } from '../db/kv-cache';
import { STEAM_CURRENCY_COUNTRIES, type SteamCurrency } from '$lib/domain/currency';
import { fetchIgdbMetadata, hasIgdbConfig, mergeEnrichedMetadata } from './enrichment';
import {
	assignRequirementField,
	listingToGameCard,
	mapWithConcurrency,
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

export type SteamOwnedGame = {
	appid: number;
	name?: string;
	playtime_forever?: number;
};

export type SteamFriend = {
	steamId: string;
	name: string;
	avatar: string | null;
	isPrivate: boolean;
};

export type SteamAppDetails = {
	appId: number;
	name: string;
	imageUrl: string;
	description: string | null;
	tags: string[];
	coopModes: string[];
	rating: number | null;
	price: GamePrice | null;
	requirements: ParsedRequirements | null;
	/** Steam describes it with sexual content; an 18+ age rating alone does not count. */
	isNsfw: boolean;
	contentDescriptorIds: number[];
	/** Steam lists the game under Family Sharing (store category 62), so a family can lend it. */
	familySharing: boolean;
	kind: 'game' | 'dlc';
	parentStoreGameId: string | null;
};

/** Steam store category id for games that Steam Families can lend. */
const STEAM_FAMILY_SHARING_CATEGORY = 62;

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

function decodeHtmlEntities(input: string): string {
	return input
		.replace(/&amp;/gi, '&')
		.replace(/&lt;/gi, '<')
		.replace(/&gt;/gi, '>')
		.replace(/&quot;/gi, '"')
		.replace(/&#39;|&apos;/gi, "'")
		.replace(/&nbsp;/gi, ' ')
		.replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)))
		.replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
}

function toPlainText(html: string | null | undefined): string | null {
	if (!html) return null;
	const cleaned = decodeHtmlEntities(
		html
			.replace(/<br\s*\/?>/gi, '\n')
			.replace(/<\/(li|p|div)>/gi, '\n')
			.replace(/<[^>]+>/g, ' ')
	)
		.replace(/[ \t]+/g, ' ')
		.replace(/\n{2,}/g, '\n')
		.trim();
	return cleaned || null;
}

// ---------------------------------------------------------------------------
// Native Steam OpenID 2.0
// ---------------------------------------------------------------------------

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
/** How old Steam's answer may be when it reaches QuickCoop. */
const STEAM_NONCE_MAX_AGE_MS = 5 * 60_000;
/** Clock difference with Steam tolerated for answers that look slightly from the future. */
const STEAM_NONCE_MAX_SKEW_MS = 60_000;

/** True when Steam's nonce, which starts with the time Steam answered, is recent. */
function isFreshSteamNonce(nonce: string | null, now: number): boolean {
	const issued = nonce?.match(/^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z)/)?.[1];
	if (!issued) return false;
	const age = now - Date.parse(issued);
	return age <= STEAM_NONCE_MAX_AGE_MS && age >= -STEAM_NONCE_MAX_SKEW_MS;
}

/**
 * Checks Steam's sign-in answer and returns the SteamID64 it proves, or null. The answer must
 * come back to `expectedReturnTo`, be recent, have Steam's signature over the account fields,
 * and Steam must confirm the signature is its own.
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

// ---------------------------------------------------------------------------
// Player Summaries, Owned Games & Friends
// ---------------------------------------------------------------------------

async function fetchPlayerSummaries(
	deps: ServerDeps,
	steamIds: string[]
): Promise<SteamPlayerSummary[]> {
	if (steamIds.length === 0) return [];
	const key = getSteamApiKey();
	const chunks: string[][] = [];

	for (let i = 0; i < steamIds.length; i += 100) {
		chunks.push(steamIds.slice(i, i + 100));
	}

	const chunkResults = await mapWithConcurrency(chunks, 3, async (chunk) => {
		try {
			const url = `${STEAM_API_BASE}/ISteamUser/GetPlayerSummaries/v2/?key=${encodeURIComponent(key)}&steamids=${encodeURIComponent(chunk.join(','))}`;
			const res = await deps.fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
			if (!res.ok) return [] as SteamPlayerSummary[];
			const data = (await res.json()) as { response?: { players?: SteamPlayerSummary[] } };
			return Array.isArray(data.response?.players) ? data.response.players : [];
		} catch {
			return [] as SteamPlayerSummary[];
		}
	});

	return chunkResults.flat();
}

export type SteamProfile = {
	steamId: string;
	name: string;
	avatar: string | null;
	/** The profile, and so its game library, is hidden from QuickCoop. */
	isPrivate: boolean;
};

/** Public name, avatar and visibility of Steam accounts; unknown ids are left out. */
export async function fetchSteamProfiles(
	deps: ServerDeps,
	steamIds: string[]
): Promise<SteamProfile[]> {
	const summaries = await fetchPlayerSummaries(deps, steamIds);
	return summaries.map((p) => ({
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
	if (/^\d{17}$/.test(text)) return text;

	const vanity =
		text.match(/steamcommunity\.com\/id\/([^/?#\s]+)/i)?.[1] ??
		(/^[\w-]{2,32}$/.test(text) ? text : null);
	if (!vanity) return null;

	const key = getSteamApiKey();
	const url = `${STEAM_API_BASE}/ISteamUser/ResolveVanityURL/v1/?key=${encodeURIComponent(key)}&vanityurl=${encodeURIComponent(vanity)}`;
	const res = await deps.fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
	if (!res.ok) throw new Error(`Steam ResolveVanityURL failed (${res.status})`);
	const data = (await res.json()) as { response?: { success?: number; steamid?: string } };
	return data.response?.success === 1 && data.response.steamid ? data.response.steamid : null;
}

/**
 * `include_all_free_games` brings the free games in the library that were never played or that
 * Steam grants no license for; `include_played_free_games` alone misses them. Family-shared games
 * stay out: the Steam family counts those.
 */
export const STEAM_OWNED_GAMES_PARAMS = {
	include_appinfo: '1',
	include_played_free_games: '1',
	include_all_free_games: '1'
};

export async function fetchSteamOwnedGames(
	deps: ServerDeps,
	steamId: string
): Promise<{ games: SteamOwnedGame[]; isPrivate: boolean }> {
	const key = getSteamApiKey();
	const query = new URLSearchParams({ key, steamid: steamId, ...STEAM_OWNED_GAMES_PARAMS });
	const url = `${STEAM_API_BASE}/IPlayerService/GetOwnedGames/v1/?${query}`;
	const res = await deps.fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
	if (!res.ok) {
		throw new Error(`Steam GetOwnedGames failed (${res.status})`);
	}

	const data = (await res.json()) as {
		response?: { game_count?: number; games?: SteamOwnedGame[] };
	};
	const games = Array.isArray(data.response?.games) ? data.response.games : [];

	if (games.length > 0) {
		return { games, isPrivate: false };
	}

	// Empty games list: inspect profile visibility and missing game_count signal
	const summaries = await fetchPlayerSummaries(deps, [steamId]);
	const profile = summaries[0];
	const profilePrivate = profile ? profile.communityvisibilitystate !== 3 : false;
	const gamesHidden = data.response?.games === undefined && data.response?.game_count === undefined;

	return { games: [], isPrivate: profilePrivate || gamesHidden };
}

const FRIEND_IDS_TTL_MS = 5 * 60_000;

/** The SteamID64s on a friend list, or null when Steam keeps the list private. */
async function requestSteamFriendIds(deps: ServerDeps, steamId: string): Promise<string[] | null> {
	const key = getSteamApiKey();
	const url = `${STEAM_API_BASE}/ISteamUser/GetFriendList/v1/?key=${encodeURIComponent(key)}&steamid=${encodeURIComponent(steamId)}&relationship=friend`;
	const res = await deps.fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
	if (res.status === 401 || res.status === 403) return null;
	if (!res.ok) throw new Error(`Steam GetFriendList failed (${res.status})`);
	const data = (await res.json()) as {
		friendslist?: { friends?: Array<{ steamid: string }> };
	};
	return (data.friendslist?.friends ?? []).map((f) => f.steamid).filter(Boolean);
}

/**
 * An account's friend list: from Steam when it is public, otherwise the one its owner saved in
 * QuickCoop. Null when neither is available.
 */
async function readSteamFriendIds(deps: ServerDeps, steamId: string): Promise<string[] | null> {
	return (
		(await requestSteamFriendIds(deps, steamId)) ?? (await getSavedSteamFriendIds(deps, steamId))
	);
}

function friendIdsCacheKey(steamId: string): string {
	return `steam:friend-ids:${steamId}`;
}

/** Drops the cached friend list of `steamId`, after its owner saved a new one. */
export function forgetSteamFriendIds(deps: ServerDeps, steamId: string): void {
	deps.memoryCache.delete(friendIdsCacheKey(steamId));
}

/**
 * The SteamID64s of an account's Steam friends; empty when the list is private and was not saved.
 * Cached in this process's memory only.
 */
export async function fetchSteamFriendIds(deps: ServerDeps, steamId: string): Promise<Set<string>> {
	const cacheKey = friendIdsCacheKey(steamId);
	const hit = deps.memoryCache.get(cacheKey);
	if (hit && hit.expiresAt > Date.now()) return new Set(hit.value as string[]);

	const running = deps.inFlightFetches.get(cacheKey) as Promise<string[]> | undefined;
	const request =
		running ??
		readSteamFriendIds(deps, steamId)
			.then((ids) => ids ?? [])
			.finally(() => deps.inFlightFetches.delete(cacheKey));
	if (!running) deps.inFlightFetches.set(cacheKey, request);
	const ids = await request;
	deps.memoryCache.set(cacheKey, { value: ids, expiresAt: Date.now() + FRIEND_IDS_TTL_MS });
	return new Set(ids);
}

export async function fetchSteamFriends(
	deps: ServerDeps,
	steamId: string
): Promise<{ friends: SteamFriend[]; isPrivate: boolean }> {
	const rawIds = await readSteamFriendIds(deps, steamId);
	if (rawIds === null) return { friends: [], isPrivate: true };
	if (rawIds.length === 0) {
		const [self] = await fetchPlayerSummaries(deps, [steamId]);
		return { friends: [], isPrivate: self ? self.communityvisibilitystate !== 3 : false };
	}

	return { friends: await describeSteamFriends(deps, rawIds), isPrivate: false };
}

/** The public profiles of the given Steam accounts, sorted by name. */
export async function describeSteamFriends(
	deps: ServerDeps,
	steamIds: string[]
): Promise<SteamFriend[]> {
	if (steamIds.length === 0) return [];
	const summaries = await fetchPlayerSummaries(deps, steamIds);
	const friends: SteamFriend[] = summaries.map((p) => ({
		steamId: p.steamid,
		name: p.personaname?.trim() || p.steamid,
		avatar: p.avatarfull || p.avatarmedium || p.avatar || null,
		isPrivate: p.communityvisibilitystate !== 3
	}));
	friends.sort((a, b) => a.name.localeCompare(b.name));
	return friends;
}

// ---------------------------------------------------------------------------
// App Details, Requirements Parsing & Catalog Caching
// ---------------------------------------------------------------------------

function parseSteamRequirements(html: string): ParsedRequirements {
	const text = toPlainText(html) ?? '';
	const result: ParsedRequirements = {};
	if (!text) return result;

	result.rawText = text;
	const lines = text
		.split('\n')
		.map((l) => l.trim())
		.filter(Boolean);

	for (const line of lines) {
		const colonIdx = line.indexOf(':');
		if (colonIdx === -1) continue;
		assignRequirementField(result, line.slice(0, colonIdx), line.slice(colonIdx + 1));
	}

	return result;
}

async function fetchSteamAppDetails(
	deps: ServerDeps,
	appId: number
): Promise<SteamAppDetails | null> {
	const url = `${STEAM_STORE_BASE}/appdetails?appids=${appId}&l=english&cc=us`;
	const res = await deps.fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
	if (!res.ok) return null;

	const json = (await res.json()) as Record<
		string,
		{
			success?: boolean;
			data?: {
				name?: string;
				type?: string;
				header_image?: string;
				short_description?: string;
				is_free?: boolean;
				content_descriptors?: { ids?: number[] };
				genres?: Array<{ description?: string }>;
				categories?: Array<{ id?: number; description?: string }>;
				metacritic?: { score?: number };
				price_overview?: {
					currency: string;
					initial: number;
					final: number;
					discount_percent: number;
					final_formatted: string;
				};
				pc_requirements?: { minimum?: string; recommended?: string } | unknown[];
				fullgame?: { appid?: string };
			};
		}
	>;

	const entry = json[String(appId)];
	const d = entry?.success ? entry.data : undefined;
	const rawName = d?.name;
	if (!d || !rawName) return null;

	const genres = (d.genres ?? [])
		.map((g) => g.description?.trim())
		.filter((v): v is string => Boolean(v));
	const categories = (d.categories ?? [])
		.map((c) => c.description?.trim())
		.filter((v): v is string => Boolean(v));

	const coopModes = categories.filter(isCoopOrMultiplayerLabel);
	const tags = [...new Set([...genres, ...coopModes])];

	const descriptorIds = Array.isArray(d.content_descriptors?.ids)
		? d.content_descriptors.ids.filter((id) => Number.isInteger(id))
		: [];
	const isNsfw = descriptorIds.some((id) => STEAM_ADULT_DESCRIPTORS.has(id));

	let price: GamePrice | null = null;
	if (d.is_free) {
		price = { currency: 'USD', initial: 0, final: 0, discountPercent: 0, formatted: 'Free' };
	} else if (d.price_overview) {
		price = {
			currency: d.price_overview.currency,
			initial: d.price_overview.initial,
			final: d.price_overview.final,
			discountPercent: d.price_overview.discount_percent,
			formatted: d.price_overview.final_formatted
		};
	}

	const pcReq =
		d.pc_requirements && !Array.isArray(d.pc_requirements)
			? d.pc_requirements.minimum || d.pc_requirements.recommended || ''
			: '';
	const parsedReqs = pcReq ? parseSteamRequirements(pcReq) : null;
	const requirements = parsedReqs && Object.keys(parsedReqs).length > 0 ? parsedReqs : null;

	const imageUrl = d.header_image || steamHeaderImageUrl(appId);

	return {
		appId,
		name: decodeHtmlEntities(rawName).trim(),
		imageUrl,
		description: toPlainText(d.short_description),
		tags,
		coopModes,
		rating: typeof d.metacritic?.score === 'number' ? d.metacritic.score : null,
		price,
		requirements,
		isNsfw,
		contentDescriptorIds: descriptorIds,
		familySharing: (d.categories ?? []).some((c) => c.id === STEAM_FAMILY_SHARING_CATEGORY),
		kind: d.type === 'dlc' ? 'dlc' : 'game',
		parentStoreGameId: d.fullgame?.appid ? String(d.fullgame.appid) : null
	};
}

/** Sales change store prices, so a price is read again after this long. */
const STEAM_REGIONAL_PRICE_TTL_SECONDS = 6 * 60 * 60;
/** Most apps one price request asks Steam for. */
export const STEAM_PRICE_BATCH = 100;

type SteamPriceOverview = {
	currency: string;
	initial: number;
	final: number;
	discount_percent: number;
	final_formatted: string;
};

/** A cached answer: `price` is null when the store sells no edition of the app at a price. */
type RegionalPriceEntry = { price: GamePrice | null };

function regionalPriceKey(currency: SteamCurrency, appId: number): string {
	return `steam:price:${currency}:${appId}`;
}

/** One request for up to `STEAM_PRICE_BATCH` apps; null when Steam did not answer. */
async function fetchRegionalPriceBatch(
	deps: ServerDeps,
	currency: SteamCurrency,
	appIds: number[]
): Promise<Map<number, GamePrice | null> | null> {
	const country = STEAM_CURRENCY_COUNTRIES[currency].toLowerCase();
	// `appdetails` takes several apps at once only with `filters=price_overview`.
	const url = `${STEAM_STORE_BASE}/appdetails?appids=${appIds.join(',')}&filters=price_overview&cc=${country}`;
	let json: Record<
		string,
		{ success?: boolean; data?: { price_overview?: SteamPriceOverview } | [] }
	>;
	try {
		const res = await deps.fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
		if (!res.ok) return null;
		json = await res.json();
	} catch {
		return null;
	}

	const prices = new Map<number, GamePrice | null>();
	for (const appId of appIds) {
		const entry = json[String(appId)];
		if (!entry) continue;
		const overview =
			entry.success && !Array.isArray(entry.data) ? entry.data?.price_overview : undefined;
		prices.set(
			appId,
			overview
				? {
						currency: overview.currency,
						initial: overview.initial,
						final: overview.final,
						discountPercent: overview.discount_percent,
						formatted: overview.final_formatted
					}
				: null
		);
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

	for (let start = 0; start < missing.length; start += STEAM_PRICE_BATCH) {
		const batch = await fetchRegionalPriceBatch(
			deps,
			currency,
			missing.slice(start, start + STEAM_PRICE_BATCH)
		);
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

function toUpsertInput(details: SteamAppDetails): UpsertListingInput {
	return {
		storeGameId: String(details.appId),
		title: details.name,
		description: details.description,
		images: details.imageUrl ? [{ type: 'header', url: details.imageUrl }] : [],
		// Persist `{}` when Steam confirmed no PC requirements so future lookups avoid re-fetching
		requirements: details.requirements ?? {},
		tags: details.tags,
		coopModes: details.coopModes,
		rating: details.rating,
		maxPlayers: null,
		price: details.price,
		providerMeta: {
			appId: details.appId,
			isNsfw: details.isNsfw,
			contentDescriptorIds: details.contentDescriptorIds,
			familySharing: details.familySharing
		},
		kind: details.kind,
		isNsfw: details.isNsfw,
		parentStoreGameId: details.parentStoreGameId
	};
}

/**
 * Listings saved before the flag followed sexual-content descriptors only, flagged for their age
 * rating alone, are read again from Steam.
 */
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
	// Listings saved before the flag existed leave it unknown.
	const familySharing = source.providerMeta?.familySharing;
	return typeof familySharing === 'boolean' ? { ...card, familySharing } : card;
}

export async function buildSteamGameDetails(
	deps: ServerDeps,
	appIds: number[],
	options?: { maxNew?: number; includeNsfw?: boolean; cachedMap?: Map<string, CachedListing> }
): Promise<{ games: GameCard[]; excludedAppIds: Set<number> }> {
	const uniqueIds = [...new Set(appIds.filter((id) => Number.isInteger(id) && id > 0))];
	if (uniqueIds.length === 0) return { games: [], excludedAppIds: new Set() };

	const includeNsfw = options?.includeNsfw ?? false;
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

	const fetchedDetails = await mapWithConcurrency(missingIds, 5, async (id) => {
		try {
			return await fetchSteamAppDetails(deps, id);
		} catch {
			return null;
		}
	});

	const validDetails = fetchedDetails.filter((d): d is SteamAppDetails => d !== null);
	const upsertInputs = validDetails.map(toUpsertInput);

	if (hasIgdbConfig()) {
		const unratedGames = upsertInputs
			.filter((input) => input.kind === 'game' && input.rating == null)
			.slice(0, 15);
		await mapWithConcurrency(unratedGames, 4, async (input) => {
			const igdb = await fetchIgdbMetadata(deps, input.title);
			if (!igdb) return;
			mergeEnrichedMetadata(input, igdb);
		});
	}

	const newlyUpsertedIds = await upsertListings(deps, 'steam', upsertInputs, cachedMap);
	const inputByStoreId = new Map(upsertInputs.map((i) => [i.storeGameId, i]));

	const games: GameCard[] = [];
	const excludedAppIds = new Set<number>();

	for (const appId of uniqueIds) {
		const storeId = String(appId);
		const freshInput = newlyUpsertedIds.has(storeId) ? inputByStoreId.get(storeId) : undefined;
		const cached = cachedMap.get(storeId);
		if (freshInput) {
			if (!includeNsfw && freshInput.isNsfw) {
				excludedAppIds.add(appId);
				continue;
			}
			games.push(toSteamGameCard(freshInput));
		} else if (cached) {
			if (!includeNsfw && cached.providerMeta?.isNsfw === true) {
				excludedAppIds.add(appId);
				continue;
			}
			games.push(toSteamGameCard(cached));
		}
	}

	return { games, excludedAppIds };
}

async function findExactSteamMatchId(deps: ServerDeps, searchName: string): Promise<number> {
	const targetNorm = normalizeGameName(searchName);
	if (!targetNorm) return 0;
	const matches = await searchSteamGames(deps, searchName.trim(), 5);
	const exact = matches.find((match) => normalizeGameName(match.name) === targetNorm);
	return exact?.appId ?? 0;
}

async function readCachedSteamRequirements(
	deps: ServerDeps,
	appId: number
): Promise<
	| { hit: true; requirements: ParsedRequirements | null }
	| { hit: false; cache: Map<string, CachedListing> }
> {
	const storeId = String(appId);
	const cache = await getCachedListings(deps, 'steam', [storeId]);
	const existing = cache.get(storeId);
	if (existing && existing.requirements !== null) {
		return {
			hit: true,
			requirements: hasRequirementDetails(existing.requirements) ? existing.requirements : null
		};
	}
	return { hit: false, cache };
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

	const first = await readCachedSteamRequirements(deps, targetId);
	if (first.hit) return first.requirements;

	let existingCache = first.cache;
	let details = await fetchSteamAppDetails(deps, targetId);

	if (!details && searchName?.trim()) {
		const fallbackId = await findExactSteamMatchId(deps, searchName);
		if (fallbackId && fallbackId !== targetId) {
			const fallback = await readCachedSteamRequirements(deps, fallbackId);
			if (fallback.hit) return fallback.requirements;
			existingCache = fallback.cache;
			details = await fetchSteamAppDetails(deps, fallbackId);
		}
	}

	if (!details) return null;
	await upsertListings(deps, 'steam', [toUpsertInput(details)], existingCache);
	return details.requirements;
}

export async function searchSteamGames(
	deps: ServerDeps,
	term: string,
	limit = 6
): Promise<Array<{ appId: number; name: string; imageUrl: string; tags: string[] }>> {
	const cleaned = term.trim();
	if (!cleaned) return [];

	const url = `${STEAM_STORE_BASE}/storesearch/?term=${encodeURIComponent(cleaned)}&l=english&cc=US`;
	const res = await deps.fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
	if (!res.ok) return [];

	const data = (await res.json()) as {
		items?: Array<{ id?: number; name?: string; tiny_image?: string }>;
	};
	const items = (data.items ?? [])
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
		name: decodeHtmlEntities(item.name).trim(),
		imageUrl: item.tiny_image || steamHeaderImageUrl(item.id),
		tags: cached.get(String(item.id))?.tags ?? []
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
			const chartsUrl = `${STEAM_API_BASE}/ISteamChartsService/GetMostPlayedGames/v1/`;
			const res = await deps.fetch(chartsUrl, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
			if (!res.ok) {
				throw new Error(`Steam GetMostPlayedGames failed (${res.status})`);
			}

			const data = (await res.json()) as {
				response?: { ranks?: Array<{ rank: number; appid: number; peak_in_game?: number }> };
			};
			const ranks = (data.response?.ranks ?? []).slice(0, 25);

			const detailed = await mapWithConcurrency(ranks, 5, async (entry) => {
				try {
					const info = await fetchSteamAppDetails(deps, entry.appid);
					return info ? { entry, info } : null;
				} catch {
					return null;
				}
			});

			const multiplayer = detailed
				.filter((item): item is { entry: (typeof ranks)[number]; info: SteamAppDetails } =>
					Boolean(item && !item.info.isNsfw && item.info.coopModes.length > 0)
				)
				.slice(0, 12);

			const games: TrendingGame[] = multiplayer.map(({ info }) => ({
				name: info.name,
				stores: ['Steam'],
				imageUrl: info.imageUrl
			}));

			return {
				source: 'Steam Charts',
				updatedAt: new Date().toISOString(),
				games
			};
		},
		{
			ttlSeconds: TRENDING_TTL_SECONDS,
			isValidCached: (payload) => payload.games.length > 0,
			shouldCache: (payload) => payload.games.length > 0
		}
	);
	return { ...value, cached };
}
