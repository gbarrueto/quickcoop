import pLimit from 'p-limit';
import { toGameTags } from '$lib/domain/game-tags';
import { hasRequirementDetails } from '$lib/domain/specs';
import type { GameCard, GameDlc, GamePrice, ParsedRequirements } from '$lib/types';
import type { ServerDeps } from '../deps';
import { primaryImageUrl } from '../db/catalog';

export type GameCardListingSource = {
	storeGameId: string;
	title: string;
	images: { type: string; url: string }[];
	tags: string[];
	coopModes?: string[];
	rating?: number | null;
	description: string | null;
	price: GamePrice | null;
	requirements: ParsedRequirements | null;
	providerMeta?: Record<string, unknown>;
};

const STEAM_ID64 = /^7656119\d{10}$/;

export function isSteamId64(value: string): boolean {
	return STEAM_ID64.test(value);
}

export async function fetchJson<T>(
	deps: ServerDeps,
	url: string | URL,
	options: {
		method?: string;
		headers?: Record<string, string>;
		body?: string;
		timeoutMs?: number;
		errorLabel?: string;
		onUnauthorized?: 'null';
	} = {}
): Promise<T | null> {
	const { timeoutMs = 10_000, errorLabel, onUnauthorized, ...init } = options;
	let res: Response;
	try {
		res = await deps.fetch(url, {
			...init,
			signal: AbortSignal.timeout(timeoutMs)
		});
	} catch {
		// No `cause`: fetch errors can carry the request URL, which may hold credentials.
		if (errorLabel) throw new Error(`${errorLabel} could not be reached`);
		return null;
	}
	if ((res.status === 401 || res.status === 403) && onUnauthorized === 'null') {
		return null;
	}
	if (!res.ok) {
		if (errorLabel) throw new Error(`${errorLabel} failed (${res.status})`);
		return null;
	}
	try {
		return (await res.json()) as T;
	} catch {
		if (errorLabel) throw new Error(`${errorLabel} returned invalid JSON`);
		return null;
	}
}

const PLAY_LABEL =
	/\b(co-?op(?:erative)?|multi-?player|pvp|split\s*screen|shared\s*(?:\/\s*split\s*)?screen|mmo|battle\s*royale)\b/i;

function cleanLabels(items: Array<string | null | undefined>): string[] {
	return items.map((v) => v?.trim()).filter((v): v is string => Boolean(v));
}

/** Splits what a store says about a game into all its labels and those about playing together. */
export function normalizeTagsAndCoop(
	genres: Array<string | null | undefined>,
	modeCandidates: Array<string | null | undefined>,
	extraCoop: Array<string | false | null | undefined> = []
): { tags: string[]; coopModes: string[] } {
	const coopModes = [
		...new Set([
			...cleanLabels(modeCandidates).filter((label) => PLAY_LABEL.test(label)),
			...extraCoop.filter((v): v is string => Boolean(v))
		])
	];
	const tags = [...new Set([...cleanLabels(genres), ...coopModes])];
	return { tags, coopModes };
}

export function listingToGameCard(
	source: GameCardListingSource,
	options: {
		platform: 'steam' | 'epic';
		appId: number;
		fallbackImageUrl?: string;
		dlcs?: GameDlc[];
	}
): GameCard {
	const dlcs = options.dlcs ?? [];
	let requirements: ParsedRequirements | null = null;
	if (source.requirements && hasRequirementDetails(source.requirements)) {
		const { rawText: _rawText, ...summary } = source.requirements;
		requirements = Object.keys(summary).length > 0 ? summary : null;
	}
	return {
		appId: options.appId,
		storeGameId: source.storeGameId,
		name: source.title,
		imageUrl: primaryImageUrl(source.images) ?? options.fallbackImageUrl ?? '',
		platform: options.platform,
		tags: toGameTags([...source.tags, ...(source.coopModes ?? [])]),
		rating: source.rating ?? null,
		description: source.description,
		price: source.price,
		requirements,
		...(dlcs.length > 0 ? { dlcs } : {})
	};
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

export function buildParsedRequirements(
	entries: Array<[string, string]>,
	rawText?: string
): ParsedRequirements | null {
	const target: ParsedRequirements = {};
	const rawLines: string[] = [];

	for (const [rawLabel, rawValue] of entries) {
		const label = rawLabel.replace(/\*/g, '').trim().toLowerCase();
		const value = rawValue.trim();
		if (!label || !value) continue;
		rawLines.push(`${rawLabel.trim()}: ${value}`);

		if (/\b(os|macos)\b|operating/.test(label)) {
			target.os = value;
		} else if (/\bcpu\b|processor/.test(label)) {
			target.processor = value;
		} else if (/memory|\bram\b/.test(label)) {
			const gb = parseCapacityGb(value);
			if (gb !== undefined) target.memoryGb = gb;
		} else if (/\bgpu\b|graphics|video/.test(label)) {
			target.graphics = value;
			const vram = parseCapacityGb(value);
			if (vram !== undefined) target.vramGb = vram;
		} else if (/storage|disk|drive/.test(label)) {
			const gb = parseCapacityGb(value);
			if (gb !== undefined) target.storageGb = gb;
		}
	}

	const finalRaw = rawText?.trim() || rawLines.join('\n');
	if (finalRaw) target.rawText = finalRaw;
	return Object.keys(target).length > 0 ? target : null;
}

export async function mapWithConcurrency<T, R>(
	items: T[],
	concurrency: number,
	mapper: (item: T, index: number) => Promise<R>
): Promise<R[]> {
	const limit = pLimit(Math.max(1, concurrency));
	return limit.map(items, mapper);
}
