import type { Client } from '@libsql/client';
import { expect } from 'vitest';
import { STEAM_PROOF_COOKIE, signSteamProof } from '../src/lib/server/api/shared';
import type { UpsertListingInput } from '../src/lib/server/db/catalog';
import { DomainError } from '../src/lib/server/errors';

export function urlOf(input: string | URL | Request): string {
	return typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
}

/** Wraps a route handler as `fetch`, failing on any URL that returns `undefined`. */
export function mockFetch(
	handler: (url: string, init?: RequestInit) => Response | Promise<Response> | undefined | void
): typeof fetch {
	return (async (input, init) => {
		const url = urlOf(input);
		const res = await handler(url, init);
		if (!res) throw new Error(`Unexpected fetch in test: ${url}`);
		return res;
	}) as typeof fetch;
}

export const refuseFetch = mockFetch(() => undefined);

export const steamConfirmsSignatures = mockFetch((url) => {
	if (url === 'https://steamcommunity.com/openid/login') {
		return new Response('ns:http://specs.openid.net/auth/2.0\nis_valid:true\n');
	}
});

export function steamPlayersResponse(
	ids: string[],
	visibility = 3,
	names: Record<string, string> = {}
): Response {
	return Response.json({
		response: {
			players: ids.map((steamid) => ({
				steamid,
				personaname: names[steamid] ?? steamid,
				communityvisibilitystate: visibility
			}))
		}
	});
}

/** Steam's OpenID callback params for `steamId`; `changes` overrides specific fields. */
export function steamAnswer(
	returnTo: string,
	steamId: string,
	changes: Record<string, string> = {}
): URLSearchParams {
	const claimedId = `https://steamcommunity.com/openid/id/${steamId}`;
	return new URLSearchParams({
		'openid.ns': 'http://specs.openid.net/auth/2.0',
		'openid.mode': 'id_res',
		'openid.op_endpoint': 'https://steamcommunity.com/openid/login',
		'openid.claimed_id': claimedId,
		'openid.identity': claimedId,
		'openid.return_to': returnTo,
		'openid.response_nonce': `${new Date().toISOString().slice(0, 19)}Zn0nce`,
		'openid.assoc_handle': '1234567890',
		'openid.signed': 'signed,op_endpoint,claimed_id,identity,return_to,response_nonce,assoc_handle',
		'openid.sig': 'signature-checked-by-steam',
		...changes
	});
}

export function steamProofCookie(steamId: string): string {
	return `${STEAM_PROOF_COOKIE}=${signSteamProof(steamId)}`;
}

export function webToken(sub: string, exp = 9999999999): string {
	return [
		Buffer.from('{"alg":"EdDSA"}').toString('base64url'),
		Buffer.from(JSON.stringify({ sub, exp })).toString('base64url'),
		'signature-checked-by-steam'
	].join('.');
}

export function extractCookies(res: Response): string {
	const raw = res.headers.get('set-cookie') ?? '';
	return raw
		.split(/,(?=\s*[^;]+=)/)
		.map((part) => part.split(';')[0].trim())
		.filter(Boolean)
		.join('; ');
}

export function secondAccountProblem(run: Promise<unknown>) {
	return run.then(
		() => null,
		(err: unknown) => (err instanceof DomainError ? err.code : err)
	);
}

export function makeListing(
	storeGameId: string,
	title: string,
	overrides: Partial<UpsertListingInput> = {}
): UpsertListingInput {
	return {
		storeGameId,
		title,
		description: null,
		images: [],
		requirements: null,
		tags: [],
		price: null,
		providerMeta: {},
		kind: 'game',
		...overrides
	};
}

export async function expectDbNotToContain(client: Client, ...needles: string[]): Promise<void> {
	const tables = await client.execute(
		"SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'"
	);
	for (const row of tables.rows) {
		const dump = JSON.stringify((await client.execute(`SELECT * FROM "${String(row.name)}"`)).rows);
		for (const needle of needles) {
			expect(dump).not.toContain(needle);
		}
	}
}

export type EpicMockRecord = {
	namespace: string;
	catalogItemId: string;
	appName: string;
	metadata: { title: string };
};

export type EpicMockAccount = {
	token: string;
	refreshToken?: string;
	accountId: string;
	displayName: string;
	library?: () => Response | EpicMockRecord[];
};

