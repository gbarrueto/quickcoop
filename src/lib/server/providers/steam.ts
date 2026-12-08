import { normalizeGameName } from '$lib/domain/matching';
import type { GameCard, GamePrice, ParsedRequirements, TrendingGame } from '$lib/types';
import {
	getCachedListings,
	primaryImageUrl,
	upsertListings,
	type CachedListing,
	type UpsertListingInput
} from '../db/catalog';
import { getCache, setCache } from '../db/kv-cache';
import { fetchIgdbMetadata, hasIgdbConfig } from './enrichment';

const STEAM_OPENID_ENDPOINT = 'https://steamcommunity.com/openid/login';
const STEAM_API_BASE = 'https://api.steampowered.com';
const STEAM_STORE_BASE = 'https://store.steampowered.com/api';
const TRENDING_CACHE_KEY = 'steam:trending_multiplayer';
const TRENDING_TTL_SECONDS = 24 * 60 * 60;
const FETCH_TIMEOUT_MS = 10_000;
const STEAM_ADULT_DESCRIPTORS = new Set([3, 4]);

let inFlightTrending: Promise<{
	source: string;
	updatedAt: string;
	games: TrendingGame[];
	cached: boolean;
}> | null = null;

function hasParsedRequirements(
	req: ParsedRequirements | null | undefined
): req is ParsedRequirements {
	return Boolean(req && Object.keys(req).length > 0);
}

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
	isNsfw: boolean;
	kind: 'game' | 'dlc';
	parentStoreGameId: string | null;
};

type SteamPlayerSummary = {
	steamid: string;
	personaname?: string;
	avatar?: string;
	avatarmedium?: string;
	avatarfull?: string;
	communityvisibilitystate?: number;
};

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

function parseCapacityGb(value: string): number | undefined {
	const match = value.match(/(\d+(?:\.\d+)?)\s*(TB|GB|MB)/i);
	if (!match) return undefined;
	const amount = Number(match[1]);
	if (!Number.isFinite(amount)) return undefined;
	const unit = match[2].toUpperCase();
	if (unit === 'TB') return Math.round(amount * 1024);
	if (unit === 'MB') return Math.max(1, Math.round((amount / 1024) * 10) / 10);
	return Math.round(amount * 10) / 10;
}

async function mapWithConcurrency<T, R>(
	items: T[],
	concurrency: number,
	fn: (item: T) => Promise<R>
): Promise<R[]> {
	const results = Array.from<R>({ length: items.length });
	let nextIndex = 0;

	async function worker(): Promise<void> {
		while (nextIndex < items.length) {
			const idx = nextIndex++;
			results[idx] = await fn(items[idx]);
		}
	}

	const workers = Array.from({ length: Math.min(concurrency, items.length) }, () => worker());
	await Promise.all(workers);
	return results;
}

// ---------------------------------------------------------------------------
// Native Steam OpenID 2.0
// ---------------------------------------------------------------------------

export function buildSteamOpenIdUrl(origin: string): string {
	const cleanOrigin = origin.replace(/\/+$/, '');
	const params = new URLSearchParams({
		'openid.ns': 'http://specs.openid.net/auth/2.0',
		'openid.mode': 'checkid_setup',
		'openid.return_to': `${cleanOrigin}/api/steam/callback`,
		'openid.realm': cleanOrigin,
		'openid.identity': 'http://specs.openid.net/auth/2.0/identifier_select',
		'openid.claimed_id': 'http://specs.openid.net/auth/2.0/identifier_select'
	});
	return `${STEAM_OPENID_ENDPOINT}?${params.toString()}`;
}

