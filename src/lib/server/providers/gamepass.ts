import { hashIdFromString } from '$lib/domain/matching';
import type { GameCard } from '$lib/types';
import { getCache, setCache } from '../db/kv-cache';

const PC_GAMEPASS_SIGL_URL =
	'https://catalog.gamepass.com/sigls/v2?id=fdd9e2a7-0fee-49f6-ad69-4354098401ff&language=en-us&market=US';
const CONSOLE_GAMEPASS_SIGL_URL =
	'https://catalog.gamepass.com/sigls/v2?id=f6f1f99f-9b49-4ccd-b3bf-4d9767a77f5e&language=en-us&market=US';
const DISPLAY_CATALOG_URL = 'https://displaycatalog.mp.microsoft.com/v7.0/products';

const GAMEPASS_CACHE_KEY = 'xbox:gamepass_catalog';
const GAMEPASS_TTL_SECONDS = 24 * 60 * 60;
const FETCH_TIMEOUT_MS = 12_000;

type DisplayCatalogProduct = {
	ProductId?: string;
	LocalizedProperties?: Array<{
		ProductTitle?: string;
		ShortDescription?: string;
		ProductDescription?: string;
		Images?: Array<{ ImagePurpose?: string; Uri?: string }>;
	}>;
	Properties?: {
		Category?: string;
		Categories?: string[];
		Attributes?: Array<{ Name?: string; Maximum?: number }>;
	};
	MarketProperties?: Array<{
		UsageData?: Array<{
			AggregateTimeSpan?: string;
			AverageRating?: number;
			RatingCount?: number;
		}>;
	}>;
};

const CAPABILITY_LABELS: Record<string, string> = {
	CoopSupportOnline: 'Online Co-op',
	CoopSupportLocal: 'Local Co-op',
	XblOnlineCoop: 'Online Co-op',
	XblLocalCoop: 'Local Co-op',
	XblOnlineMultiPlayer: 'Online Multiplayer',
	XblLocalMultiPlayer: 'Local Multiplayer',
	XblCrossPlatformMultiPlayer: 'Cross-Platform',
	XblCrossPlatformCoop: 'Cross-Platform Co-op',
	SharedSplitScreen: 'Split Screen'
};

function normalizeImageUri(uri: string | undefined): string {
	if (!uri) return '';
	return uri.startsWith('//') ? `https:${uri}` : uri;
}

function pickProductImage(images: Array<{ ImagePurpose?: string; Uri?: string }>): string {
	const preferred = [
		'Poster',
		'BoxArt',
		'TitledHeroArt',
		'SuperHeroArt',
		'BrandedKeyArt',
		'FeaturePromotionalSquareArt'
	];
	for (const purpose of preferred) {
		const match = images.find((img) => img.ImagePurpose === purpose && img.Uri);
		if (match?.Uri) return normalizeImageUri(match.Uri);
	}
	return normalizeImageUri(images[0]?.Uri);
}

async function fetchSiglIds(url: string): Promise<string[]> {
	try {
		const res = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
		if (!res.ok) return [];
		const data = (await res.json()) as Array<{ id?: string }>;
		return data.map((item) => item.id).filter((id): id is string => Boolean(id));
	} catch {
		return [];
	}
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

function toGameCard(product: DisplayCatalogProduct): GameCard | null {
	const storeGameId = product.ProductId;
	const loc = product.LocalizedProperties?.[0];
	const name = loc?.ProductTitle?.trim();
	if (!storeGameId || !name) return null;

	const rawCategories = [
		...(product.Properties?.Categories ?? []),
		...(product.Properties?.Category ? [product.Properties.Category] : [])
	]
		.map((c) => c.trim())
		.filter(Boolean);

	const coopSet = new Set<string>();
	let maxPlayersCount = 0;

	for (const attr of product.Properties?.Attributes ?? []) {
		if (!attr.Name) continue;
		const mapped = CAPABILITY_LABELS[attr.Name];
		if (mapped) coopSet.add(mapped);
		if (
			typeof attr.Maximum === 'number' &&
			attr.Maximum > maxPlayersCount &&
			/coop|multiplayer/i.test(attr.Name)
		) {
			maxPlayersCount = attr.Maximum;
		}
	}

	const usage = product.MarketProperties?.[0]?.UsageData?.find(
		(u) => u.AggregateTimeSpan === 'AllTime' && (u.RatingCount ?? 0) > 0
	);
	const rating =
		typeof usage?.AverageRating === 'number' && usage.AverageRating > 0
			? Math.min(100, Math.round(usage.AverageRating * 20))
			: null;

	const coopModes = [...coopSet];
	const tags = [...new Set([...rawCategories, ...coopModes])];
	const description = loc?.ShortDescription?.trim() || loc?.ProductDescription?.trim() || null;

	return {
		appId: hashIdFromString(storeGameId),
		storeGameId,
		name,
		imageUrl: pickProductImage(loc?.Images ?? []),
		platform: 'xbox',
		tags,
		coopModes,
		rating,
		players: maxPlayersCount > 1 ? `Up to ${maxPlayersCount} players` : null,
		description
	};
}

let inFlightGamePass: Promise<GameCard[]> | null = null;

export async function fetchGamePassCatalog(): Promise<GameCard[]> {
	const cached = await getCache<GameCard[]>(GAMEPASS_CACHE_KEY);
	if (cached && cached.length > 0) return cached;

	if (inFlightGamePass) {
		return inFlightGamePass;
	}

	const run = (async (): Promise<GameCard[]> => {
		const [pcIds, consoleIds] = await Promise.all([
			fetchSiglIds(PC_GAMEPASS_SIGL_URL),
			fetchSiglIds(CONSOLE_GAMEPASS_SIGL_URL)
		]);

		const uniqueIds = [...new Set([...pcIds, ...consoleIds])];
		if (uniqueIds.length === 0) return [];

		const chunks: string[][] = [];
		for (let i = 0; i < uniqueIds.length; i += 20) {
			chunks.push(uniqueIds.slice(i, i + 20));
		}

		const chunkProducts = await mapWithConcurrency(chunks, 5, async (chunk) => {
			try {
				const url = `${DISPLAY_CATALOG_URL}?bigIds=${encodeURIComponent(chunk.join(','))}&market=US&languages=en-us&MS-CV=DGU1mcuYo0WMMp+F.1`;
				const res = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
				if (!res.ok) return [] as DisplayCatalogProduct[];
				const data = (await res.json()) as { Products?: DisplayCatalogProduct[] };
				return Array.isArray(data.Products) ? data.Products : [];
			} catch {
				return [] as DisplayCatalogProduct[];
			}
		});

		const seenTitles = new Set<string>();
		const games: GameCard[] = [];

		for (const product of chunkProducts.flat()) {
			const card = toGameCard(product);
			if (!card) continue;
			const key = card.name.toLowerCase();
			if (seenTitles.has(key)) continue;
			seenTitles.add(key);
			games.push(card);
		}

		games.sort((a, b) => a.name.localeCompare(b.name));

		if (games.length > 0) {
			await setCache(GAMEPASS_CACHE_KEY, games, GAMEPASS_TTL_SECONDS);
		}

		return games;
	})();

	inFlightGamePass = run;
	try {
		return await run;
	} finally {
		if (inFlightGamePass === run) {
			inFlightGamePass = null;
		}
	}
}
