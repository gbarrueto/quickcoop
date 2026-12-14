import type { ServerDeps } from '../deps';
import type { SharedFamilyApp, SteamFamilySync } from '../db/steam-family';

/**
 * Reads a Steam family with a web token the user pasted. Steam only serves family data to the
 * family's own members, so the token is the user's: it is used for these two requests and never
 * stored, logged or put in an error message.
 */

const FAMILY_API = 'https://api.steampowered.com/IFamilyGroupsService';
const FETCH_TIMEOUT_MS = 15_000;

/** Steam refused the token, or it belongs to another account. Safe to show to the user. */
export class SteamTokenError extends Error {}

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
	const query = new URLSearchParams({ access_token: token, ...params });
	let res: Response;
	try {
		res = await deps.fetch(`${FAMILY_API}/${method}/v1/?${query}`, {
			signal: AbortSignal.timeout(FETCH_TIMEOUT_MS)
		});
	} catch {
		throw new Error(`Steam ${method} could not be reached`);
	}
	if (res.status === 401 || res.status === 403) {
		throw new SteamTokenError('Steam did not accept that key. Copy it again and retry.');
	}
	if (!res.ok) throw new Error(`Steam ${method} failed (${res.status})`);
	return (await res.json()) as T;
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
			ownerSteamIds: (app.owner_steamids ?? []).map(String).filter((id) => /^\d{17}$/.test(id)),
			shareable: !app.exclude_reason
		});
	}

	return {
		steamFamilyGroupId: groupId,
		name: info.family_group?.name?.trim() || null,
		memberSteamIds: (info.family_group?.members ?? [])
			.map((m) => String(m.steamid ?? ''))
			.filter((id) => /^\d{17}$/.test(id)),
		apps
	};
}