export function mockEpicApi(config: {
	codes: Record<string, EpicMockAccount | (() => Response)>;
	catalogItem?: (id: string) => Record<string, unknown>;
	friends?: (accountId: string) => Response | Array<{ accountId: string }>;
}) {
	const killedTokens: string[] = [];
	const accounts = Object.values(config.codes).filter(
		(entry): entry is EpicMockAccount => typeof entry !== 'function'
	);

	const fetch = mockFetch((url, init) => {
		const method = init?.method ?? 'GET';
		if (url.includes('/account/api/oauth/token') && method === 'POST') {
			const code = new URLSearchParams(String(init?.body ?? '')).get('code') ?? '';
			const entry = config.codes[code];
			if (!entry) return;
			if (typeof entry === 'function') return entry();
			return Response.json({
				access_token: entry.token,
				...(entry.refreshToken ? { refresh_token: entry.refreshToken } : {}),
				expires_in: 7200,
				account_id: entry.accountId,
				displayName: entry.displayName
			});
		}
		if (url.includes('/account/api/oauth/sessions/kill/') && method === 'DELETE') {
			killedTokens.push(decodeURIComponent(url.split('/sessions/kill/')[1] ?? ''));
			return new Response(null, { status: 204 });
		}
		if (url.includes('/library/api/public/items')) {
			const auth = (init?.headers as Record<string, string> | undefined)?.Authorization ?? '';
			const account = accounts.find((a) => auth.includes(a.token));
			const result = account?.library?.();
			if (!result) return;
			return result instanceof Response ? result : Response.json({ records: result });
		}
		if (url.includes('/catalog/api/shared/bulk/items')) {
			const ids = new URL(url).searchParams.getAll('id');
			const item = config.catalogItem ?? ((id) => ({ id, title: `Title ${id}` }));
			return Response.json(Object.fromEntries(ids.map((id) => [id, item(id)])));
		}
		if (url.includes('/friends/api/public/friends/') && config.friends) {
			const accountId = url.split('/friends/api/public/friends/')[1]?.split('?')[0] ?? '';
			const result = config.friends(accountId);
			return result instanceof Response ? result : Response.json(result);
		}
		if (url.includes('/account/api/public/account?')) {
			const ids = new URL(url).searchParams.getAll('accountId');
			return Response.json(ids.map((id) => ({ id, displayName: `Name-${id}` })));
		}
		if (url.includes('store-content.ak.epicgames.com')) return Response.json({});
	});

	return { fetch, killedTokens };
}

export function mockSteamApi(config: {
	ownedGames?: (url: URL, steamId: string) => Response | undefined;
	friendList?: (url: URL, steamId: string) => Response | undefined;
	friendsListService?: (url: URL) => Response | undefined;
	playerSummaries?: (url: URL, steamIds: string[]) => Response | undefined;
	familyGroup?: (url: URL) => Response | undefined;
	sharedLibraryApps?: (url: URL) => Response | undefined;
	appDetails?: (url: URL, appIds: string) => Response | undefined;
	fallback?: (url: string, init?: RequestInit) => Response | Promise<Response> | undefined | void;
}): typeof fetch {
	return mockFetch((rawUrl, init) => {
		const url = new URL(rawUrl);
		if (config.ownedGames && rawUrl.includes('GetOwnedGames')) {
			return config.ownedGames(url, url.searchParams.get('steamid') ?? '');
		}
		if (config.friendList && rawUrl.includes('GetFriendList')) {
			return config.friendList(url, url.searchParams.get('steamid') ?? '');
		}
		if (config.friendsListService && rawUrl.includes('IFriendsListService/GetFriendsList')) {
			return config.friendsListService(url);
		}
		if (config.playerSummaries && rawUrl.includes('GetPlayerSummaries')) {
			const ids = url.searchParams.get('steamids')?.split(',').filter(Boolean) ?? [];
			return config.playerSummaries(url, ids);
		}
		if (config.familyGroup && rawUrl.includes('GetFamilyGroupForUser')) {
			return config.familyGroup(url);
		}
		if (config.sharedLibraryApps && rawUrl.includes('GetSharedLibraryApps')) {
			return config.sharedLibraryApps(url);
		}
		if (config.appDetails && rawUrl.includes('appdetails')) {
			return config.appDetails(url, url.searchParams.get('appids') ?? '');
		}
		return config.fallback?.(rawUrl, init);
	});
}
