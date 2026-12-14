import { hasRequirementDetails } from '$lib/domain/specs';
import type { GameCard, GameDlc, GamePrice, ParsedRequirements } from '$lib/types';
import { primaryImageUrl } from '../db/catalog';

export type GameCardListingSource = {
	storeGameId: string;
	title: string;
	images: { type: string; url: string }[];
	tags: string[];
	coopModes?: string[];
	rating?: number | null;
	maxPlayers?: string | null;
	description: string | null;
	price: GamePrice | null;
	requirements: ParsedRequirements | null;
	providerMeta?: Record<string, unknown>;
};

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
	return {
		appId: options.appId,
		storeGameId: source.storeGameId,
		name: source.title,
		imageUrl: primaryImageUrl(source.images) ?? options.fallbackImageUrl ?? '',
		platform: options.platform,
		tags: source.tags,
		coopModes: source.coopModes ?? [],
		rating: source.rating ?? null,
		description: source.description,
		price: source.price,
		requirements: hasRequirementDetails(source.requirements) ? source.requirements : null,
		...(dlcs.length > 0 ? { dlcs } : {})
	};
}

export function parseCapacityGb(value: string): number | undefined {
	const match = value.match(/(\d+(?:\.\d+)?)\s*(TB|GB|MB)/i);
	if (!match) return undefined;
	const amount = Number(match[1]);
	if (!Number.isFinite(amount)) return undefined;
	const unit = match[2].toUpperCase();
	if (unit === 'TB') return Math.round(amount * 1024);
	if (unit === 'MB') return Math.max(1, Math.round((amount / 1024) * 10) / 10);
	return Math.round(amount * 10) / 10;
}

export function assignRequirementField(
	target: ParsedRequirements,
	rawLabel: string,
	rawValue: string
): void {
	const label = rawLabel.replace(/\*/g, '').trim().toLowerCase();
	const value = rawValue.trim();
	if (!label || !value) return;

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

export async function mapWithConcurrency<T, R>(
	items: T[],
	concurrency: number,
	mapper: (item: T, index: number) => Promise<R>
): Promise<R[]> {
	const results = Array.from<R>({ length: items.length });
	let nextIndex = 0;

	async function worker(): Promise<void> {
		while (nextIndex < items.length) {
			const idx = nextIndex++;
			results[idx] = await mapper(items[idx], idx);
		}
	}

	const workerCount = Math.min(Math.max(1, concurrency), items.length);
	const workers = Array.from({ length: workerCount }, () => worker());
	await Promise.all(workers);
	return results;
}
