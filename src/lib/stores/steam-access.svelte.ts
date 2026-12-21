import { browser } from '$app/environment';
import {
	ApiError,
	api,
	unwrap,
	type SteamAccessCredential,
	type SteamAccessReadResponse,
	type SteamAccessSummary,
	type SteamAccessVia
} from '$lib/api-client';
import { errorMessage } from '$lib/api-errors';
import {
	clearSteamReads,
	saveSteamRead,
	savedSteamRead,
	steamReader,
	type SavedSteamRead
} from '$lib/steam-read-cache';
import { readSteamSessionWithConnector, type ConnectorSessionFailure } from '$lib/qcoop-connector';
import * as m from '$lib/paraglide/messages.js';
import { queryClient, reactiveQuery } from '$lib/query-client.svelte';
import { familyStore } from '$lib/stores/family.svelte';
import { sessionStore } from '$lib/stores/session.svelte';

const CONNECTOR_FAILURES: Record<ConnectorSessionFailure, () => string> = {
	'signed-out': m.store_connector_signed_out,
	'other-account': m.store_connector_other_account,
	failed: m.store_connector_failed
};

/** Messages for read errors about the Steam session QCoop Connector found, by API error code. */
const CONNECTOR_READ_ERRORS: Record<string, () => string> = {
	steam_session_rejected: m.store_connector_session_rejected,
	access_session_expired: m.store_connector_session_expired,
	steam_token_no_games: m.store_connector_no_games,
	access_unconfirmed: m.store_connector_unconfirmed
};

/**
 * How much of the player's Steam account QuickCoop can read: nothing linked, only what Steam shows
 * in public, or what their own session or Web API key showed at the last read.
 */
export type SteamAccessLevel = 'none' | 'public' | SteamAccessVia;

/** The name of a level of a linked Steam account; 'none' has no name and reads as public. */
export function steamAccessLevelLabel(level: SteamAccessLevel): string {
	if (level === 'session') return m.account_level_session();
	if (level === 'apiKey') return m.account_level_apikey();
	return m.account_level_public();
}

type AccessData = {
	access: SteamAccessSummary | null;
	profile: { name: string; avatar: string | null } | null;
};

export type SteamAccessReadResult =
	| {
			ok: true;
			familyRead: SteamAccessReadResponse['familyRead'] | null;
			friendsRead: number | null;
	  }
	| { ok: false; error: string }
	| { ok: false; confirm: SteamAccountToConfirm };

/** The Steam account a session would link, shown to the player before it is linked. */
export type SteamAccountToConfirm = {
	steamId: string;
	name: string;
	avatar: string | null;
	credential: { sessionKey: string };
};

const steamAccessKey = (userId: string | null, steamId: string) =>
	['me', 'steam-access', userId ?? 'guest', steamId] as const;

const accessQuery = reactiveQuery<AccessData>(() => {
	const userId = sessionStore.user?.id ?? null;
	const steamId = sessionStore.steamId;
	return {
		queryKey: steamAccessKey(userId, steamId ?? ''),
		queryFn: async () => {
			if (!userId) {
				const reader = steamReader(null, steamId);
				const saved = reader ? await savedSteamRead(reader) : null;
				return {
					access: saved ? browserSummary(steamId ?? '', saved) : null,
					profile: null
				};
			}
			return unwrap(api.steam.access.$get());
		},
		enabled: browser && Boolean(steamId)
	};
});

export const steamAccess = {
	get access(): SteamAccessSummary | null {
		return sessionStore.steamId ? (accessQuery.current.data?.access ?? null) : null;
	},
	get profile(): { name: string; avatar: string | null } | null {
		return sessionStore.user && sessionStore.steamId
			? (accessQuery.current.data?.profile ?? null)
			: null;
	},
	get level(): SteamAccessLevel {
		if (!sessionStore.steamId) return 'none';
		return this.access?.via ?? 'public';
	},
	get loading(): boolean {
		return Boolean(sessionStore.steamId && accessQuery.current.isLoading);
	},
	get loadError(): { message: string; updatedAt: number } | null {
		const load = accessQuery.current;
		if (!sessionStore.steamId || !load.error) return null;
		return {
			message: errorMessage(load.error, m.store_err_access_load()),
			updatedAt: load.errorUpdatedAt
		};
	}
};

/**
 * Reads the own games, friends and, with a session key or connector, the Steam family. When the
 * read would link a Steam account and `confirmed` is false, returns that account instead.
 */
