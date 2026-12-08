import type { IdentityRef, ImportedGame, Platform, PlayerSystemSpecs } from '../types';

export const LOCAL_STATE_STORAGE_KEY = 'qcoop:local-state:v2';

export type MergedFriendGroup = {
	profileId: string;
	identities: IdentityRef[];
};

export type LocalAppState = {
	steamId: string | null;
	epicAccountId: string | null;
	hasGamePass: boolean;
	importedGames: ImportedGame[];
	playerSpecs: PlayerSystemSpecs | null;
	mergedFriendGroups: MergedFriendGroup[];
};

const VALID_PLATFORMS = new Set<Platform>(['steam', 'epic', 'xbox', 'import']);

function defaultState(): LocalAppState {
	return {
		steamId: null,
		epicAccountId: null,
		hasGamePass: false,
		importedGames: [],
		playerSpecs: null,
		mergedFriendGroups: []
	};
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function sanitizeImportedGame(value: unknown): ImportedGame | null {
	if (!isRecord(value) || typeof value.title !== 'string') return null;
	const title = value.title.trim();
	if (!title) return null;

	const appId =
		typeof value.appId === 'number' && Number.isFinite(value.appId) ? value.appId : null;
	const imageUrl = typeof value.imageUrl === 'string' ? value.imageUrl : null;
	const tags = Array.isArray(value.tags)
		? value.tags.filter((tag): tag is string => typeof tag === 'string' && tag.trim().length > 0)
		: undefined;

	return {
		title,
		...(appId !== null ? { appId } : {}),
		...(imageUrl !== null ? { imageUrl } : {}),
		...(tags ? { tags } : {})
	};
}

function sanitizePlayerSpecs(value: unknown): PlayerSystemSpecs | null {
	if (!isRecord(value)) return null;
	const { os, cpuTier, gpuTier, ramGb, vramGb, storageGb } = value;
	if (
		typeof os !== 'string' ||
		typeof cpuTier !== 'number' ||
		typeof gpuTier !== 'number' ||
		typeof ramGb !== 'number' ||
		typeof vramGb !== 'number' ||
		typeof storageGb !== 'number'
	) {
		return null;
	}
	if (
		!Number.isFinite(cpuTier) ||
		!Number.isFinite(gpuTier) ||
		!Number.isFinite(ramGb) ||
		!Number.isFinite(vramGb) ||
		!Number.isFinite(storageGb)
	) {
		return null;
	}
	return { os, cpuTier, gpuTier, ramGb, vramGb, storageGb };
}

function sanitizeIdentity(value: unknown): IdentityRef | null {
	if (!isRecord(value)) return null;
	if (
		typeof value.platform !== 'string' ||
		!VALID_PLATFORMS.has(value.platform as Platform) ||
		typeof value.accountId !== 'string' ||
		typeof value.displayName !== 'string'
	) {
		return null;
	}
	const accountId = value.accountId.trim();
	if (!accountId) return null;

	return {
		platform: value.platform as Platform,
		accountId,
		displayName: value.displayName,
		avatar: typeof value.avatar === 'string' ? value.avatar : null,
		qcoopUserId: typeof value.qcoopUserId === 'string' ? value.qcoopUserId : null,
		qcoopUsername: typeof value.qcoopUsername === 'string' ? value.qcoopUsername : null,
		...(typeof value.isPrivate === 'boolean' ? { isPrivate: value.isPrivate } : {})
	};
}

function sanitizeMergedGroups(value: unknown): MergedFriendGroup[] {
	if (!Array.isArray(value)) return [];
	const groups: MergedFriendGroup[] = [];

	for (const entry of value) {
		if (
			!isRecord(entry) ||
			typeof entry.profileId !== 'string' ||
			!Array.isArray(entry.identities)
		) {
			continue;
		}
		const profileId = entry.profileId.trim();
		if (!profileId) continue;

		const identities = entry.identities
			.map(sanitizeIdentity)
			.filter((id): id is IdentityRef => id !== null);
		if (identities.length === 0) continue;

		groups.push({ profileId, identities });
	}

	return groups;
}

function sanitizeLocalState(raw: unknown): LocalAppState {
	if (!isRecord(raw)) return defaultState();
	return {
		steamId: typeof raw.steamId === 'string' && raw.steamId.trim() ? raw.steamId.trim() : null,
		epicAccountId:
			typeof raw.epicAccountId === 'string' && raw.epicAccountId.trim()
				? raw.epicAccountId.trim()
				: null,
		hasGamePass: raw.hasGamePass === true,
		importedGames: Array.isArray(raw.importedGames)
			? raw.importedGames
					.map(sanitizeImportedGame)
					.filter((item): item is ImportedGame => item !== null)
			: [],
		playerSpecs: sanitizePlayerSpecs(raw.playerSpecs),
		mergedFriendGroups: sanitizeMergedGroups(raw.mergedFriendGroups)
	};
}

export function loadLocalState(): LocalAppState {
	if (typeof window === 'undefined') return defaultState();
	try {
		const raw = window.localStorage.getItem(LOCAL_STATE_STORAGE_KEY);
		if (!raw) return defaultState();
		return sanitizeLocalState(JSON.parse(raw));
	} catch {
		return defaultState();
	}
}

export function saveLocalState(patch: Partial<LocalAppState>): LocalAppState {
	const next = sanitizeLocalState({
		...loadLocalState(),
		...patch
	});

	if (typeof window !== 'undefined') {
		try {
			window.localStorage.setItem(LOCAL_STATE_STORAGE_KEY, JSON.stringify(next));
		} catch {
			// Ignore quota / privacy mode storage errors
		}
	}

	return next;
}

export function clearLocalState(): void {
	if (typeof window === 'undefined') return;
	try {
		window.localStorage.removeItem(LOCAL_STATE_STORAGE_KEY);
	} catch {
		// Ignore storage access errors
	}
}
