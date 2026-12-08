import type {
	AuthUser,
	ConnectedAccounts,
	GameCard,
	ParsedRequirements,
	PlayerSystemSpecs,
	RecommendedGame,
	TrendingGame
} from './types';

export type PendingGuestConnections = {
	steamId: string | null;
	epic: { accountId: string; displayName: string | null } | null;
};

export class ApiError extends Error {
	readonly status: number;

	constructor(message: string, status: number) {
		super(message);
		this.name = 'ApiError';
		this.status = status;
	}
}

async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
	const res = await fetch(url, init);
	const data = await res.json().catch(() => ({}));
	if (!res.ok) {
		throw new ApiError(
			(data as { error?: string }).error || `Request failed (${res.status})`,
			res.status
		);
	}
	return data as T;
}

export const apiClient = {
	getMe: () =>
		fetchJson<{
			user: AuthUser | null;
			accounts: Pick<ConnectedAccounts, 'steamId' | 'epicAccountId'>;
			playerSpecs: PlayerSystemSpecs | null;
			pendingGuest?: PendingGuestConnections;
		}>('/api/me'),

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

	steamLibrary: (steamId: string, opts?: { enrich?: boolean; includeNsfw?: boolean }) => {
		const params = new URLSearchParams({ steamId });
		if (opts?.enrich === false) params.set('enrich', 'false');
		if (opts?.includeNsfw) params.set('includeNsfw', 'true');
		return fetchJson<{ steamId: string; isPrivate: boolean; games: GameCard[] }>(
			`/api/steam/library?${params}`
		);
	},

	steamFriends: (steamId: string) =>
		fetchJson<{
			friends: Array<{ steamId: string; name: string; avatar: string | null; isPrivate: boolean }>;
			isPrivate: boolean;
		}>(`/api/steam/friends?steamId=${encodeURIComponent(steamId)}`),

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

	epicTokenExchange: (authorizationCode: string) =>
		fetchJson<{ success: boolean; accountId: string; displayName: string | null }>(
			'/api/epic/auth/token-exchange',
			{
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ authorizationCode })
			}
		),

	epicMigrateSession: () =>
		fetchJson<{ migrated: boolean; accountId?: string }>('/api/epic/auth/migrate', {
			method: 'POST'
		}),

	epicDisconnect: () =>
		fetchJson<{ success: boolean }>('/api/epic/auth/disconnect', { method: 'POST' }),

	epicLibrary: () =>
		fetchJson<{ accountId: string; gamesCount: number; games: GameCard[] }>('/api/epic/library'),

	epicFriends: () =>
		fetchJson<{
			accountId: string;
			friends: Array<{
				accountId: string;
				displayName: string;
				qcoopUserId: string | null;
				qcoopUsername: string | null;
			}>;
		}>('/api/epic/friends'),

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