export async function readSteamAccess(
	input: SteamAccessCredential | 'connector',
	confirmed = false
): Promise<SteamAccessReadResult> {
	let credential: SteamAccessCredential;
	if (input === 'connector') {
		const session = await readSteamSessionWithConnector(sessionStore.steamId);
		if (!session.ok) return { ok: false, error: CONNECTOR_FAILURES[session.reason]() };
		credential = { sessionKey: session.sessionKey };
	} else {
		credential = input;
	}
	const via: SteamAccessVia = 'apiKey' in credential ? 'apiKey' : 'session';

	const userId = sessionStore.user?.id ?? null;
	try {
		if (!userId) {
			const res = await unwrap(api.steam.access.browser.$post({ json: credential }));
			const readAt = Date.now();
			const read = {
				via,
				games: res.games,
				friends: res.friends,
				friendLibraries: res.friendLibraries ?? []
			};
			try {
				await saveSteamRead(steamReader(null, res.steamId)!, read, readAt);
			} catch {
				throw new Error(m.store_err_access_no_storage());
			}
			if (sessionStore.user?.id) return { ok: true, familyRead: null, friendsRead: null };
			queryClient.setQueryData<AccessData>(steamAccessKey(null, res.steamId), {
				access: browserSummary(res.steamId, {
					readAt,
					via,
					games: read.games,
					friends: read.friends
				}),
				profile: null
			});
			void queryClient.invalidateQueries({ queryKey: ['steam'] });
			return {
				ok: true,
				familyRead: null,
				friendsRead: res.friendLibraries ? res.friendLibraries.length : null
			};
		}

		if (!confirmed && !sessionStore.steamId && 'sessionKey' in credential) {
			const account = await unwrap(api.steam.access.account.$post({ json: credential }));
			return { ok: false, confirm: { ...account, credential } };
		}

		const res = await unwrap(api.steam.access.$post({ json: credential }));
		if (sessionStore.user?.id !== userId) {
			return { ok: true, familyRead: null, friendsRead: null };
		}
		if (res.linked) sessionStore.setSteamId(res.steamId);
		const key = steamAccessKey(userId, res.steamId);
		queryClient.setQueryData<AccessData>(key, (prev) => ({
			access: res.access,
			profile: prev?.profile ?? null
		}));
		if (res.linked) void queryClient.invalidateQueries({ queryKey: key });
		if (res.familyRead !== 'unavailable') familyStore.applyOwn(res.family);
		let friendsRead: number | null = null;
		const reader = steamReader(userId, null);
		if (reader && res.friendLibraries !== null) {
			try {
				await saveSteamRead(reader, {
					via,
					games: null,
					friends: null,
					friendLibraries: res.friendLibraries
				});
				friendsRead = res.friendLibraries.length;
			} catch {
				// IndexedDB may be unavailable; the rest of the read still succeeded.
			}
		}
		void queryClient.invalidateQueries({ queryKey: ['steam'] });
		return { ok: true, familyRead: res.familyRead, friendsRead };
	} catch (err: unknown) {
		const connectorError =
			input === 'connector' && err instanceof ApiError && err.code
				? CONNECTOR_READ_ERRORS[err.code]
				: undefined;
		return { ok: false, error: connectorError?.() ?? errorMessage(err, m.store_err_access_read()) };
	}
}

/** Forgets the saved games and friends, here and in this browser; Steam itself is not changed. */
export async function removeSteamAccess(): Promise<{ ok: true } | { ok: false; error: string }> {
	const userId = sessionStore.user?.id ?? null;
	const steamId = sessionStore.steamId;
	try {
		if (userId) await unwrap(api.steam.access.$delete());
		if (steamId && (sessionStore.user?.id ?? null) === userId) {
			queryClient.setQueryData<AccessData>(steamAccessKey(userId, steamId), (prev) => ({
				access: null,
				profile: prev?.profile ?? null
			}));
		}
		const reader = steamReader(userId, steamId);
		if (reader) await clearSteamReads(reader);
		await queryClient.invalidateQueries({ queryKey: ['steam'] });
		return { ok: true };
	} catch (err: unknown) {
		return { ok: false, error: errorMessage(err, m.store_err_access_remove()) };
	}
}

function browserSummary(
	steamId: string,
	saved: Pick<SavedSteamRead, 'readAt' | 'via' | 'games' | 'friends'>
): NonNullable<SteamAccessSummary> {
	return {
		steamId,
		via: saved.via ?? 'session',
		gameCount: saved.games?.length ?? 0,
		friendCount: saved.friends ? saved.friends.length : null,
		syncedAt: saved.readAt
	};
}
