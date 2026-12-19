import {
	hc,
	type ClientResponse,
	type InferRequestType,
	type InferResponseType
} from 'hono/client';
import * as m from '$lib/paraglide/messages.js';
import type { SteamCurrency } from './domain/currency';
import { translateApiError, type ErrorParams } from './api-errors';
import type { AppType } from './server/api';
import type { GameCard, PlayerSystemSpecs } from './types';

const rpc = hc<AppType>('/');

export type LibraryLoadProgress = {
	newGames: number;
	batchSize: number;
};

export type PendingGuestConnections = InferResponseType<
	typeof rpc.api.me.$get,
	200
>['pendingGuest'];

export type SteamProfile = NonNullable<
	InferResponseType<typeof rpc.api.steam.family.resolve.$get, 200>['profile']
>;

export type SteamFamilyResponse = InferResponseType<
	typeof rpc.api.steam.family.$put,
	200
>['family'];

export type SharedFamilyApp = NonNullable<SteamFamilyResponse['apps']>[number];

export type SteamAccessCredential = InferRequestType<typeof rpc.api.steam.access.$post>['json'];

export type SteamAccessReadResponse = InferResponseType<typeof rpc.api.steam.access.$post, 200>;

export type SteamAccessSummary = SteamAccessReadResponse['access'];

export type FriendLibraryRead = NonNullable<SteamAccessReadResponse['friendLibraries']>[number];

export type BrowserSteamReadResponse = InferResponseType<
	typeof rpc.api.steam.access.browser.$post,
	200
>;

export type SteamFriendListEntry = NonNullable<BrowserSteamReadResponse['friends']>[number];

export type GameVisibilityResponse = InferResponseType<
	(typeof rpc.api.me)['game-visibility']['$get'],
	200
>;

export type HiddenGame = GameVisibilityResponse['hiddenGames'][number];

export type SecondAccount = InferResponseType<
	(typeof rpc.api)['secondary-accounts']['$get'],
	200
>['accounts'][number];

export type SecondAccountLibraries = InferResponseType<
	(typeof rpc.api)['secondary-accounts']['of'][':userId']['$get'],
	200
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

function toApiError(status: number, body: ErrorPayload): ApiError {
	return new ApiError(
		translateApiError(body.code, body.error || m.api_err_request_failed({ status }), body.params),
		status,
		body.code
	);
}

type OkJson<T> =
	T extends ClientResponse<infer O, infer S, 'json'> ? (200 extends S ? O : never) : never;

async function unwrap<TRes extends ClientResponse<unknown>>(
	resPromise: Promise<TRes>
): Promise<OkJson<TRes>> {
	const res = await resPromise;
	if (!res.ok) {
		const body = (await res.json().catch(() => ({}))) as ErrorPayload;
		throw toApiError(res.status, body);
	}
	return (await res.json()) as OkJson<TRes>;
}

