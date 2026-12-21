import type { ServerDeps } from '../deps';
import type { SteamAccessGame, SteamAccessRead } from '../db/steam-access';
import type { SharedFamilyApp, SteamFamilySync } from '../db/steam-family';
import { DomainError } from '../errors';
import { callSteamApi, requestSteamOwnedGames } from './steam';
import { isSteamId64, mapWithConcurrency } from './utils';

const FETCH_TIMEOUT_MS = 15_000;
/** `efriendrelationship` of an accepted friend. */
const STEAM_RELATIONSHIP_FRIEND = 3;
const FRIEND_READ_CONCURRENCY = 8;
const MAX_FRIEND_LIBRARIES = 300;

/**
 * The Steam web token inside what the user pasted: the value of Steam's `steamLoginSecure` cookie
 * (`<steamid>||<token>`, URL-encoded or not) or the token alone. Null when it holds no token.
 */
export function webTokenFromPaste(value: string): string | null {
	let text = value.trim().replace(/^steamLoginSecure=/, '');
	try {
		text = decodeURIComponent(text);
	} catch {
		// Not URL-encoded.
	}
	const token = text.split('||').at(-1)?.trim() ?? '';
	return token.split('.').length === 3 ? token : null;
}

/**
 * The SteamID64 a Steam web token was issued to and when it expires (ms, null when it does not say),
 * read from its payload without verifying its signature. Null when the payload names no account.
 */
export function webTokenClaims(
	token: string
): { steamId: string; expiresAt: number | null } | null {
	const parts = token.split('.');
	if (parts.length !== 3) return null;
	try {
		const payload: unknown = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
		const { sub, exp } = payload as { sub?: unknown; exp?: unknown };
		if (typeof sub !== 'string' || !isSteamId64(sub)) return null;
		return { steamId: sub, expiresAt: typeof exp === 'number' ? exp * 1000 : null };
	} catch {
		return null;
	}
}

function sessionRejected(): DomainError {
	return new DomainError(
		400,
		'steam_session_rejected',
		'Steam did not accept that session. It may be signed out. Sign in to Steam, copy steamLoginSecure again and retry.'
	);
}

type FriendsListResponse = {
	response?: {
		friendslist?: {
			friends?: Array<{ ulfriendid?: string | number; efriendrelationship?: number }>;
		};
	};
};

async function readFriendIds(deps: ServerDeps, token: string): Promise<string[] | null> {
	const data = await callSteamApi<FriendsListResponse>(
		deps,
		'IFriendsListService/GetFriendsList/v1',
		{},
		{ auth: { kind: 'token', token }, onUnauthorized: 'null', timeoutMs: FETCH_TIMEOUT_MS }
	);
	if (!data) return null;
	// Steam leaves out `friends` (and may leave out `friendslist`) when the list is empty.
	return (data.response?.friendslist?.friends ?? [])
		.filter((f) => f.efriendrelationship === STEAM_RELATIONSHIP_FRIEND)
		.map((f) => String(f.ulfriendid ?? ''))
		.filter(isSteamId64);
}

/**
 * Reads the games and friend list of `steamId` with its owner's Steam web token.
 * Returns null for `friendSteamIds` when Steam does not answer the friend list.
 */
export async function readOwnSteamAccount(
	deps: ServerDeps,
	token: string,
	steamId: string
): Promise<SteamAccessRead> {
	const [owned, friendSteamIds] = await Promise.all([
		requestSteamOwnedGames(deps, steamId, {
			auth: { kind: 'token', token },
			onUnauthorized: 'null',
			timeoutMs: FETCH_TIMEOUT_MS
		}),
		readFriendIds(deps, token).catch(() => null)
	]);
	if (!owned) throw sessionRejected();
	const list = owned.games;
	if (!list && owned.game_count === undefined) {
		throw new DomainError(
			400,
			'steam_token_no_games',
			'Steam did not share your games. Copy the key again and retry.'
		);
	}
	return { games: toAccessGames(list), friendSteamIds };
}

