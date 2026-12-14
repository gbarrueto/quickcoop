import type { ServerDeps } from '../deps';
import type { ParsedRequirements } from '$lib/types';
import { getCache, setCache } from '../db/kv-cache';
import { assignRequirementField } from './utils';
import { EPIC_USER_AGENT, FETCH_TIMEOUT_MS } from './epic-auth';

const EPIC_PRODUCT_MAPPING_URL =
	'https://store-content.ak.epicgames.com/api/content/productmapping';

const EPIC_STORE_PRODUCT_BASE = 'https://store-content.ak.epicgames.com/api/en-US/content/products';

const PRODUCT_MAPPING_CACHE_KEY = 'epic:product_mapping';

const PRODUCT_MAPPING_TTL_SECONDS = 24 * 60 * 60;

const PRODUCT_MAPPING_REFRESH_GUARD_MS = 6 * 60 * 60 * 1000;

type EpicStoreContentProduct = {
	productName?: string;
	pages?: Array<{
		type?: string;
		offer?: {
			id?: string;
			hasOffer?: boolean;
		};
		data?: {
			about?: {
				description?: string;
				shortDescription?: string;
				image?: { src?: string };
			};
			hero?: {
				backgroundImageUrl?: string;
				portraitBackgroundImageUrl?: string;
			};
			meta?: {
				tags?: string[];
			};
			requirements?: {
				systems?: Array<{
					systemType?: string;
					details?: Array<{
						title?: string;
						minimum?: string;
						recommended?: string;
					}>;
				}>;
			};
		};
	}>;
};

export async function getProductMapping(
	deps: ServerDeps,
	missingNamespaces: string[]
): Promise<{ mapping: Record<string, string>; ok: boolean }> {
	const cached = await getCache<{ mapping: Record<string, string>; fetchedAt: number }>(
		deps,
		PRODUCT_MAPPING_CACHE_KEY
	);

	const hasUnknownNs = cached && missingNamespaces.some((ns) => Boolean(ns) && !cached.mapping[ns]);
	const refreshAllowed =
		!cached || Date.now() - cached.fetchedAt > PRODUCT_MAPPING_REFRESH_GUARD_MS;

	if (cached && (!hasUnknownNs || !refreshAllowed)) {
		return { mapping: cached.mapping, ok: Object.keys(cached.mapping).length > 0 };
	}

	try {
		const res = await deps.fetch(EPIC_PRODUCT_MAPPING_URL, {
			headers: { 'User-Agent': EPIC_USER_AGENT },
			signal: AbortSignal.timeout(FETCH_TIMEOUT_MS)
		});
		if (!res.ok) {
			const fallback = cached?.mapping ?? {};
			return { mapping: fallback, ok: Object.keys(fallback).length > 0 };
		}

		const mapping = (await res.json()) as Record<string, string>;
		const ok = Object.keys(mapping).length > 0;
		if (ok) {
			await setCache(
				deps,
				PRODUCT_MAPPING_CACHE_KEY,
				{ mapping, fetchedAt: Date.now() },
				PRODUCT_MAPPING_TTL_SECONDS
			);
		}
		return { mapping, ok };
	} catch {
		const fallback = cached?.mapping ?? {};
		return { mapping: fallback, ok: Object.keys(fallback).length > 0 };
	}
}

export async function fetchStoreContentProduct(
	deps: ServerDeps,
	slug: string
): Promise<EpicStoreContentProduct | null> {
	try {
		const res = await deps.fetch(`${EPIC_STORE_PRODUCT_BASE}/${encodeURIComponent(slug)}`, {
			headers: { 'User-Agent': EPIC_USER_AGENT },
			signal: AbortSignal.timeout(FETCH_TIMEOUT_MS)
		});
		if (!res.ok) return null;
		return (await res.json()) as EpicStoreContentProduct;
	} catch {
		return null;
	}
}

export function parseEpicRequirements(
	product: EpicStoreContentProduct | null
): ParsedRequirements | null {
	const mainPage =
		product?.pages?.find((p) => p.type === 'productHome') ??
		product?.pages?.find((p) => Boolean(p.data?.requirements?.systems?.length));
	const systems = mainPage?.data?.requirements?.systems ?? [];
	const winSystem = systems.find((s) => /win|pc/i.test(s.systemType ?? '')) ?? systems[0];
	const details = winSystem?.details ?? [];
	if (details.length === 0) return null;

	const req: ParsedRequirements = {};
	const rawLines: string[] = [];

	for (const d of details) {
		const title = (d.title ?? '').trim();
		const value = (d.minimum || d.recommended || '').trim();
		if (!title || !value) continue;

		rawLines.push(`${title}: ${value}`);
		assignRequirementField(req, title, value);
	}

	if (rawLines.length > 0) req.rawText = rawLines.join('\n');
	return Object.keys(req).length > 0 ? req : null;
}

export function mergeProductImages(
	product: EpicStoreContentProduct | null,
	existingImages: { type: string; url: string }[]
): { type: string; url: string }[] {
	const images: { type: string; url: string }[] = [];
	const seen = new Set<string>();
	const add = (type: string, url: string | undefined) => {
		if (!url || seen.has(url)) return;
		seen.add(url);
		images.push({ type, url });
	};

	const mainPage = product?.pages?.find((p) => p.type === 'productHome') ?? product?.pages?.[0];
	add('portrait', mainPage?.data?.hero?.portraitBackgroundImageUrl);
	add('header', mainPage?.data?.about?.image?.src);
	add('hero', mainPage?.data?.hero?.backgroundImageUrl);

	for (const img of existingImages) {
		add(img.type || 'keyImage', img.url);
	}

	return images;
}
