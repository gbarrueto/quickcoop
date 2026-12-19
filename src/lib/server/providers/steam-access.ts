import type { ServerDeps } from '../deps';
import type { SteamAccessGame, SteamAccessRead } from '../db/steam-access';
import type { SharedFamilyApp, SteamFamilySync } from '../db/steam-family';
import { callSteamApi, STEAM_OWNED_GAMES_PARAMS } from './steam';
import { isSteamId64, mapWithConcurrency } from './utils';

const FETCH_TIMEOUT_MS = 15_000;
/** `efriendrelationship` of an accepted friend. */
const STEAM_RELATIONSHIP_FRIEND = 3;
const FRIEND_READ_CONCURRENCY = 8;
const MAX_FRIEND_LIBRARIES = 300;

type SteamTokenErrorCode =
	| 'steam_token_rejected'
	| 'steam_token_wrong_apikey'
	| 'steam_token_no_games';

/** Steam refused the credential, or it belongs to another account. Safe to show to the user. */
export class SteamTokenError extends Error {
	readonly code: SteamTokenErrorCode;

	constructor(message: string, code: SteamTokenErrorCode = 'steam_token_rejected') {
		super(message);
		this.name = 'SteamTokenError';
		this.code = code;
	}
}

/** Access to a user's own Steam account: their web token, or a Web API key of theirs. */
export type SteamCredential = { kind: 'token'; token: string } | { kind: 'key'; key: string };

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
 * The SteamID64 a Steam web token was issued to, read from its payload without verifying its signature.
 */
export function steamIdFromWebToken(token: string): string | null {
	const parts = token.split('.');
	if (parts.length !== 3) return null;
	try {
		const payload: unknown = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
		const sub = (payload as { sub?: unknown }).sub;
		return typeof sub === 'string' && isSteamId64(sub) ? sub : null;
	} catch {
		return null;
	}
}

/** A Steam Web API key as pasted, or null when it is not one. */
export function apiKeyFromPaste(value: string): string | null {
	const key = value.trim().toUpperCase();
	return /^[0-9A-F]{32}$/.test(key) ? key : null;
}

type OwnedGamesResponse = {
	response?: {
		game_count?: number;
		games?: Array<{ appid?: number; name?: string; playtime_forever?: number }>;
	};
};

type FriendsListResponse = {
	response?: {
		friendslist?: {
			friends?: Array<{ ulfriendid?: string | number; efriendrelationship?: number }>;
		};
	};
};

type FriendListResponse = { friendslist?: { friends?: Array<{ steamid?: string }> } };

async function readFriendIds(
	deps: ServerDeps,
	credential: SteamCredential,
	steamId: string
): Promise<string[] | null> {
	if (credential.kind === 'token') {
		const data = await callSteamApi<FriendsListResponse>(
			deps,
			'IFriendsListService/GetFriendsList/v1',
			{},
			{ auth: credential, onUnauthorized: 'null', timeoutMs: FETCH_TIMEOUT_MS }
		);
		const friends = data?.response?.friendslist?.friends;
		if (!friends) return null;
		return friends
			.filter((f) => f.efriendrelationship === STEAM_RELATIONSHIP_FRIEND)
			.map((f) => String(f.ulfriendid ?? ''))
			.filter(isSteamId64);
	}
	const data = await callSteamApi<FriendListResponse>(
		deps,
		'ISteamUser/GetFriendList/v1',
		{ steamid: steamId, relationship: 'friend' },
		{ auth: credential, onUnauthorized: 'null', timeoutMs: FETCH_TIMEOUT_MS }
	);
	const friends = data?.friendslist?.friends;
	if (!friends) return null;
	return friends.map((f) => f.steamid ?? '').filter(isSteamId64);
}

/**
 * Reads the games and friend list of `steamId` using the owner's credential.
 * Returns null for `friendSteamIds` when the credential cannot read friends.
 */
export async function readOwnSteamAccount(
	deps: ServerDeps,
	credential: SteamCredential,
	steamId: string
): Promise<SteamAccessRead> {
	const [owned, friendSteamIds] = await Promise.all([
		callSteamApi<OwnedGamesResponse>(
			deps,
			'IPlayerService/GetOwnedGames/v1',
			{ steamid: steamId, ...STEAM_OWNED_GAMES_PARAMS },
			{ auth: credential, onUnauthorized: 'null', timeoutMs: FETCH_TIMEOUT_MS }
		),
		readFriendIds(deps, credential, steamId).catch(() => null)
	]);
	if (!owned) {
		throw new SteamTokenError(
			'Steam did not accept that key. Copy it again and retry.',
			'steam_token_rejected'
		);
	}
	const list = owned.response?.games;
	if (!list && owned.response?.game_count === undefined) {
		// A key of another account sees this library only when it is public.
		throw new SteamTokenError(
			credential.kind === 'key'
				? 'Steam did not share your games with that key. Create it while signed in to this Steam account.'
				: 'Steam did not share your games. Copy the key again and retry.',
			credential.kind === 'key' ? 'steam_token_wrong_apikey' : 'steam_token_no_games'
		);
	}
	return { games: toAccessGames(list), friendSteamIds };
}

/** A friend's games as Steam shows them to the user who gave access. */
export type FriendLibraryRead = { steamId: string; games: SteamAccessGame[] };

function toAccessGames(
	list: NonNullable<OwnedGamesResponse['response']>['games']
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
 * Reads friends' games using the owner's credential, skipping friends whose read fails or returns none.
 */
export async function readFriendLibraries(
	deps: ServerDeps,
	credential: SteamCredential,
	friendSteamIds: string[]
): Promise<FriendLibraryRead[]> {
	const results = await mapWithConcurrency(
		friendSteamIds.slice(0, MAX_FRIEND_LIBRARIES),
		FRIEND_READ_CONCURRENCY,
		async (steamId) => {
			try {
				const owned = await callSteamApi<OwnedGamesResponse>(
					deps,
					'IPlayerService/GetOwnedGames/v1',
					{ steamid: steamId, ...STEAM_OWNED_GAMES_PARAMS },
					{ auth: credential, onUnauthorized: 'null', timeoutMs: FETCH_TIMEOUT_MS }
				);
				const games = toAccessGames(owned?.response?.games);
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
	if (!data) {
		throw new SteamTokenError(
			'Steam did not accept that key. Copy it again and retry.',
			'steam_token_rejected'
		);
	}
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
		steamFamilyGroupId: groupId,
		name: info.family_group?.name?.trim() || null,
		memberSteamIds: (info.family_group?.members ?? [])
			.map((m) => String(m.steamid ?? ''))
			.filter(isSteamId64),
		apps
	};
}