/** A friend's games as Steam shows them to the user who gave access. */
export type FriendLibraryRead = { steamId: string; games: SteamAccessGame[] };

function toAccessGames(
	list?: Array<{ appid?: number; name?: string; playtime_forever?: number }>
): SteamAccessGame[] {
	const games: SteamAccessGame[] = [];
	for (const game of list ?? []) {
		if (!game.appid || game.appid <= 0) continue;
		games.push({
			appId: game.appid,
			name: game.name?.trim() || null,
			playtimeMinutes: game.playtime_forever ?? 0
		});
	}
	return games;
}

/**
 * Reads friends' games with the user's Steam web token, skipping friends whose read fails or returns none.
 */
export async function readFriendLibraries(
	deps: ServerDeps,
	token: string,
	friendSteamIds: string[]
): Promise<FriendLibraryRead[]> {
	const results = await mapWithConcurrency(
		friendSteamIds.slice(0, MAX_FRIEND_LIBRARIES),
		FRIEND_READ_CONCURRENCY,
		async (steamId) => {
			try {
				const owned = await requestSteamOwnedGames(deps, steamId, {
					auth: { kind: 'token', token },
					onUnauthorized: 'null',
					timeoutMs: FETCH_TIMEOUT_MS
				});
				const games = toAccessGames(owned?.games);
				return games.length > 0 ? { steamId, games } : null;
			} catch {
				return null;
			}
		}
	);
	return results.filter((entry): entry is FriendLibraryRead => entry !== null);
}

type FamilyGroupResponse = {
	response?: {
		family_groupid?: string | number;
		is_not_member_of_any_group?: boolean;
		family_group?: {
			name?: string;
			members?: Array<{ steamid?: string | number }>;
		};
	};
};

type SharedLibraryResponse = {
	response?: {
		apps?: Array<{
			appid?: number;
			name?: string;
			owner_steamids?: Array<string | number>;
			/** Zero when Family Sharing can lend the game; any other value is a reason it can't. */
			exclude_reason?: number;
		}>;
	};
};

async function callFamilyApi<T>(
	deps: ServerDeps,
	method: string,
	token: string,
	params: Record<string, string>
): Promise<T> {
	const data = await callSteamApi<T>(deps, `IFamilyGroupsService/${method}/v1`, params, {
		auth: { kind: 'token', token },
		onUnauthorized: 'null',
		timeoutMs: FETCH_TIMEOUT_MS
	});
	if (!data) throw sessionRejected();
	return data;
}

/** The token owner's Steam family with its shared library, or null when they are in none. */
export async function fetchSteamFamilyWithToken(
	deps: ServerDeps,
	token: string
): Promise<SteamFamilySync | null> {
	const group = await callFamilyApi<FamilyGroupResponse>(deps, 'GetFamilyGroupForUser', token, {
		include_family_group_response: 'true'
	});
	const info = group.response;
	const groupId = info?.family_groupid == null ? '' : String(info.family_groupid);
	if (!info || info.is_not_member_of_any_group || !groupId || groupId === '0') return null;

	const library = await callFamilyApi<SharedLibraryResponse>(deps, 'GetSharedLibraryApps', token, {
		family_groupid: groupId,
		include_own: 'true',
		include_excluded: 'true',
		include_free: 'true',
		include_non_games: 'false'
	});

	const apps: SharedFamilyApp[] = [];
	for (const app of library.response?.apps ?? []) {
		if (!app.appid || app.appid <= 0) continue;
		apps.push({
			appId: app.appid,
			name: app.name?.trim() || null,
			ownerSteamIds: (app.owner_steamids ?? []).map(String).filter(isSteamId64),
			shareable: !app.exclude_reason
		});
	}

	return {
		name: info.family_group?.name?.trim() || null,
		memberSteamIds: (info.family_group?.members ?? [])
			.map((m) => String(m.steamid ?? ''))
			.filter(isSteamId64),
		apps
	};
}
