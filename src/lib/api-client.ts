import type { SteamCurrency } from './domain/currency';
import * as m from '$lib/paraglide/messages.js';
import { translateApiError, type ErrorParams } from './api-errors';
import type {
	AuthUser,
	GameCard,
	GamePrice,
	ParsedRequirements,
	PlayerSystemSpecs,
	RecommendedGame,
	TrendingGame
} from './types';

export type PendingGuestConnections = {
	steamId: string | null;
	epic: { accountId: string; displayName: string | null } | null;
};

export type LibraryLoadProgress = {
	newGames: number;
	batchSize: number;
};

export type SteamProfile = {
	steamId: string;
	name: string;
	avatar: string | null;
	isPrivate: boolean;
};

export type SharedFamilyApp = { appId: number; ownerSteamIds: string[]; shareable: boolean };

/** The player's last read of their own Steam account, without the lists. */
export type SteamAccessSummary = {
	steamId: string;
	gameCount: number;
	/** Null when no read included the friend list. */
	friendCount: number | null;
	syncedAt: number;
};

/** Access to the own Steam account: the `steamLoginSecure` value, or a Web API key. */
export type SteamAccessCredential = { sessionKey: string } | { apiKey: string };

export type SteamAccessReadResponse = {
	/** The Steam account read; linked to the player by this read when `linked`. */
	steamId: string;
	linked: boolean;
	access: SteamAccessSummary;
	/** Whether this read could include the Steam family, and whether there is one. */
	familyRead: 'found' | 'none' | 'unavailable';
	family: SteamFamilyResponse | null;
	/**
	 * Games of friends Steam showed to this access; the server does not keep them. Null when this
	 * read could not include the friend list.
	 */
	friendLibraries: FriendLibraryRead[] | null;
};

/** One friend's games as Steam showed them to the player's access. */
export type FriendLibraryRead = {
	steamId: string;
	games: Array<{ appId: number; name: string; playtimeMinutes: number }>;
};

/** A Steam friend as the friend list shows them. */
export type SteamFriendListEntry = {
	steamId: string;
	name: string;
	avatar: string | null;
	isPrivate: boolean;
	qcoopUserId: string | null;
	qcoopUsername: string | null;
};

/** A read with the player's own Steam access when they have no QuickCoop account. */
export type BrowserSteamReadResponse = {
	steamId: string;
	games: GameCard[];
	/** Null when the access could not read the friend list. */
	friends: SteamFriendListEntry[] | null;
	friendLibraries: FriendLibraryRead[] | null;
};

/** A game the player hid from every library of theirs. */
export type HiddenGame = { matchKey: string; name: string; hiddenAt: number };

/** Which of the player's games count: adult games, and the games they hid. */
export type GameVisibilityResponse = { showAdultGames: boolean; hiddenGames: HiddenGame[] };

export type SteamFamilyResponse = {
	source: 'manual' | 'steam_sync';
	enabled: boolean;
	/** Steam's name for the family, when read from Steam. */
	name: string | null;
	/** When the family was last read from Steam (epoch ms). */
	syncedAt: number | null;
	members: SteamProfile[];
	/** The shared library, when read from Steam. */
	apps?: SharedFamilyApp[];
	/** Games the family can lend the player, when read from Steam. */
	games?: GameCard[];
};

/** An extra store account of the player that only adds games to their library. */
export type SecondAccount = {
	id: string;
	store: 'steam' | 'epic';
	accountId: string;
	displayName: string | null;
	/** When its games were last read (epoch ms). */
	lastSyncedAt: number;
	/** Games kept for an Epic account. */
	gamesCount: number | null;
};

/** A friend's second-account games by store, as much as matching needs. */
export type SecondAccountLibraries = Record<
	'steam' | 'epic',
	Array<{ appId: number; name: string }>
>;

export class ApiError extends Error {
	readonly status: number;
	readonly code?: string;