async function fetchJsonOrNdjson<T>(
	url: string,
	onProgress?: (progress: LibraryLoadProgress) => void
): Promise<T> {
	const res = await fetch(url);
	if (!res.ok) {
		const body = (await res.json().catch(() => ({}))) as ErrorPayload;
		throw toApiError(res.status, body);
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
			| ({ type: 'error'; status?: number } & ErrorPayload);

		if (event.type === 'progress') {
			onProgress?.({ newGames: event.newGames, batchSize: event.batchSize });
		} else if (event.type === 'done') {
			result = event.data;
			hasResult = true;
		} else if (event.type === 'error') {
			throw toApiError(event.status ?? 502, event);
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
	if (buffer.trim()) processLine(buffer);

	if (!hasResult) throw new ApiError(m.api_err_incomplete_stream(), 502);
	return result as T;
}

const api = rpc.api;

export const apiClient = {
	getMe: () => unwrap(api.me.$get()),

	setPreferredCurrency: (preferredCurrency: SteamCurrency | null) =>
		unwrap(api.me['preferred-currency'].$put({ json: { preferredCurrency } })),

	/** An app absent from `prices` could not be read now; null means no price in that store. */
	steamPrices: (currency: SteamCurrency, appIds: number[]) =>
		unwrap(api.steam.prices.$get({ query: { currency, appids: appIds.join(',') } })),

	discardGuestConnections: () => unwrap(api.auth['discard-guest'].$post()),

	saveSpecs: (specs: PlayerSystemSpecs) =>
		unwrap(
			api.me.specs.$patch(
				{},
				{
					init: {
						headers: { 'Content-Type': 'application/json' },
						body: JSON.stringify(specs)
					}
				}
			)
		),

	steamLink: (steamId: string) => unwrap(api.steam.link.$post({ json: { steamId } })),

	steamDisconnect: () => unwrap(api.steam.disconnect.$post()),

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

	steamFriends: (steamId: string) => unwrap(api.steam.friends.$get({ query: { steamId } })),

	steamRequirements: (appId: number, searchName?: string) =>
		unwrap(
			api.steam.requirements.$get({
				query: { appId: String(appId), ...(searchName ? { searchName } : {}) }
			})
		),

	steamSearch: (term: string, limit = 6) =>
		unwrap(api.steam.search.$get({ query: { term, limit: String(limit) } })),

	epicSync: (authorizationCode: string) =>
		unwrap(api.epic.sync.$post({ json: { authorizationCode } })),

	epicMigrateSession: () => unwrap(api.epic.auth.migrate.$post()),

	epicDisconnect: () => unwrap(api.epic.auth.disconnect.$post()),

	epicLibrary: (opts?: { onProgress?: (progress: LibraryLoadProgress) => void }) =>
		fetchJsonOrNdjson<{
			accountId: string | null;
			synced: boolean;
			lastSyncedAt: number | null;
			gamesCount: number;
			games: GameCard[];
		}>(opts?.onProgress ? '/api/epic/library?stream=1' : '/api/epic/library', opts?.onProgress),

	epicFriends: () => unwrap(api.epic.friends.$get()),

	steamFamily: () => unwrap(api.steam.family.$get()),

	saveSteamFamily: (memberSteamIds: string[]) =>
		unwrap(api.steam.family.$put({ json: { memberSteamIds } })),

	setSteamFamilyEnabled: (enabled: boolean) =>
		unwrap(api.steam.family.$patch({ json: { enabled } })),

	deleteSteamFamily: () => unwrap(api.steam.family.$delete()),

	steamAccess: () => unwrap(api.steam.access.$get()),

	/** Reads the own Steam account with access the player pastes; it is used for this request only. */
	readSteamAccess: (credential: SteamAccessCredential) =>
		unwrap(api.steam.access.$post({ json: credential })),

	/**
	 * Reads the Steam account this browser signed in to with access the player pastes, for a player
	 * without a QuickCoop account. The server keeps nothing; the credential is used for this request
	 * only.
	 */
	readSteamAccessInBrowser: (credential: SteamAccessCredential) =>
		unwrap(api.steam.access.browser.$post({ json: credential })),

	deleteSteamAccess: () => unwrap(api.steam.access.$delete()),

	gameVisibility: () => unwrap(api.me['game-visibility'].$get()),

	setShowAdultGames: (showAdultGames: boolean) =>
		unwrap(api.me['game-visibility'].$patch({ json: { showAdultGames } })),

	hideGame: (name: string) => unwrap(api.me['hidden-games'].$post({ json: { name } })),

	showHiddenGame: (matchKey: string) =>
		unwrap(
			api.me['hidden-games'][':matchKey'].$delete({
				param: { matchKey: encodeURIComponent(matchKey) }
			})
		),

	secondAccounts: () => unwrap(api['secondary-accounts'].$get()),

	removeSecondAccount: (id: string) =>
		unwrap(api['secondary-accounts'][':id'].$delete({ param: { id: encodeURIComponent(id) } })),

	addEpicSecondAccount: (authorizationCode: string) =>
		unwrap(api['secondary-accounts'].epic.$post({ json: { authorizationCode } })),

	secondEpicLibrary: (
		id: string,
		opts?: { onProgress?: (progress: LibraryLoadProgress) => void }
	) =>
		fetchJsonOrNdjson<{ games: GameCard[] }>(
			`/api/secondary-accounts/${encodeURIComponent(id)}/library${opts?.onProgress ? '?stream=1' : ''}`,
			opts?.onProgress
		),

	friendSecondAccounts: (userId: string) =>
		unwrap(
			api['secondary-accounts'].of[':userId'].$get({
				param: { userId: encodeURIComponent(userId) }
			})
		),

	resolveSteamAccount: (query: string) =>
		unwrap(api.steam.family.resolve.$get({ query: { q: query } })),

	friendSteamFamily: (userId: string) =>
		unwrap(api.steam.family.of[':userId'].$get({ param: { userId: encodeURIComponent(userId) } })),

	epicFriendLibrary: (userId: string) =>
		unwrap(
			api.epic['friend-library'][':userId'].$get({ param: { userId: encodeURIComponent(userId) } })
		),

	gamePassCatalog: () => unwrap(api.gamepass.$get()),

	trendingGames: () => unwrap(api.trending.$get()),

	catalogRecommendations: (tags: string[]) =>
		unwrap(api.catalog.recommendations.$get({ query: { tags: tags.join(',') } }))
};
