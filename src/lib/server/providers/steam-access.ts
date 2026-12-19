import type { ServerDeps } from '../deps';
import type { SteamAccessGame, SteamAccessRead } from '../db/steam-access';
import { STEAM_OWNED_GAMES_PARAMS } from './steam';

const STEAM_API_BASE = 'https://api.steampowered.com';
const FETCH_TIMEOUT_MS = 15_000;
/** `efriendrelationship` of an accepted friend. */
const STEAM_RELATIONSHIP_FRIEND = 3;
/** Friend libraries read at the same time, to stay under Steam's request rate. */
const FRIEND_READ_CONCURRENCY = 8;
/** Most friend libraries one read asks Steam for. */
export const MAX_FRIEND_LIBRARIES = 300;

/** Steam refused the credential, or it belongs to another account. Safe to show to the user. */
export class SteamTokenError extends Error {
	readonly code: 'steam_token_rejected' | 'steam_token_wrong_apikey' | 'steam_token_no_games';

	constructor(
		message: string,
		code:
			| 'steam_token_rejected'
			| 'steam_token_wrong_apikey'
			| 'steam_token_no_games' = 'steam_token_rejected'
	) {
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
 * The SteamID64 a Steam web token was issued to, read from its payload. The signature is not
 * checked here: Steam checks it on every request, this only stops a token of another account.
 */
export function steamIdFromWebToken(token: string): string | null {
	const parts = token.split('.');
	if (parts.length !== 3) return null;
	try {
		const payload: unknown = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
		const sub = (payload as { sub?: unknown }).sub;
		return typeof sub === 'string' && /^\d{17}$/.test(sub) ? sub : null;
	} catch {
		return null;
	}
}

/** A Steam Web API key as pasted, or null when it is not one. */
export function apiKeyFromPaste(value: string): string | null {
	const key = value.trim().toUpperCase();
	return /^[0-9A-F]{32}$/.test(key) ? key : null;
}

function authParams(credential: SteamCredential): Record<string, string> {
	return credential.kind === 'token' ? { access_token: credential.token } : { key: credential.key };
}

/** Calls the Steam Web API; null when Steam refuses the credential for this request. */
async function callSteam<T>(
	deps: ServerDeps,
	path: string,
	credential: SteamCredential,
	params: Record<string, string>
): Promise<T | null> {
	const query = new URLSearchParams({ ...authParams(credential), ...params });
	let res: Response;
	try {
		res = await deps.fetch(`${STEAM_API_BASE}/${path}/?${query}`, {
			signal: AbortSignal.timeout(FETCH_TIMEOUT_MS)
		});
	} catch {
		throw new Error(`Steam ${path} could not be reached`);
	}
	if (res.status === 401 || res.status === 403) return null;
	if (!res.ok) throw new Error(`Steam ${path} failed (${res.status})`);
	return (await res.json()) as T;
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
		const data = await callSteam<FriendsListResponse>(
			deps,
			'IFriendsListService/GetFriendsList/v1',
			credential,
			{}
		);
		const friends = data?.response?.friendslist?.friends;
		if (!friends) return null;
		return friends
			.filter((f) => f.efriendrelationship === STEAM_RELATIONSHIP_FRIEND)
			.map((f) => String(f.ulfriendid ?? ''))
			.filter((id) => /^\d{17}$/.test(id));
	}
	const data = await callSteam<FriendListResponse>(
		deps,
		'ISteamUser/GetFriendList/v1',
		credential,
		{
			steamid: steamId,
			relationship: 'friend'
		}
	);
	const friends = data?.friendslist?.friends;
	if (!friends) return null;
	return friends.map((f) => f.steamid ?? '').filter((id) => /^\d{17}$/.test(id));
}

/**
 * Reads the games and friend list of `steamId` with access its owner gave. Steam answers as it
 * would to that account, so a private library is still returned. The friend list is null when this
 * credential cannot read it.
 */
export async function readOwnSteamAccount(
	deps: ServerDeps,
	credential: SteamCredential,
	steamId: string
): Promise<SteamAccessRead> {
	const [owned, friendSteamIds] = await Promise.all([
		callSteam<OwnedGamesResponse>(deps, 'IPlayerService/GetOwnedGames/v1', credential, {
			steamid: steamId,
			...STEAM_OWNED_GAMES_PARAMS
		}),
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
	const games = toAccessGames(list);
	return { games, friendSteamIds };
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
 * Reads the games of the first `MAX_FRIEND_LIBRARIES` friends with access the user gave, so a
 * friend whose games are visible to friends only is read as Steam shows them to that user. A
 * friend Steam does not show, or whose read fails, is left out.
 */
export async function readFriendLibraries(
	deps: ServerDeps,
	credential: SteamCredential,
	friendSteamIds: string[]
): Promise<FriendLibraryRead[]> {
	const queue = friendSteamIds.slice(0, MAX_FRIEND_LIBRARIES);
	const read: FriendLibraryRead[] = [];
	const worker = async () => {
		for (let steamId = queue.shift(); steamId; steamId = queue.shift()) {
			try {
				const owned = await callSteam<OwnedGamesResponse>(
					deps,
					'IPlayerService/GetOwnedGames/v1',
					credential,
					{ steamid: steamId, ...STEAM_OWNED_GAMES_PARAMS }
				);
				const games = toAccessGames(owned?.response?.games);
				if (games.length > 0) read.push({ steamId, games });
			} catch {
				// One friend's failed read leaves out only that friend.
			}
		}
	};
	await Promise.all(Array.from({ length: FRIEND_READ_CONCURRENCY }, worker));
	return read;
}