	constructor(message: string, status: number, code?: string) {
		super(message);
		this.name = 'ApiError';
		this.status = status;
		this.code = code;
	}
}

type ErrorPayload = { error?: string; code?: string; params?: ErrorParams };

async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
	const res = await fetch(url, init);
	const data = await res.json().catch(() => ({}));
	if (!res.ok) {
		const body = data as ErrorPayload;
		throw new ApiError(
			translateApiError(
				body.code,
				body.error || m.api_err_request_failed({ status: res.status }),
				body.params
			),
			res.status,
			body.code
		);
	}
	return data as T;
}

async function fetchJsonOrNdjson<T>(
	url: string,
	onProgress?: (progress: LibraryLoadProgress) => void
): Promise<T> {
	const res = await fetch(url);
	if (!res.ok) {
		const data = (await res.json().catch(() => ({}))) as ErrorPayload;
		throw new ApiError(
			translateApiError(
				data.code,
				data.error || m.api_err_request_failed({ status: res.status }),
				data.params
			),
			res.status,
			data.code
		);
	}

	const contentType = res.headers.get('content-type') ?? '';
	if (!contentType.includes('application/x-ndjson') || !res.body) {
		return (await res.json()) as T;
	}

	const reader = res.body.getReader();
	const decoder = new TextDecoder();
	let buffer = '';
	let result: T | undefined;
	let hasResult = false;

	const processLine = (rawLine: string) => {
		const line = rawLine.trim();
		if (!line) return;
		const event = JSON.parse(line) as
			| { type: 'progress'; newGames: number; batchSize: number }
			| { type: 'done'; data: T }
			| { type: 'error'; status?: number; error?: string; code?: string; params?: ErrorParams };

		if (event.type === 'progress') {
			onProgress?.({ newGames: event.newGames, batchSize: event.batchSize });
		} else if (event.type === 'done') {
			result = event.data;
			hasResult = true;
		} else if (event.type === 'error') {
			const status = event.status ?? 502;
			throw new ApiError(
				translateApiError(
					event.code,
					event.error || m.api_err_request_failed({ status }),
					event.params
				),
				status,
				event.code
			);
		}
	};

	while (true) {
		const { done, value } = await reader.read();
		if (done) break;
		buffer += decoder.decode(value, { stream: true });
		let newlineIdx = buffer.indexOf('\n');
		while (newlineIdx !== -1) {
			const line = buffer.slice(0, newlineIdx);
			buffer = buffer.slice(newlineIdx + 1);
			processLine(line);
			newlineIdx = buffer.indexOf('\n');
		}
	}

	buffer += decoder.decode();
	if (buffer.trim()) {
		processLine(buffer);
	}

	if (!hasResult) {
		throw new ApiError(m.api_err_incomplete_stream(), 502);
	}
	return result as T;
}

