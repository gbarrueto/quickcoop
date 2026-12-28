import {
	hc,
	type ClientResponse,
	type InferRequestType,
	type InferResponseType
} from 'hono/client';
import * as m from '$lib/paraglide/messages.js';
import { translateApiError, type ErrorParams } from './api-errors';
import type { AppType } from './server/api';
import type { GameCard } from './types';

const rpc = hc<AppType>('/');
export const api = rpc.api;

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

type BrowserSteamReadResponse = InferResponseType<typeof rpc.api.steam.access.browser.$post, 200>;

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

export async function unwrap<TRes extends ClientResponse<unknown>>(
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

export function steamLibrary(
	steamId: string,
	opts?: { enrich?: boolean; onProgress?: (progress: LibraryLoadProgress) => void }
) {
	const params = new URLSearchParams({ steamId });
	if (opts?.enrich === false) params.set('enrich', 'false');
	if (opts?.onProgress && opts.enrich !== false) params.set('stream', '1');
	return fetchJsonOrNdjson<{
		steamId: string;
		isPrivate: boolean;
		/** When the games come from a read saved with the owner's own access, because Steam hides them. */
		savedAt: number | null;
		/** Lent by the account's Steam family, without their owner; missing in older cached reads. */
		borrowed?: GameCard[];
		games: GameCard[];
	}>(`/api/steam/library?${params}`, opts?.onProgress);
}

export function epicLibrary(opts?: { onProgress?: (progress: LibraryLoadProgress) => void }) {
	return fetchJsonOrNdjson<{
		accountId: string | null;
		synced: boolean;
		lastSyncedAt: number | null;
		gamesCount: number;
		games: GameCard[];
	}>(opts?.onProgress ? '/api/epic/library?stream=1' : '/api/epic/library', opts?.onProgress);
}