export async function verifySteamOpenIdCallback(
	params: URLSearchParams,
	expectedReturnTo?: string
): Promise<string | null> {
	if (params.get('openid.mode') !== 'id_res') return null;

	if (expectedReturnTo) {
		const returnTo = params.get('openid.return_to');
		if (!returnTo || returnTo !== expectedReturnTo) return null;
	}

	const claimedId = params.get('openid.claimed_id') ?? '';
	const idMatch = claimedId.match(/^https?:\/\/steamcommunity\.com\/openid\/id\/(\d{17})$/);
	if (!idMatch) return null;

	const verifyParams = new URLSearchParams();
	for (const [key, value] of params.entries()) {
		if (key.startsWith('openid.')) {
			verifyParams.set(key, value);
		}
	}
	verifyParams.set('openid.mode', 'check_authentication');

	const res = await fetch(STEAM_OPENID_ENDPOINT, {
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

async function fetchPlayerSummaries(steamIds: string[]): Promise<SteamPlayerSummary[]> {
	if (steamIds.length === 0) return [];
	const key = getSteamApiKey();
	const chunks: string[][] = [];

	for (let i = 0; i < steamIds.length; i += 100) {
		chunks.push(steamIds.slice(i, i + 100));
	}

	const chunkResults = await mapWithConcurrency(chunks, 3, async (chunk) => {
		try {
			const url = `${STEAM_API_BASE}/ISteamUser/GetPlayerSummaries/v2/?key=${encodeURIComponent(key)}&steamids=${encodeURIComponent(chunk.join(','))}`;
			const res = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
			if (!res.ok) return [] as SteamPlayerSummary[];
			const data = (await res.json()) as { response?: { players?: SteamPlayerSummary[] } };
			return Array.isArray(data.response?.players) ? data.response.players : [];
		} catch {
			return [] as SteamPlayerSummary[];
		}
	});

	return chunkResults.flat();
}

export async function fetchSteamOwnedGames(
	steamId: string
): Promise<{ games: SteamOwnedGame[]; isPrivate: boolean }> {
	const key = getSteamApiKey();
	const url = `${STEAM_API_BASE}/IPlayerService/GetOwnedGames/v1/?key=${encodeURIComponent(key)}&steamid=${encodeURIComponent(steamId)}&include_appinfo=1&include_played_free_games=1&format=json`;
	const res = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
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
	const summaries = await fetchPlayerSummaries([steamId]);
	const profile = summaries[0];
	const profilePrivate = profile ? profile.communityvisibilitystate !== 3 : false;
	const gamesHidden = data.response?.games === undefined && data.response?.game_count === undefined;

	return { games: [], isPrivate: profilePrivate || gamesHidden };
}

export async function fetchSteamFriends(
	steamId: string
): Promise<{ friends: SteamFriend[]; isPrivate: boolean }> {
	const key = getSteamApiKey();
	const url = `${STEAM_API_BASE}/ISteamUser/GetFriendList/v1/?key=${encodeURIComponent(key)}&steamid=${encodeURIComponent(steamId)}&relationship=friend`;
	const res = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });

	if (res.status === 401 || res.status === 403) {
		return { friends: [], isPrivate: true };
	}
	if (!res.ok) {
		throw new Error(`Steam GetFriendList failed (${res.status})`);
	}

	const data = (await res.json()) as {
		friendslist?: { friends?: Array<{ steamid: string }> };
	};
	const rawIds = (data.friendslist?.friends ?? []).map((f) => f.steamid).filter(Boolean);
	if (rawIds.length === 0) {
		const [self] = await fetchPlayerSummaries([steamId]);
		return { friends: [], isPrivate: self ? self.communityvisibilitystate !== 3 : false };
	}

	const summaries = await fetchPlayerSummaries(rawIds);
	const friends: SteamFriend[] = summaries.map((p) => ({
		steamId: p.steamid,
		name: p.personaname?.trim() || p.steamid,
		avatar: p.avatarfull || p.avatarmedium || p.avatar || null,
		isPrivate: p.communityvisibilitystate !== 3
	}));

	friends.sort((a, b) => a.name.localeCompare(b.name));
	return { friends, isPrivate: false };
}

// ---------------------------------------------------------------------------
// App Details, Requirements Parsing & Catalog Caching
// ---------------------------------------------------------------------------

export function parseSteamRequirements(html: string): ParsedRequirements {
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
		const label = line.slice(0, colonIdx).replace(/\*/g, '').trim().toLowerCase();
		const value = line.slice(colonIdx + 1).trim();
		if (!value) continue;

		if (label === 'os' || label === 'operating system') {
			result.os = value;
		} else if (label === 'processor' || label === 'cpu') {
			result.processor = value;
		} else if (label === 'memory' || label === 'ram') {
			const gb = parseCapacityGb(value);
			if (gb !== undefined) result.memoryGb = gb;
		} else if (label === 'graphics' || label === 'video card' || label === 'gpu') {
			result.graphics = value;
			const vram = parseCapacityGb(value);
			if (vram !== undefined) result.vramGb = vram;
		} else if (label === 'storage' || label === 'hard drive' || label === 'disk space') {
			const gb = parseCapacityGb(value);
			if (gb !== undefined) result.storageGb = gb;
		}
	}

	return result;
}