export const apiClient = {
	getMe: () =>
		fetchJson<{
			user: AuthUser | null;
			accounts: { steamId: string | null; epicAccountId: string | null } & {
				epicDisplayName?: string | null;
				epicLastSyncedAt?: number | null;
				epicNeedsResync?: boolean;
			};
			playerSpecs: PlayerSystemSpecs | null;
			preferredCurrency: SteamCurrency | null;
			pendingGuest?: PendingGuestConnections;
		}>('/api/me'),

	setPreferredCurrency: (preferredCurrency: SteamCurrency | null) =>
		fetchJson<{ preferredCurrency: SteamCurrency | null }>('/api/me/preferred-currency', {
			method: 'PUT',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ preferredCurrency })
		}),

	/** An app absent from `prices` could not be read now; null means no price in that store. */
	steamPrices: (currency: SteamCurrency, appIds: number[]) =>
		fetchJson<{ currency: SteamCurrency; prices: Record<string, GamePrice | null> }>(
			`/api/steam/prices?currency=${currency}&appids=${appIds.join(',')}`
		),

	discardGuestConnections: () =>
		fetchJson<{ discarded: boolean }>('/api/auth/discard-guest', { method: 'POST' }),

	saveSpecs: (specs: PlayerSystemSpecs) =>
		fetchJson<{ saved: boolean }>('/api/me/specs', {
			method: 'PATCH',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify(specs)
		}),

	steamLink: (steamId: string) =>
		fetchJson<{ linked: boolean; steamId?: string }>('/api/steam/link', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ steamId })
		}),

	steamDisconnect: () =>
		fetchJson<{ success: boolean }>('/api/steam/disconnect', { method: 'POST' }),

	steamLibrary: (
		steamId: string,
		opts?: {
			enrich?: boolean;
			onProgress?: (progress: LibraryLoadProgress) => void;
		}
	) => {
		const params = new URLSearchParams({ steamId });
		if (opts?.enrich === false) params.set('enrich', 'false');
		if (opts?.onProgress && opts.enrich !== false) params.set('stream', '1');
		return fetchJsonOrNdjson<{ steamId: string; isPrivate: boolean; games: GameCard[] }>(
			`/api/steam/library?${params}`,
			opts?.onProgress
		);
	},

	steamFriends: (steamId: string) =>
		fetchJson<{ friends: SteamFriendListEntry[]; isPrivate: boolean }>(
			`/api/steam/friends?steamId=${encodeURIComponent(steamId)}`
		),

	steamRequirements: (appId: number, searchName?: string) => {
		const params = new URLSearchParams({ appId: String(appId) });
		if (searchName) params.set('searchName', searchName);
		return fetchJson<{ appId: number; requirements: ParsedRequirements }>(
			`/api/steam/requirements?${params}`
		);
	},

	steamSearch: (term: string, limit = 6) =>
		fetchJson<{
			results: Array<{ appId: number; name: string; imageUrl: string; tags: string[] }>;
		}>(`/api/steam/search?term=${encodeURIComponent(term)}&limit=${limit}`),

	epicSync: (authorizationCode: string) =>
		fetchJson<{
			success: boolean;
			accountId: string;
			displayName: string | null;
			gamesCount: number;
			friendsCount: number;
			friendsSynced: boolean;
			lastSyncedAt: number;
		}>('/api/epic/sync', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ authorizationCode })
		}),

	epicMigrateSession: () =>
		fetchJson<{ migrated: boolean; accountId?: string; lastSyncedAt?: number }>(
			'/api/epic/auth/migrate',
			{
				method: 'POST'
			}
		),

	epicDisconnect: () =>
		fetchJson<{ success: boolean }>('/api/epic/auth/disconnect', { method: 'POST' }),

	epicLibrary: (opts?: { onProgress?: (progress: LibraryLoadProgress) => void }) => {
		const url = opts?.onProgress ? '/api/epic/library?stream=1' : '/api/epic/library';
		return fetchJsonOrNdjson<{
			accountId: string | null;
			synced: boolean;
			lastSyncedAt: number | null;
			gamesCount: number;
			games: GameCard[];
		}>(url, opts?.onProgress);
	},

	epicFriends: () =>
		fetchJson<{
			accountId: string | null;
			synced: boolean;
			friendsSynced: boolean;
			lastSyncedAt: number | null;
			friends: Array<{
				accountId: string;
				displayName: string;
				qcoopUserId: string | null;
				qcoopUsername: string | null;
			}>;
		}>('/api/epic/friends'),

	steamFamily: () => fetchJson<{ family: SteamFamilyResponse | null }>('/api/steam/family'),

	saveSteamFamily: (memberSteamIds: string[]) =>
		fetchJson<{ family: SteamFamilyResponse }>('/api/steam/family', {
			method: 'PUT',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ memberSteamIds })
		}),

	setSteamFamilyEnabled: (enabled: boolean) =>
		fetchJson<{ enabled: boolean }>('/api/steam/family', {
			method: 'PATCH',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ enabled })
		}),

	deleteSteamFamily: () =>
		fetchJson<{ success: boolean }>('/api/steam/family', { method: 'DELETE' }),

	steamAccess: () =>
		fetchJson<{
			access: SteamAccessSummary | null;
			/** The linked Steam account's current name and avatar; null when Steam does not answer. */
			profile: { name: string; avatar: string | null } | null;
		}>('/api/steam/access'),

	/** Reads the own Steam account with access the player pastes; it is used for this request only. */
	readSteamAccess: (credential: SteamAccessCredential) =>
		fetchJson<SteamAccessReadResponse>('/api/steam/access', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify(credential)
		}),

	/**
	 * Reads the Steam account this browser signed in to with access the player pastes, for a player
	 * without a QuickCoop account. The server keeps nothing; the credential is used for this request
	 * only.
	 */
	readSteamAccessInBrowser: (credential: SteamAccessCredential) =>
		fetchJson<BrowserSteamReadResponse>('/api/steam/access/browser', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify(credential)
		}),

	deleteSteamAccess: () =>
		fetchJson<{ success: boolean }>('/api/steam/access', { method: 'DELETE' }),

	gameVisibility: () => fetchJson<GameVisibilityResponse>('/api/me/game-visibility'),

	setShowAdultGames: (showAdultGames: boolean) =>
		fetchJson<GameVisibilityResponse>('/api/me/game-visibility', {
			method: 'PATCH',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ showAdultGames })
		}),

	hideGame: (name: string) =>
		fetchJson<GameVisibilityResponse>('/api/me/hidden-games', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ name })
		}),

	showHiddenGame: (matchKey: string) =>
		fetchJson<GameVisibilityResponse>(`/api/me/hidden-games/${encodeURIComponent(matchKey)}`, {
			method: 'DELETE'
		}),

	secondAccounts: () => fetchJson<{ accounts: SecondAccount[] }>('/api/secondary-accounts'),

	removeSecondAccount: (id: string) =>
		fetchJson<{ removed: boolean }>(`/api/secondary-accounts/${encodeURIComponent(id)}`, {
			method: 'DELETE'
		}),

	addEpicSecondAccount: (authorizationCode: string) =>
		fetchJson<{ account: SecondAccount; gamesCount: number }>('/api/secondary-accounts/epic', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ authorizationCode })
		}),

	secondEpicLibrary: (
		id: string,
		opts?: { onProgress?: (progress: LibraryLoadProgress) => void }
	) =>
		fetchJsonOrNdjson<{ games: GameCard[] }>(
			`/api/secondary-accounts/${encodeURIComponent(id)}/library${opts?.onProgress ? '?stream=1' : ''}`,
			opts?.onProgress
		),

	friendSecondAccounts: (userId: string) =>
		fetchJson<SecondAccountLibraries>(`/api/secondary-accounts/of/${encodeURIComponent(userId)}`),

	resolveSteamAccount: (query: string) =>
		fetchJson<{ profile: SteamProfile | null }>(
			`/api/steam/family/resolve?q=${encodeURIComponent(query)}`
		),

	friendSteamFamily: (userId: string) =>
		fetchJson<{ memberSteamIds: string[] | null; apps?: SharedFamilyApp[] }>(
			`/api/steam/family/of/${encodeURIComponent(userId)}`
		),

	epicFriendLibrary: (userId: string) =>
		fetchJson<{ userId: string; games: Array<{ appId: number; name: string }> }>(
			`/api/epic/friend-library/${encodeURIComponent(userId)}`
		),

	gamePassCatalog: () => fetchJson<{ games: GameCard[] }>('/api/gamepass'),

	trendingGames: () =>
		fetchJson<{ source: string; updatedAt: string; games: TrendingGame[]; cached: boolean }>(
			'/api/trending'
		),

	catalogRecommendations: (tags: string[]) =>
		fetchJson<{ candidates: RecommendedGame[] }>(
			`/api/catalog/recommendations?tags=${encodeURIComponent(tags.join(','))}`
		)
};