export async function fetchSteamAppDetails(appId: number): Promise<SteamAppDetails | null> {
	const url = `${STEAM_STORE_BASE}/appdetails?appids=${appId}&l=english&cc=us`;
	const res = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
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
				required_age?: number | string;
				is_free?: boolean;
				content_descriptors?: { ids?: number[] };
				genres?: Array<{ description?: string }>;
				categories?: Array<{ description?: string }>;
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

	const coopModes = categories.filter((c) =>
		/co-?op|multi-?player|pvp|split screen|cross-platform|lan|mmo/i.test(c)
	);
	const tags = [...new Set([...genres, ...coopModes])];

	const requiredAge = Number(d.required_age) || 0;
	const descriptorIds = Array.isArray(d.content_descriptors?.ids) ? d.content_descriptors.ids : [];
	const isNsfw = requiredAge >= 18 || descriptorIds.some((id) => STEAM_ADULT_DESCRIPTORS.has(id));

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

	const imageUrl =
		d.header_image ||
		`https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/${appId}/header.jpg`;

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
		kind: d.type === 'dlc' ? 'dlc' : 'game',
		parentStoreGameId: d.fullgame?.appid ? String(d.fullgame.appid) : null
	};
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
		providerMeta: { appId: details.appId, isNsfw: details.isNsfw },
		kind: details.kind,
		isNsfw: details.isNsfw,
		parentStoreGameId: details.parentStoreGameId
	};
}

function cachedToGameCard(cached: CachedListing): GameCard {
	const appId = Number(cached.storeGameId) || 0;
	return {
		appId,
		storeGameId: cached.storeGameId,
		name: cached.title,
		imageUrl:
			primaryImageUrl(cached.images) ??
			`https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/${appId}/header.jpg`,
		platform: 'steam',
		tags: cached.tags,
		coopModes: cached.coopModes,
		rating: cached.rating,
		players: cached.maxPlayers,
		description: cached.description,
		price: cached.price,
		requirements: hasParsedRequirements(cached.requirements) ? cached.requirements : null
	};
}

export async function buildSteamGameDetails(
	appIds: number[],
	options?: { maxNew?: number; includeNsfw?: boolean }
): Promise<{ games: GameCard[]; listingIds: string[]; excludedAppIds: Set<number> }> {
	const uniqueIds = [...new Set(appIds.filter((id) => Number.isInteger(id) && id > 0))];
	if (uniqueIds.length === 0) return { games: [], listingIds: [], excludedAppIds: new Set() };

	const includeNsfw = options?.includeNsfw ?? false;
	const maxNew = options?.maxNew ?? 40;

	const cachedMap = await getCachedListings(
		'steam',
		uniqueIds.map((id) => String(id))
	);

	const missingIds = uniqueIds
		.filter((id) => !cachedMap.has(String(id)))
		.slice(0, Math.max(0, maxNew));

	const fetchedDetails = await mapWithConcurrency(missingIds, 5, async (id) => {
		try {
			return await fetchSteamAppDetails(id);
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
			const igdb = await fetchIgdbMetadata(input.title);
			if (!igdb) return;
			if (igdb.rating !== null) {
				input.rating = igdb.rating;
			}
			if (igdb.coopModes.length > 0) {
				input.coopModes = [...new Set([...(input.coopModes ?? []), ...igdb.coopModes])];
			}
			if (igdb.tags.length > 0) {
				input.tags = [...new Set([...input.tags, ...igdb.tags])];
			}
			if (igdb.maxPlayers !== null) {
				input.maxPlayers = input.maxPlayers ?? igdb.maxPlayers;
			}
		});
	}

	const newlyUpsertedIds = await upsertListings('steam', upsertInputs, cachedMap);
	const detailsByStoreId = new Map(validDetails.map((d) => [String(d.appId), d]));
	const inputByStoreId = new Map(upsertInputs.map((i) => [i.storeGameId, i]));

	const games: GameCard[] = [];
	const listingIds: string[] = [];
	const excludedAppIds = new Set<number>();

	for (const appId of uniqueIds) {
		const storeId = String(appId);
		const cached = cachedMap.get(storeId);
		if (cached) {
			if (!includeNsfw && cached.providerMeta?.isNsfw === true) {
				excludedAppIds.add(appId);
				continue;
			}
			games.push(cachedToGameCard(cached));
			listingIds.push(cached.listingId);
			continue;
		}

		const fresh = detailsByStoreId.get(storeId);
		const freshInput = inputByStoreId.get(storeId);
		const listingId = newlyUpsertedIds.get(storeId);
		if (!fresh || !freshInput || !listingId) continue;
		if (!includeNsfw && fresh.isNsfw) {
			excludedAppIds.add(appId);
			continue;
		}

		games.push({
			appId: fresh.appId,
			storeGameId: storeId,
			name: fresh.name,
			imageUrl: fresh.imageUrl,
			platform: 'steam',
			tags: freshInput.tags,
			coopModes: freshInput.coopModes ?? fresh.coopModes,
			rating: freshInput.rating ?? null,
			players: freshInput.maxPlayers ?? null,
			description: fresh.description,
			price: fresh.price,
			requirements: fresh.requirements
		});
		listingIds.push(listingId);
	}

	return { games, listingIds, excludedAppIds };
}

async function findExactSteamMatchId(searchName: string): Promise<number> {
	const targetNorm = normalizeGameName(searchName);
	if (!targetNorm) return 0;
	const matches = await searchSteamGames(searchName.trim(), 5);
	const exact = matches.find((match) => normalizeGameName(match.name) === targetNorm);
	return exact?.appId ?? 0;
}

export async function getSteamGameRequirements(
	appId: number,
	searchName?: string
): Promise<ParsedRequirements | null> {
	let targetId = Number.isInteger(appId) && appId > 0 ? appId : 0;
	let existingCache: Map<string, CachedListing> | undefined;

	if (targetId > 0) {
		const cached = await getCachedListings('steam', [String(targetId)]);
		const existing = cached.get(String(targetId));
		if (existing && existing.requirements !== null) {
			return hasParsedRequirements(existing.requirements) ? existing.requirements : null;
		}
		existingCache = cached;
	}

	if (targetId === 0 && searchName?.trim()) {
		targetId = await findExactSteamMatchId(searchName);
		if (targetId > 0) {
			const cached = await getCachedListings('steam', [String(targetId)]);
			const existing = cached.get(String(targetId));
			if (existing && existing.requirements !== null) {
				return hasParsedRequirements(existing.requirements) ? existing.requirements : null;
			}
			existingCache = cached;
		}
	}

	if (targetId <= 0) return null;

	let details = await fetchSteamAppDetails(targetId);
	if (!details && searchName?.trim()) {
		const fallbackId = await findExactSteamMatchId(searchName);
		if (fallbackId && fallbackId !== targetId) {
			const cached = await getCachedListings('steam', [String(fallbackId)]);
			const existing = cached.get(String(fallbackId));
			if (existing && existing.requirements !== null) {
				return hasParsedRequirements(existing.requirements) ? existing.requirements : null;
			}
			existingCache = cached;
			details = await fetchSteamAppDetails(fallbackId);
		}
	}

	if (!details) return null;
	await upsertListings('steam', [toUpsertInput(details)], existingCache);
	return details.requirements;
}

export async function searchSteamGames(
	term: string,
	limit = 6
): Promise<Array<{ appId: number; name: string; imageUrl: string; tags: string[] }>> {
	const cleaned = term.trim();
	if (!cleaned) return [];

	const url = `${STEAM_STORE_BASE}/storesearch/?term=${encodeURIComponent(cleaned)}&l=english&cc=US`;
	const res = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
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
		'steam',
		items.map((i) => String(i.id))
	);

	return items.map((item) => ({
		appId: item.id,
		name: decodeHtmlEntities(item.name).trim(),
		imageUrl:
			item.tiny_image ||
			`https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/${item.id}/header.jpg`,
		tags: cached.get(String(item.id))?.tags ?? []
	}));
}

export async function fetchTrendingMultiplayer(): Promise<{
	source: string;
	updatedAt: string;
	games: TrendingGame[];
	cached: boolean;
}> {
	const cached = await getCache<{ source: string; updatedAt: string; games: TrendingGame[] }>(
		TRENDING_CACHE_KEY
	);
	if (cached && cached.games.length > 0) {
		return { ...cached, cached: true };
	}

	if (inFlightTrending) {
		return inFlightTrending;
	}

	const run = (async () => {
		const chartsUrl = `${STEAM_API_BASE}/ISteamChartsService/GetMostPlayedGames/v1/`;
		const res = await fetch(chartsUrl, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
		if (!res.ok) {
			throw new Error(`Steam GetMostPlayedGames failed (${res.status})`);
		}

		const data = (await res.json()) as {
			response?: { ranks?: Array<{ rank: number; appid: number; peak_in_game?: number }> };
		};
		const ranks = (data.response?.ranks ?? []).slice(0, 25);

		const detailed = await mapWithConcurrency(ranks, 5, async (entry) => {
			try {
				const info = await fetchSteamAppDetails(entry.appid);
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

		const games: TrendingGame[] = multiplayer.map(({ entry, info }) => ({
			appId: info.appId,
			name: info.name,
			category: info.tags[0] ?? 'Multiplayer',
			playersNow: entry.peak_in_game
				? `${entry.peak_in_game.toLocaleString('en-US')} peak`
				: `#${entry.rank} on Steam`,
			trendLabel: `#${entry.rank} Most Played`,
			stores: ['Steam'],
			imageUrl: info.imageUrl
		}));

		const payload = {
			source: 'Steam Charts',
			updatedAt: new Date().toISOString(),
			games
		};

		if (games.length > 0) {
			await setCache(TRENDING_CACHE_KEY, payload, TRENDING_TTL_SECONDS);
		}
		return { ...payload, cached: false };
	})();

	inFlightTrending = run;
	try {
		return await run;
	} finally {
		if (inFlightTrending === run) {
			inFlightTrending = null;
		}
	}
}
