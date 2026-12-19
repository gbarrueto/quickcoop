import { readFileSync } from 'node:fs';
import { createClient, type Client } from '@libsql/client';
import { count, eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApi } from '../src/lib/server/api';
import { createServerDeps, type ServerDeps } from '../src/lib/server/deps';
import { getCachedListings, upsertListings } from '../src/lib/server/db/catalog';
import { runMigrations } from '../src/lib/server/db/migrate';
import { renormalizeGameNames } from '../src/lib/server/db/renormalize';
import { normalizeGameName } from '../src/lib/domain/matching';
import {
	DuplicateAccountLinkError,
	saveExternalAccount
} from '../src/lib/server/db/external-accounts';
import { saveEpicSnapshot } from '../src/lib/server/db/epic-accounts';
import { deleteCache, getCache, setCache } from '../src/lib/server/db/kv-cache';
import {
	SecondaryAccountError,
	listSecondaryAccounts,
	saveSecondaryAccount
} from '../src/lib/server/db/secondary-accounts';
import {
	externalAccounts,
	gameListings,
	games,
	kvCache,
	secondaryAccountGames
} from '../src/lib/server/db/schema';
import { STEAM_PROOF_COOKIE, signSteamProof } from '../src/lib/server/api/shared';
import { mergeEnrichedMetadata } from '../src/lib/server/providers/enrichment';
import {
	buildSteamGameDetails,
	verifySteamOpenIdCallback
} from '../src/lib/server/providers/steam';

// Each test builds its own app on an in-memory database. Tests that need the network set
// `fakeFetch`; any other outgoing request fails the test.
let deps: ServerDeps;
let api: ReturnType<typeof createApi>;
let fakeFetch: typeof fetch;

const refuseFetch: typeof fetch = async (input) => {
	const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
	throw new Error(`Unexpected fetch in test: ${url}`);
};

function extractCookies(res: Response): string {
	const raw = res.headers.get('set-cookie') ?? '';
	return raw
		.split(/,(?=\s*[^;]+=)/)
		.map((part) => part.split(';')[0].trim())
		.filter(Boolean)
		.join('; ');
}

async function signUpAndGetCookie(
	name: string,
	email: string
): Promise<{
	cookie: string;
	userId: string;
}> {
	const res = await api.request('http://localhost:5173/api/auth/sign-up/email', {
		method: 'POST',
		headers: { 'content-type': 'application/json', origin: 'http://localhost:5173' },
		body: JSON.stringify({ name, email, password: 'Password123!' })
	});
	expect(res.status).toBe(200);
	const body = (await res.json()) as { user: { id: string } };
	return { cookie: extractCookies(res), userId: body.user.id };
}

/** A Steam web token for `sub`; Steam checks the signature, QuickCoop only reads the account. */
/** The reason a second account was refused, or null when it was saved. */
function secondAccountProblem(run: Promise<unknown>) {
	return run.then(
		() => null,
		(err: unknown) => (err instanceof SecondaryAccountError ? err.problem : err)
	);
}

function jsonResponse(body: unknown): Response {
	return new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });
}

/** Steam's sign-in answer for `steamId`, as it reaches `returnTo`; `changes` edits its fields. */
function steamAnswer(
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

/** Steam confirming every signature it is asked about. */
const steamConfirmsSignatures: typeof fetch = async (input) => {
	const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
	if (url === 'https://steamcommunity.com/openid/login') {
		return new Response('ns:http://specs.openid.net/auth/2.0\nis_valid:true\n');
	}
	throw new Error(`Unexpected fetch in test: ${url}`);
};

/** The store accounts linked as someone's main account. */
async function linkedAccountIds(): Promise<string[]> {
	return (await deps.db.select().from(externalAccounts)).map((a) => a.providerAccountId);
}

/** The cookie a browser keeps after signing in with `steamId` on Steam. */
function steamProofCookie(steamId: string): string {
	return `${STEAM_PROOF_COOKIE}=${signSteamProof(steamId)}`;
}

/** A Steam catalog row with only what the adult rule reads. */
function steamListing(storeGameId: string, title: string, isNsfw: boolean) {
	return {
		storeGameId,
		title,
		description: null,
		images: [],
		requirements: {},
		tags: [],
		price: null,
		kind: 'game' as const,
		isNsfw,
		providerMeta: { isNsfw, contentDescriptorIds: isNsfw ? [3] : [] }
	};
}

/** Posts a Steam read for a player without a QuickCoop account. */
function browserSteamRead(cookie: string | null, body: object) {
	return api.request('/api/steam/access/browser', {
		method: 'POST',
		headers: { ...(cookie ? { cookie } : {}), 'content-type': 'application/json' },
		body: JSON.stringify(body)
	});
}

/** The names of the games `/api/steam/library` returns for `steamId`, sent with `cookie`. */
async function steamLibraryNames(steamId: string, cookie: string): Promise<string[]> {
	const res = await api.request(`/api/steam/library?steamId=${steamId}&enrich=false`, {
		headers: { cookie }
	});
	expect(res.status).toBe(200);
	return ((await res.json()) as { games: Array<{ name: string }> }).games.map((g) => g.name);
}

/** The status `/api/steam/library` answers for `steamId`, sent with `cookie`. */
async function libraryStatus(steamId: string, cookie?: string): Promise<number> {
	const res = await api.request(`/api/steam/library?steamId=${steamId}&enrich=false`, {
		headers: cookie ? { cookie } : {}
	});
	return res.status;
}

/** The Steam prices `/api/steam/prices` answers for three apps in `currency`. */
async function regionalPrices(
	currency: string
): Promise<Record<string, { formatted: string } | null>> {
	const res = await api.request(`/api/steam/prices?currency=${currency}&appids=620,570,99`);
	expect(res.status).toBe(200);
	return ((await res.json()) as { prices: Record<string, { formatted: string } | null> }).prices;
}

function webToken(sub: string): string {
	return [
		Buffer.from('{"alg":"EdDSA"}').toString('base64url'),
		Buffer.from(JSON.stringify({ sub, exp: 9999999999 })).toString('base64url'),
		'signature-checked-by-steam'
	].join('.');
}

describe('Turso/libSQL persistence & Hono API', () => {
	let client: Client;
	const originalCurationSecret = process.env.CURATION_SECRET;

	beforeEach(async () => {
		client = createClient({ url: ':memory:' });
		fakeFetch = refuseFetch;
		deps = createServerDeps({
			client,
			fetch: (input, init) => fakeFetch(input, init),
			migrate: true
		});
		await deps.ready();
		api = createApi(deps);
	});

	afterEach(() => {
		client.close();
		if (originalCurationSecret === undefined) {
			delete process.env.CURATION_SECRET;
		} else {
			process.env.CURATION_SECRET = originalCurationSecret;
		}
	});

	it('finds games saved under the old name normalizer once their names are recomputed', async () => {
		// Saved before the catalog used normalizeGameName: the apostrophe became a space.
		await client.execute(
			"INSERT INTO games (id, normalized_name, name, kind, created_at, updated_at) VALUES ('g-ac', 'assassin s creed', 'Assassin''s Creed', 'game', 0, 0)"
		);

		const report = await renormalizeGameNames(client, normalizeGameName);
		await upsertListings(deps, 'epic', [
			{
				storeGameId: 'epic-ac',
				title: "Assassin's Creed",
				description: null,
				images: [],
				requirements: null,
				tags: [],
				price: null,
				providerMeta: {},
				kind: 'game'
			}
		]);

		expect(report).toEqual({ updated: 1, collisions: [] });
		expect((await getCachedListings(deps, 'epic', ['epic-ac'])).get('epic-ac')?.gameId).toBe(
			'g-ac'
		);
		const [{ value: gameCount }] = await deps.db.select({ value: count() }).from(games);
		expect(gameCount).toBe(1);
	});

	it('kv-cache expires TTL entries and cleans them up on read', async () => {
		await setCache(deps, 'test:key', { hello: 'world' }, 60);
		expect(await getCache<{ hello: string }>(deps, 'test:key')).toEqual({ hello: 'world' });

		await deleteCache(deps, 'test:key');
		expect(await getCache(deps, 'test:key')).toBeNull();

		await setCache(deps, 'test:expired', { stale: true }, -1);
		expect(await getCache(deps, 'test:expired')).toBeNull();
	});

	it('upsertListings shares canonical games across stores and updates in-place with zero orphan rows', async () => {
		const steamIds = await upsertListings(deps, 'steam', [
			{
				storeGameId: '620',
				title: 'Portal 2',
				description: 'Co-op puzzle platformer',
				images: [{ type: 'header', url: 'https://steam.cdn/portal2.jpg' }],
				requirements: { os: 'Windows 10 64-bit', memoryGb: 4 },
				tags: ['Puzzle', 'Co-op'],
				coopModes: ['Online Co-op'],
				rating: 95,
				price: {
					currency: 'USD',
					initial: 999,
					final: 999,
					discountPercent: 0,
					formatted: '$9.99'
				},
				providerMeta: { appId: 620 },
				kind: 'game'
			}
		]);

		const canonicalGameId = (await getCachedListings(deps, 'steam', ['620'])).get('620')!.gameId;

		await upsertListings(deps, 'epic', [
			{
				storeGameId: 'epic-portal-2',
				title: 'Portal 2!',
				description: null,
				images: [{ type: 'portrait', url: 'https://epic.cdn/portal2.jpg' }],
				requirements: null,
				tags: ['Sci-Fi'],
				coopModes: ['Split Screen'],
				price: null,
				providerMeta: { epicNamespace: 'ns-portal', offerId: 'offer-1' },
				kind: 'game'
			}
		]);

		const reupsertedIds = await upsertListings(deps, 'steam', [
			{
				storeGameId: '620',
				title: 'Portal 2',
				description: 'Updated description',
				images: [{ type: 'header', url: 'https://steam.cdn/portal2-v2.jpg' }],
				requirements: null,
				tags: ['First-Person'],
				coopModes: ['Online Co-op'],
				rating: 97,
				price: null,
				providerMeta: { refreshed: true },
				kind: 'game'
			}
		]);

		expect(reupsertedIds.get('620')).toBe(steamIds.get('620'));
		const db = deps.db;
		const [{ value: gameCount }] = await db.select({ value: count() }).from(games);
		const [{ value: listingCount }] = await db.select({ value: count() }).from(gameListings);
		expect(gameCount).toBe(1);
		expect(listingCount).toBe(2);

		const epicCached = (await getCachedListings(deps, 'epic', ['epic-portal-2'])).get(
			'epic-portal-2'
		);
		expect(epicCached?.gameId).toBe(canonicalGameId);
		// Re-upserting Steam must preserve tags merged from Epic on the canonical games row
		expect(epicCached?.gameTags).toEqual(
			expect.arrayContaining(['Puzzle', 'Co-op', 'Sci-Fi', 'First-Person'])
		);
	});

	it('upsertListings keeps known requirements when a refresh only brings empty fields', async () => {
		const listing = {
			storeGameId: '620',
			title: 'Portal 2',
			description: null,
			images: [],
			tags: ['Co-op'],
			rating: null,
			price: null,
			providerMeta: {},
			kind: 'game' as const
		};
		await upsertListings(deps, 'steam', [
			{ ...listing, requirements: { os: 'Windows 10', memoryGb: 4, rawText: 'OS: Windows 10' } }
		]);
		await upsertListings(deps, 'steam', [{ ...listing, requirements: { os: '', rawText: '' } }]);

		const cached = (await getCachedListings(deps, 'steam', ['620'])).get('620');
		expect(cached?.requirements).toMatchObject({ os: 'Windows 10', memoryGb: 4 });
	});

	it('GET /api/catalog/recommendations ranks Turso catalog candidates by tag overlap', async () => {
		await upsertListings(deps, 'steam', [
			{
				storeGameId: '548430',
				title: 'Deep Rock Galactic',
				description: 'Co-op mining shooter',
				images: [{ type: 'header', url: 'https://steam.cdn/drg.jpg' }],
				requirements: null,
				tags: ['Co-op', 'FPS', 'Sci-Fi'],
				rating: 95,
				price: {
					currency: 'USD',
					initial: 2999,
					final: 2999,
					discountPercent: 0,
					formatted: '$29.99'
				},
				providerMeta: {},
				kind: 'game'
			},
			{
				storeGameId: '413150',
				title: 'Stardew Valley',
				description: 'Relaxing farming RPG',
				images: [{ type: 'header', url: 'https://steam.cdn/sdv.jpg' }],
				requirements: null,
				tags: ['Farming', 'Co-op'],
				rating: 98,
				price: {
					currency: 'USD',
					initial: 1499,
					final: 1499,
					discountPercent: 0,
					formatted: '$14.99'
				},
				providerMeta: {},
				kind: 'game'
			}
		]);

		const res = await api.request('/api/catalog/recommendations?tags=Co-op,FPS');
		expect(res.status).toBe(200);
		const body = (await res.json()) as {
			candidates: Array<{ name: string; price: string }>;
		};
		expect(body.candidates.map((c) => c.name)).toEqual(['Deep Rock Galactic', 'Stardew Valley']);
	});

	it('sends the Epic sign-in to the client ID the server exchanges codes with', async () => {
		const original = process.env.EPIC_CLIENT_ID;
		process.env.EPIC_CLIENT_ID = 'custom-client-id';
		try {
			const res = await api.request('/api/epic/auth/login');
			expect(res.status).toBe(302);
			const login = new URL(res.headers.get('location') ?? '');
			const redirect = new URL(login.searchParams.get('redirect_uri') ?? '');
			expect(redirect.searchParams.get('clientId')).toBe('custom-client-id');
		} finally {
			if (original === undefined) delete process.env.EPIC_CLIENT_ID;
			else process.env.EPIC_CLIENT_ID = original;
		}
	});

	it('GET & POST /api/admin/curate enforce CURATION_SECRET and backfill incomplete Epic listings', async () => {
		process.env.CURATION_SECRET = 'test-curation-secret';

		await upsertListings(deps, 'epic', [
			{
				storeGameId: 'epic-it-takes-two',
				title: 'It Takes Two',
				description: 'Co-op adventure',
				images: [],
				requirements: null,
				tags: ['Adventure'],
				price: null,
				providerMeta: { epicNamespace: 'ns-itt', offerId: 'offer-itt' },
				kind: 'game'
			}
		]);

		// Missing secret -> 401 on both GET and POST
		expect((await api.request('/api/admin/curate?provider=epic')).status).toBe(401);
		expect(
			(
				await api.request('/api/admin/curate', {
					method: 'POST',
					headers: { 'content-type': 'application/json' },
					body: JSON.stringify({ items: [] })
				})
			).status
		).toBe(401);

		// GET returns the incomplete listing with epicNamespace, offerId, missingFields & provider summary
		const listRes = await api.request('/api/admin/curate?provider=epic', {
			headers: { 'x-curation-secret': 'test-curation-secret' }
		});
		expect(listRes.status).toBe(200);
		const listed = (await listRes.json()) as {
			provider: string;
			missing: string;
			count: number;
			summary: Record<
				'steam' | 'epic' | 'xbox',
				{
					total: number;
					curated: number;
					missingPrice: number;
					missingRating: number;
					missingTags: number;
					missingImage: number;
					missingDescription: number;
				}
			>;
			listings: Array<{
				provider: string;
				storeGameId: string;
				title: string;
				epicNamespace: string | null;
				offerId: string | null;
				missingFields: string[];
			}>;
		};
		expect(listed.provider).toBe('epic');
		expect(listed.missing).toBe('price');
		expect(listed.count).toBe(1);
		expect(listed.summary.epic).toEqual({
			total: 1,
			curated: 0,
			missingPrice: 1,
			missingRating: 1,
			missingTags: 0,
			missingImage: 1,
			missingDescription: 0
		});
		expect(listed.listings).toEqual([
			{
				provider: 'epic',
				storeGameId: 'epic-it-takes-two',
				title: 'It Takes Two',
				epicNamespace: 'ns-itt',
				offerId: 'offer-itt',
				missingFields: ['price', 'rating', 'image']
			}
		]);

		// POST patches price, tags, and rating -> listing disappears from missing=price queue
		const patchRes = await api.request('/api/admin/curate', {
			method: 'POST',
			headers: {
				'content-type': 'application/json',
				'x-curation-secret': 'test-curation-secret'
			},
			body: JSON.stringify({
				items: [
					{
						provider: 'epic',
						storeGameId: 'epic-it-takes-two',
						tags: ['Online Co-op', 'Split Screen'],
						rating: 93,
						price: {
							currency: 'USD',
							initial: 3999,
							final: 1999,
							discountPercent: 50,
							formatted: '$19.99'
						}
					}
				]
			})
		});
		expect(patchRes.status).toBe(200);
		expect(await patchRes.json()).toEqual({ updated: 1, notFound: 0 });

		const cached = (await getCachedListings(deps, 'epic', ['epic-it-takes-two'])).get(
			'epic-it-takes-two'
		);
		expect(cached?.rating).toBe(93);
		expect(cached?.price?.formatted).toBe('$19.99');
		expect(cached?.tags).toEqual(
			expect.arrayContaining(['Adventure', 'Online Co-op', 'Split Screen'])
		);

		const afterList = (await (
			await api.request('/api/admin/curate?provider=epic', {
				headers: { 'x-curation-secret': 'test-curation-secret' }
			})
		).json()) as {
			listings: unknown[];
			summary: { epic: { missingPrice: number; missingRating: number; missingImage: number } };
		};
		expect(afterList.listings).toHaveLength(0);
		expect(afterList.summary.epic).toMatchObject({
			missingPrice: 0,
			missingRating: 0,
			missingImage: 1
		});

		const missingImageRes = (await (
			await api.request('/api/admin/curate?provider=all&missing=image', {
				headers: { 'x-curation-secret': 'test-curation-secret' }
			})
		).json()) as {
			listings: Array<{ storeGameId: string; missingFields: string[] }>;
		};
		expect(missingImageRes.listings).toEqual([
			expect.objectContaining({
				storeGameId: 'epic-it-takes-two',
				missingFields: ['image']
			})
		]);
	});

	it('Better Auth email sign-up, sign-in, and session resolution on GET /api/me work end-to-end', async () => {
		const signUpRes = await api.request('http://localhost:5173/api/auth/sign-up/email', {
			method: 'POST',
			headers: {
				'content-type': 'application/json',
				origin: 'http://localhost:5173'
			},
			body: JSON.stringify({
				name: 'PlayerOne',
				email: 'player1@example.com',
				password: 'Password123!'
			})
		});
		const signUpBody = await signUpRes.text();
		expect(signUpRes.status, signUpBody).toBe(200);

		const signInRes = await api.request('http://localhost:5173/api/auth/sign-in/email', {
			method: 'POST',
			headers: {
				'content-type': 'application/json',
				origin: 'http://localhost:5173'
			},
			body: JSON.stringify({
				email: 'player1@example.com',
				password: 'Password123!'
			})
		});
		const signInBody = await signInRes.text();
		expect(signInRes.status, signInBody).toBe(200);

		const setCookie = signInRes.headers.get('set-cookie');
		expect(setCookie).toBeTruthy();

		const cookieHeader = setCookie!
			.split(/,(?=\s*[^;]+=)/)
			.map((part) => part.split(';')[0].trim())
			.join('; ');

		const meRes = await api.request('http://localhost:5173/api/me', {
			headers: { cookie: cookieHeader }
		});
		expect(meRes.status).toBe(200);
		const me = (await meRes.json()) as { user: { email: string; name: string } | null };
		expect(me.user).toMatchObject({ email: 'player1@example.com', name: 'PlayerOne' });

		// POST /api/steam/link must reject squatting without signed OpenID proof cookie
		const linkRes = await api.request('http://localhost:5173/api/steam/link', {
			method: 'POST',
			headers: { 'content-type': 'application/json', cookie: cookieHeader },
			body: JSON.stringify({ steamId: '76561198000000001' })
		});
		expect(linkRes.status).toBe(403);

		// GET /api/epic/friend-library/:userId must require caller Epic auth (blocks IDOR)
		const idorRes = await api.request('/api/epic/friend-library/some-victim-user-id');
		expect(idorRes.status).toBe(401);
	});

	it('keeps the currency a player chose, and refuses one Steam does not price in', async () => {
		const { cookie } = await signUpAndGetCookie('Shopper', 'shopper@example.com');
		const choose = (preferredCurrency: unknown, withCookie = cookie) =>
			api.request('/api/me/preferred-currency', {
				method: 'PUT',
				headers: {
					...(withCookie ? { cookie: withCookie } : {}),
					'content-type': 'application/json'
				},
				body: JSON.stringify({ preferredCurrency })
			});
		const savedCurrency = async () =>
			(
				(await (await api.request('/api/me', { headers: { cookie } })).json()) as {
					preferredCurrency: string | null;
				}
			).preferredCurrency;

		expect(await savedCurrency()).toBeNull();
		expect((await choose('clp')).status).toBe(200);
		expect(await savedCurrency()).toBe('CLP');

		expect((await choose('XXX')).status).toBe(400);
		expect((await choose('JPY', '')).status).toBe(401);
		expect(await savedCurrency()).toBe('CLP');

		expect((await choose(null)).status).toBe(200);
		expect(await savedCurrency()).toBeNull();
	});

	it('reads Steam prices in a currency from its store in one request and serves them again from the cache', async () => {
		const asked: string[] = [];
		fakeFetch = async (input) => {
			const url = new URL(
				typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
			);
			asked.push(`${url.searchParams.get('cc')}:${url.searchParams.get('appids')}`);
			const cc = url.searchParams.get('cc');
			return jsonResponse({
				'620': {
					success: true,
					data: {
						price_overview: {
							currency: cc === 'cl' ? 'CLP' : 'JPY',
							initial: 649900,
							final: 130000,
							discount_percent: 80,
							final_formatted: cc === 'cl' ? 'CLP$ 1.300' : '¥ 280'
						}
					}
				},
				'570': { success: true, data: [] },
				'99': { success: false }
			});
		};

		const pesos = await regionalPrices('CLP');
		expect(pesos['620']?.formatted).toBe('CLP$ 1.300');
		expect(pesos['570']).toBeNull();
		expect(pesos['99']).toBeNull();
		expect(asked).toEqual(['cl:620,570,99']);

		expect((await regionalPrices('CLP'))['620']?.formatted).toBe('CLP$ 1.300');
		expect(asked).toHaveLength(1);

		expect((await regionalPrices('JPY'))['620']?.formatted).toBe('¥ 280');
		expect(asked).toEqual(['cl:620,570,99', 'jp:620,570,99']);
	});

	it('GET /api/steam/library?stream=1 emits NDJSON progress only when uncached games exist', async () => {
		const originalSteamKey = process.env.STEAM_API_KEY;
		process.env.STEAM_API_KEY = 'test-steam-key';

		// Pre-cache app 620 so only app 400 is missing from the catalog
		await upsertListings(deps, 'steam', [
			{
				storeGameId: '620',
				title: 'Portal 2',
				description: 'Co-op puzzle',
				images: [{ type: 'header', url: 'https://steam.cdn/620.jpg' }],
				requirements: {},
				tags: ['Puzzle', 'Co-op'],
				coopModes: ['Online Co-op'],
				price: null,
				providerMeta: { appId: 620, isNsfw: false },
				kind: 'game'
			}
		]);

		fakeFetch = (async (input: string | URL | Request) => {
			const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
			if (url.includes('GetOwnedGames')) {
				return new Response(
					JSON.stringify({
						response: {
							game_count: 2,
							games: [
								{ appid: 620, name: 'Portal 2', playtime_forever: 120 },
								{ appid: 400, name: 'Portal', playtime_forever: 60 }
							]
						}
					}),
					{ status: 200, headers: { 'content-type': 'application/json' } }
				);
			}
			if (url.includes('appdetails?appids=400')) {
				return new Response(
					JSON.stringify({
						'400': {
							success: true,
							data: {
								name: 'Portal',
								type: 'game',
								header_image: 'https://steam.cdn/400.jpg',
								short_description: 'Puzzle game',
								genres: [{ description: 'Puzzle' }],
								categories: [{ description: 'Single-player' }]
							}
						}
					}),
					{ status: 200, headers: { 'content-type': 'application/json' } }
				);
			}
			throw new Error(`Unexpected fetch in test: ${url}`);
		}) as typeof fetch;

		try {
			// First load: 1 game (400) is uncached -> NDJSON stream with progress event followed by done
			const asOwner = { headers: { cookie: steamProofCookie('76561198000000001') } };
			const firstRes = await api.request(
				'/api/steam/library?steamId=76561198000000001&stream=1',
				asOwner
			);
			expect(firstRes.status).toBe(200);
			expect(firstRes.headers.get('content-type')).toContain('application/x-ndjson');

			const lines = (await firstRes.text())
				.trim()
				.split('\n')
				.map((line) => JSON.parse(line) as Record<string, unknown>);
			expect(lines).toHaveLength(2);
			expect(lines[0]).toEqual({ type: 'progress', newGames: 1, batchSize: 1 });
			expect(lines[1]).toMatchObject({
				type: 'done',
				data: { steamId: '76561198000000001', isPrivate: false }
			});
			const doneGames = (lines[1].data as { games: Array<{ appId: number }> }).games;
			expect(doneGames.map((g) => g.appId)).toEqual([620, 400]);

			// Second load: both games are now cached -> fast JSON response without streaming overhead
			const secondRes = await api.request(
				'/api/steam/library?steamId=76561198000000001&stream=1',
				asOwner
			);
			expect(secondRes.status).toBe(200);
			expect(secondRes.headers.get('content-type')).toContain('application/json');
			const secondBody = (await secondRes.json()) as { games: Array<{ appId: number }> };
			expect(secondBody.games.map((g) => g.appId)).toEqual([620, 400]);
		} finally {
			if (originalSteamKey === undefined) {
				delete process.env.STEAM_API_KEY;
			} else {
				process.env.STEAM_API_KEY = originalSteamKey;
			}
		}
	});

	it('two users linking the same Steam account at once get one link and one duplicate error', async () => {
		const userA = await signUpAndGetCookie('Alice', 'alice@example.com');
		const userB = await signUpAndGetCookie('Bob', 'bob@example.com');
		const steamId = '76561198000000042';

		const results = await Promise.allSettled([
			saveExternalAccount(deps, userA.userId, 'steam', steamId),
			saveExternalAccount(deps, userB.userId, 'steam', steamId)
		]);

		expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
		const rejected = results.find((r) => r.status === 'rejected');
		expect(rejected?.status === 'rejected' && rejected.reason).toBeInstanceOf(
			DuplicateAccountLinkError
		);
		const rows = await deps.db
			.select()
			.from(externalAccounts)
			.where(eq(externalAccounts.providerAccountId, steamId));
		expect(rows).toHaveLength(1);
	});

	it('Epic zero-token sync persists all games (>35), revokes session token, enforces mutual friend auth, and migrates guest snapshots without storing tokens', async () => {
		const userA = await signUpAndGetCookie('Alice', 'alice@example.com');
		const userB = await signUpAndGetCookie('Bob', 'bob@example.com');

		const CODE_ALICE = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
		const CODE_BOB = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
		const CODE_GUEST = 'cccccccccccccccccccccccccccccccc';
		const CODE_EXPIRED = 'dddddddddddddddddddddddddddddddd';
		const CODE_FAIL_LIB = 'eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee';

		const killedTokens: string[] = [];
		let failFriendsForAlice = true;
		let bobListsAlice = false;
		let aliceDropGame39 = false;

		const fortyBaseRecords = Array.from({ length: 40 }, (_, i) => ({
			namespace: `ns-${i}`,
			catalogItemId: `cat-game-${i}`,
			appName: `AppGame${i}`,
			metadata: { title: `Epic Game ${i}` }
		}));
		const aliceRecords = [
			...fortyBaseRecords,
			{
				namespace: 'ns-0',
				catalogItemId: 'cat-dlc-0',
				appName: 'AppGame0Dlc',
				metadata: { title: 'Epic Game 0 DLC' }
			}
		];

		fakeFetch = (async (input: string | URL | Request, init?: RequestInit) => {
			const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
			const method = init?.method ?? 'GET';

			if (url.includes('/account/api/oauth/token') && method === 'POST') {
				const body = String(init?.body ?? '');
				const code = new URLSearchParams(body).get('code');
				if (code === CODE_ALICE) {
					return new Response(
						JSON.stringify({
							access_token: 'secret-token-alice',
							refresh_token: 'secret-refresh-alice',
							expires_in: 7200,
							account_id: 'epic-alice',
							displayName: 'AliceEpic'
						}),
						{ status: 200, headers: { 'content-type': 'application/json' } }
					);
				}
				if (code === CODE_BOB) {
					return new Response(
						JSON.stringify({
							access_token: 'secret-token-bob',
							refresh_token: 'secret-refresh-bob',
							expires_in: 7200,
							account_id: 'epic-bob',
							displayName: 'BobEpic'
						}),
						{ status: 200, headers: { 'content-type': 'application/json' } }
					);
				}
				if (code === CODE_GUEST) {
					return new Response(
						JSON.stringify({
							access_token: 'secret-token-guest',
							refresh_token: 'secret-refresh-guest',
							expires_in: 7200,
							account_id: 'epic-guest',
							displayName: 'GuestEpic'
						}),
						{ status: 200, headers: { 'content-type': 'application/json' } }
					);
				}
				if (code === CODE_FAIL_LIB) {
					return new Response(
						JSON.stringify({
							access_token: 'secret-token-fail-lib',
							refresh_token: 'secret-refresh-fail-lib',
							expires_in: 7200,
							account_id: 'epic-fail-lib',
							displayName: 'FailLibEpic'
						}),
						{ status: 200, headers: { 'content-type': 'application/json' } }
					);
				}
				if (code === CODE_EXPIRED) {
					return new Response(
						JSON.stringify({
							errorCode: 'errors.com.epicgames.account.oauth.authorization_code_not_found'
						}),
						{ status: 400, headers: { 'content-type': 'application/json' } }
					);
				}
			}

			if (url.includes('/account/api/oauth/sessions/kill/') && method === 'DELETE') {
				const killed = decodeURIComponent(url.split('/sessions/kill/')[1] ?? '');
				killedTokens.push(killed);
				return new Response(null, { status: 204 });
			}

			const authHeader = (init?.headers as Record<string, string> | undefined)?.Authorization ?? '';

			if (url.includes('/library/api/public/items')) {
				if (authHeader.includes('secret-token-fail-lib')) {
					return new Response('Epic library outage', { status: 503 });
				}
				if (authHeader.includes('secret-token-alice')) {
					const recs = aliceDropGame39
						? aliceRecords.filter((r) => r.catalogItemId !== 'cat-game-39')
						: aliceRecords;
					return new Response(JSON.stringify({ records: recs }), {
						status: 200,
						headers: { 'content-type': 'application/json' }
					});
				}
				if (authHeader.includes('secret-token-bob')) {
					return new Response(
						JSON.stringify({
							records: [
								{
									namespace: 'ns-bob',
									catalogItemId: 'cat-bob-1',
									appName: 'BobGame',
									metadata: { title: 'Bob Base Game' }
								},
								{
									namespace: 'ns-bob',
									catalogItemId: 'cat-bob-dlc',
									appName: 'BobGameDlc',
									metadata: { title: 'Bob DLC' }
								}
							]
						}),
						{ status: 200, headers: { 'content-type': 'application/json' } }
					);
				}
				if (authHeader.includes('secret-token-guest')) {
					return new Response(
						JSON.stringify({
							records: [
								{
									namespace: 'ns-guest',
									catalogItemId: 'cat-guest-1',
									appName: 'GuestGame',
									metadata: { title: 'Guest Co-op Game' }
								}
							]
						}),
						{ status: 200, headers: { 'content-type': 'application/json' } }
					);
				}
			}

			if (url.includes('/catalog/api/shared/bulk/items')) {
				const parsedUrl = new URL(url);
				const ids = parsedUrl.searchParams.getAll('id');
				const map: Record<string, unknown> = {};
				for (const id of ids) {
					if (id === 'cat-dlc-0') {
						map[id] = {
							id,
							title: 'Epic Game 0 DLC',
							mainGameItem: { id: 'cat-game-0', title: 'Epic Game 0' }
						};
					} else if (id === 'cat-bob-dlc') {
						map[id] = {
							id,
							title: 'Bob DLC',
							mainGameItem: { id: 'cat-bob-1', title: 'Bob Base Game' }
						};
					} else {
						map[id] = { id, title: `Title ${id}` };
					}
				}
				return new Response(JSON.stringify(map), {
					status: 200,
					headers: { 'content-type': 'application/json' }
				});
			}

			if (url.includes('/friends/api/public/friends/')) {
				if (url.endsWith('/epic-alice')) {
					if (failFriendsForAlice) {
						return new Response('Upstream error', { status: 503 });
					}
					return new Response(JSON.stringify([{ accountId: 'epic-bob' }]), {
						status: 200,
						headers: { 'content-type': 'application/json' }
					});
				}
				if (url.endsWith('/epic-bob')) {
					const list = bobListsAlice ? [{ accountId: 'epic-alice' }] : [];
					return new Response(JSON.stringify(list), {
						status: 200,
						headers: { 'content-type': 'application/json' }
					});
				}
				return new Response(JSON.stringify([]), {
					status: 200,
					headers: { 'content-type': 'application/json' }
				});
			}

			if (url.includes('/account/api/public/account?')) {
				const parsedUrl = new URL(url);
				const ids = parsedUrl.searchParams.getAll('accountId');
				return new Response(JSON.stringify(ids.map((id) => ({ id, displayName: `Name-${id}` }))), {
					status: 200,
					headers: { 'content-type': 'application/json' }
				});
			}

			if (url.includes('store-content.ak.epicgames.com')) {
				return new Response(JSON.stringify({}), {
					status: 200,
					headers: { 'content-type': 'application/json' }
				});
			}

			throw new Error(`Unexpected fetch in Epic zero-token test: ${method} ${url}`);
		}) as typeof fetch;

		// 0. Invalid/expired code -> 400; non-JSON content-type -> 415
		const badCt = await api.request('http://localhost:5173/api/epic/sync', {
			method: 'POST',
			headers: { 'content-type': 'text/plain', cookie: userA.cookie },
			body: JSON.stringify({ authorizationCode: CODE_ALICE })
		});
		expect(badCt.status).toBe(415);

		const expiredRes = await api.request('http://localhost:5173/api/epic/sync', {
			method: 'POST',
			headers: { 'content-type': 'application/json', cookie: userA.cookie },
			body: JSON.stringify({ authorizationCode: CODE_EXPIRED })
		});
		expect(expiredRes.status).toBe(400);

		// Library failure during sync STILL actively revokes the transient token
		const failLibRes = await api.request('http://localhost:5173/api/epic/sync', {
			method: 'POST',
			headers: { 'content-type': 'application/json', cookie: userA.cookie },
			body: JSON.stringify({ authorizationCode: CODE_FAIL_LIB })
		});
		expect(failLibRes.status).toBe(500);
		expect(killedTokens).toContain('secret-token-fail-lib');

		// 1. Alice syncs while friends endpoint fails: library (all 40 games) still persists & token is revoked
		const syncA1 = await api.request('http://localhost:5173/api/epic/sync', {
			method: 'POST',
			headers: { 'content-type': 'application/json', cookie: userA.cookie },
			body: JSON.stringify({ authorizationCode: CODE_ALICE })
		});
		expect(syncA1.status).toBe(200);
		const syncA1Body = (await syncA1.json()) as {
			gamesCount: number;
			friendsSynced: boolean;
			lastSyncedAt: number;
		};
		expect(syncA1Body.gamesCount).toBe(40);
		expect(syncA1Body.friendsSynced).toBe(false);
		expect(syncA1Body.lastSyncedAt).toBeGreaterThan(0);
		expect(killedTokens).toContain('secret-token-alice');

		// Duplicate Epic account link by Bob -> 409 AND still revokes the transient token
		const killedBeforeDup = killedTokens.filter((t) => t === 'secret-token-alice').length;
		const dupRes = await api.request('http://localhost:5173/api/epic/sync', {
			method: 'POST',
			headers: { 'content-type': 'application/json', cookie: userB.cookie },
			body: JSON.stringify({ authorizationCode: CODE_ALICE })
		});
		expect(dupRes.status).toBe(409);
		expect(killedTokens.filter((t) => t === 'secret-token-alice').length).toBe(killedBeforeDup + 1);

		const db = deps.db;
		const aliceRow = await db
			.select()
			.from(externalAccounts)
			.where(eq(externalAccounts.userId, userA.userId))
			.get();
		expect(aliceRow?.lastSyncedAt).toBe(syncA1Body.lastSyncedAt);

		// GET /api/epic/library serves all 40 base games (none dropped past 35) without using any user token
		const libA = await api.request('http://localhost:5173/api/epic/library', {
			headers: { cookie: userA.cookie }
		});
		expect(libA.status).toBe(200);
		const libABody = (await libA.json()) as {
			synced: boolean;
			gamesCount: number;
			games: Array<{ storeGameId: string; dlcs?: Array<{ storeGameId: string }> }>;
		};
		expect(libABody.synced).toBe(true);
		expect(libABody.gamesCount).toBe(40);
		const game0 = libABody.games.find((g) => g.storeGameId === 'cat-game-0');
		expect(game0?.dlcs?.map((d) => d.storeGameId)).toEqual(['cat-dlc-0']);

		// 2. Re-sync removes stale games (game 39 dropped -> 39 games) & mutual friendship enforcement
		failFriendsForAlice = false;
		aliceDropGame39 = true;
		const syncA2 = await api.request('http://localhost:5173/api/epic/sync', {
			method: 'POST',
			headers: { 'content-type': 'application/json', cookie: userA.cookie },
			body: JSON.stringify({ authorizationCode: CODE_ALICE })
		});
		expect(syncA2.status).toBe(200);
		const libAAfterDrop = await api.request('http://localhost:5173/api/epic/library', {
			headers: { cookie: userA.cookie }
		});
		expect(((await libAAfterDrop.json()) as { gamesCount: number }).gamesCount).toBe(39);

		const syncB1 = await api.request('http://localhost:5173/api/epic/sync', {
			method: 'POST',
			headers: { 'content-type': 'application/json', cookie: userB.cookie },
			body: JSON.stringify({ authorizationCode: CODE_BOB })
		});
		expect(syncB1.status).toBe(200);

		const oneSided = await api.request(
			`http://localhost:5173/api/epic/friend-library/${userB.userId}`,
			{ headers: { cookie: userA.cookie } }
		);
		expect(oneSided.status).toBe(403);

		// Once Bob re-syncs with Alice in Bob's friends list -> 200 (base games only, DLC excluded)
		bobListsAlice = true;
		const syncB2 = await api.request('http://localhost:5173/api/epic/sync', {
			method: 'POST',
			headers: { 'content-type': 'application/json', cookie: userB.cookie },
			body: JSON.stringify({ authorizationCode: CODE_BOB })
		});
		expect(syncB2.status).toBe(200);

		const mutual = await api.request(
			`http://localhost:5173/api/epic/friend-library/${userB.userId}`,
			{ headers: { cookie: userA.cookie } }
		);
		expect(mutual.status).toBe(200);
		const mutualBody = (await mutual.json()) as { games: Array<{ name: string }> };
		expect(mutualBody.games.map((g) => g.name)).toEqual(['Title cat-bob-1']);

		// 3. Guest zero-token snapshot in kv_cache + stale (>60m) rejection + fresh migration
		const guestSync = await api.request('http://localhost:5173/api/epic/sync', {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ authorizationCode: CODE_GUEST })
		});
		expect(guestSync.status).toBe(200);
		expect(killedTokens).toContain('secret-token-guest');
		const guestCookie = extractCookies(guestSync);
		expect(guestCookie).toContain('qcoop_epic_session=');

		// Confirm zero tokens appear anywhere in kv_cache rows
		const allKv = await db.select().from(kvCache);
		for (const entry of allKv) {
			expect(entry.valueJson).not.toContain('secret-token-guest');
			expect(entry.valueJson).not.toContain('secret-refresh-guest');
		}

		// Stale guest snapshot (> 60 minutes) must be rejected on migrate (shared-PC safeguard)
		const userC = await signUpAndGetCookie('Carol', 'carol@example.com');
		const staleSessionId = 'stale-guest-sid';
		await setCache(
			deps,
			`epic:snapshot:${staleSessionId}`,
			{
				accountId: 'epic-stale',
				displayName: 'StaleGuest',
				storeGameIds: ['cat-guest-1'],
				friends: [],
				friendsSynced: true,
				syncedAt: Date.now() - 2 * 60 * 60 * 1000
			},
			3600,
			{ skipL1: true }
		);
		const staleMigrate = await api.request('http://localhost:5173/api/epic/auth/migrate', {
			method: 'POST',
			headers: { cookie: `${userC.cookie}; qcoop_epic_session=${staleSessionId}` }
		});
		expect(staleMigrate.status).toBe(409);

		// Guest can read their library from snapshot
		const guestLib = await api.request('http://localhost:5173/api/epic/library', {
			headers: { cookie: guestCookie }
		});
		expect(guestLib.status).toBe(200);
		const guestLibBody = (await guestLib.json()) as { gamesCount: number };
		expect(guestLibBody.gamesCount).toBe(1);

		// Migrate fresh guest snapshot into Carol
		const migrateRes = await api.request('http://localhost:5173/api/epic/auth/migrate', {
			method: 'POST',
			headers: { cookie: `${userC.cookie}; ${guestCookie}` }
		});
		expect(migrateRes.status).toBe(200);
		expect(await migrateRes.json()).toMatchObject({ migrated: true, accountId: 'epic-guest' });

		const carolRow = await db
			.select()
			.from(externalAccounts)
			.where(eq(externalAccounts.userId, userC.userId))
			.get();
		expect(carolRow?.providerAccountId).toBe('epic-guest');

		const carolLib = await api.request('http://localhost:5173/api/epic/library', {
			headers: { cookie: userC.cookie }
		});
		expect(carolLib.status).toBe(200);
		expect(((await carolLib.json()) as { gamesCount: number }).gamesCount).toBe(1);
	});

	it('GET /api/steam/friends answers only the owner of the Steam account, with who is on QuickCoop', async () => {
		const originalSteamKey = process.env.STEAM_API_KEY;
		process.env.STEAM_API_KEY = 'test-steam-key';

		const owner = await signUpAndGetCookie('Owner', 'owner@example.com');
		const friend = await signUpAndGetCookie('FriendOnQcoop', 'friend@example.com');
		const db = deps.db;
		await db.insert(externalAccounts).values([
			{
				id: 'ext-owner',
				userId: owner.userId,
				provider: 'steam',
				providerAccountId: '76561198000000010',
				createdAt: Date.now()
			},
			{
				id: 'ext-friend',
				userId: friend.userId,
				provider: 'steam',
				providerAccountId: '76561198000000020',
				createdAt: Date.now()
			}
		]);

		fakeFetch = (async (input: string | URL | Request) => {
			const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
			if (url.includes('GetFriendList')) {
				return Response.json({
					friendslist: {
						friends: [{ steamid: '76561198000000020' }, { steamid: '76561198000000030' }]
					}
				});
			}
			if (url.includes('GetPlayerSummaries')) {
				return Response.json({
					response: {
						players: [
							{ steamid: '76561198000000020', personaname: 'Linked', communityvisibilitystate: 3 },
							{ steamid: '76561198000000030', personaname: 'Stranger', communityvisibilitystate: 3 }
						]
					}
				});
			}
			throw new Error(`Unexpected fetch in test: ${url}`);
		}) as typeof fetch;

		type FriendsBody = { friends: Array<{ steamId: string; qcoopUserId: string | null }> };
		const qcoopIdOf = (body: FriendsBody, steamId: string) =>
			body.friends.find((f) => f.steamId === steamId)?.qcoopUserId;

		try {
			const ownerRes = await api.request('/api/steam/friends?steamId=76561198000000010', {
				headers: { cookie: owner.cookie }
			});
			expect(ownerRes.status).toBe(200);
			const ownerBody = (await ownerRes.json()) as FriendsBody;
			expect(qcoopIdOf(ownerBody, '76561198000000020')).toBe(friend.userId);
			expect(qcoopIdOf(ownerBody, '76561198000000030')).toBeNull();

			// Nobody else reads that friends list, not even another QuickCoop user.
			expect((await api.request('/api/steam/friends?steamId=76561198000000010')).status).toBe(401);
			const otherRes = await api.request('/api/steam/friends?steamId=76561198000000010', {
				headers: { cookie: friend.cookie }
			});
			expect(otherRes.status).toBe(403);
		} finally {
			if (originalSteamKey === undefined) delete process.env.STEAM_API_KEY;
			else process.env.STEAM_API_KEY = originalSteamKey;
		}
	});

	it('serves a Steam library only to its owner, their Steam friends and their own family, and links only a recent sign-in', async () => {
		const originalSteamKey = process.env.STEAM_API_KEY;
		process.env.STEAM_API_KEY = 'test-steam-key';
		const ME = '76561198000000010';
		const FRIEND = '76561198000000020';
		const STRANGER = '76561198000000030';
		const SISTER = '76561198000000040';

		fakeFetch = (async (input: string | URL | Request) => {
			const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
			if (url.includes('GetFriendList')) {
				const of = new URL(url).searchParams.get('steamid');
				return Response.json({ friendslist: { friends: of === ME ? [{ steamid: FRIEND }] : [] } });
			}
			if (url.includes('GetOwnedGames')) {
				return Response.json({ response: { game_count: 1, games: [{ appid: 620 }] } });
			}
			if (url.includes('GetPlayerSummaries')) {
				const ids = new URL(url).searchParams.get('steamids')?.split(',') ?? [];
				return Response.json({
					response: {
						players: ids.map((steamid) => ({
							steamid,
							personaname: steamid,
							communityvisibilitystate: 3
						}))
					}
				});
			}
			throw new Error(`Unexpected fetch in test: ${url}`);
		}) as typeof fetch;

		try {
			// Without Steam connected, no library is served, not even a public one.
			expect(await libraryStatus(ME)).toBe(401);

			// A guest who signed in with Steam sees their own games and their Steam friends' games.
			const guest = steamProofCookie(ME);
			expect(await libraryStatus(ME, guest)).toBe(200);
			expect(await libraryStatus(FRIEND, guest)).toBe(200);
			expect(await libraryStatus(STRANGER, guest)).toBe(403);
			expect(await libraryStatus(SISTER, guest)).toBe(403);

			// A Steam sign-in from two days ago still shows the games, but is too old to link.
			vi.useFakeTimers({ now: Date.now() - 2 * 24 * 60 * 60 * 1000, toFake: ['Date'] });
			const oldGuest = steamProofCookie(ME);
			vi.useRealTimers();
			expect(await libraryStatus(FRIEND, oldGuest)).toBe(200);
			const player = await signUpAndGetCookie('Player', 'player@example.com');
			const lateLink = await api.request('/api/steam/link', {
				method: 'POST',
				headers: { cookie: `${player.cookie}; ${oldGuest}`, 'content-type': 'application/json' },
				body: JSON.stringify({ steamId: ME })
			});
			expect(lateLink.status).toBe(403);

			// A family member added by hand counts as one of the player's own accounts.
			await saveExternalAccount(deps, player.userId, 'steam', ME);
			const saved = await api.request('/api/steam/family', {
				method: 'PUT',
				headers: { cookie: player.cookie, 'content-type': 'application/json' },
				body: JSON.stringify({ memberSteamIds: [SISTER] })
			});
			expect(saved.status).toBe(200);
			expect(await libraryStatus(SISTER, player.cookie)).toBe(200);
			expect(await libraryStatus(STRANGER, player.cookie)).toBe(403);
		} finally {
			if (originalSteamKey === undefined) delete process.env.STEAM_API_KEY;
			else process.env.STEAM_API_KEY = originalSteamKey;
		}
	});

	it('a Steam family keeps its owner, stays within six members and is shared only with Steam friends', async () => {
		const originalSteamKey = process.env.STEAM_API_KEY;
		process.env.STEAM_API_KEY = 'test-steam-key';

		const owner = await signUpAndGetCookie('Owner', 'owner@example.com');
		const friend = await signUpAndGetCookie('Friend', 'friend@example.com');
		const stranger = await signUpAndGetCookie('Stranger', 'stranger@example.com');
		const OWNER = '76561198000000010';
		const FRIEND = '76561198000000020';
		const STRANGER = '76561198000000030';
		await deps.db.insert(externalAccounts).values(
			[
				[owner.userId, OWNER],
				[friend.userId, FRIEND],
				[stranger.userId, STRANGER]
			].map(([userId, steamId]) => ({
				id: `ext-${steamId}`,
				userId,
				provider: 'steam',
				providerAccountId: steamId,
				createdAt: Date.now()
			}))
		);

		fakeFetch = (async (input: string | URL | Request) => {
			const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
			if (url.includes('GetPlayerSummaries')) {
				const ids = new URL(url).searchParams.get('steamids')?.split(',') ?? [];
				return Response.json({
					response: {
						players: ids.map((steamid) => ({
							steamid,
							personaname: steamid,
							communityvisibilitystate: 3
						}))
					}
				});
			}
			if (url.includes('GetFriendList')) {
				const of = new URL(url).searchParams.get('steamid');
				const friends = of === FRIEND ? [{ steamid: OWNER }] : [];
				return Response.json({ friendslist: { friends } });
			}
			if (url.includes('GetOwnedGames')) {
				const of = new URL(url).searchParams.get('steamid');
				const owned = of === '76561198000000041' ? [{ appid: 620, name: 'Portal 2' }] : [];
				return Response.json({ response: { game_count: owned.length, games: owned } });
			}
			throw new Error(`Unexpected fetch in test: ${url}`);
		}) as typeof fetch;

		const save = (memberSteamIds: string[]) =>
			api.request('/api/steam/family', {
				method: 'PUT',
				headers: { cookie: owner.cookie, 'content-type': 'application/json' },
				body: JSON.stringify({ memberSteamIds })
			});
		const familyOf = (viewer: { cookie: string }) =>
			api.request(`/api/steam/family/of/${owner.userId}`, { headers: { cookie: viewer.cookie } });

		try {
			// The owner is always a member, listed first, even when left out of the request.
			const saved = await save(['76561198000000041', '76561198000000042']);
			expect(saved.status).toBe(200);
			const savedBody = (await saved.json()) as { family: { members: Array<{ steamId: string }> } };
			expect(savedBody.family.members.map((m) => m.steamId)).toEqual([
				OWNER,
				'76561198000000041',
				'76561198000000042'
			]);

			// Steam Families hold six accounts: the owner plus five more.
			const sixOthers = Array.from({ length: 6 }, (_, i) => `7656119800000005${i}`);
			expect((await save(sixOthers)).status).toBe(400);

			// A Steam friend of the owner sees the members; someone else does not.
			const friendView = await familyOf(friend);
			expect(friendView.status).toBe(200);
			const friendFamily = (await friendView.json()) as {
				memberSteamIds: string[];
				apps: Array<{ appId: number; ownerSteamIds: string[] }>;
			};
			expect(friendFamily.memberSteamIds).toContain(OWNER);
			// The members' games come with the family: the friend may not know those accounts.
			expect(friendFamily.apps).toEqual([
				expect.objectContaining({ appId: 620, ownerSteamIds: ['76561198000000041'] })
			]);
			const memberLibrary = await api.request('/api/steam/library?steamId=76561198000000041', {
				headers: { cookie: friend.cookie }
			});
			expect(memberLibrary.status).toBe(403);
			expect((await familyOf(stranger)).status).toBe(403);

			// Disconnecting Steam removes the family built around that account.
			await api.request('/api/steam/disconnect', {
				method: 'POST',
				headers: { cookie: owner.cookie }
			});
			const afterDisconnect = await familyOf(friend);
			expect(
				((await afterDisconnect.json()) as { memberSteamIds: null }).memberSteamIds
			).toBeNull();
		} finally {
			if (originalSteamKey === undefined) delete process.env.STEAM_API_KEY;
			else process.env.STEAM_API_KEY = originalSteamKey;
		}
	});

	it('reads the own games, friends and family with the steamLoginSecure key of the linked account only, and never stores it', async () => {
		const originalSteamKey = process.env.STEAM_API_KEY;
		process.env.STEAM_API_KEY = 'test-steam-key';
		const OWNER = '76561198000000010';
		const SISTER = '76561198000000020';
		const FRIEND = '76561198000000030';
		const token = webToken(OWNER);

		const owner = await signUpAndGetCookie('Owner', 'owner@example.com');
		await deps.db.insert(externalAccounts).values({
			id: 'ext-owner',
			userId: owner.userId,
			provider: 'steam',
			providerAccountId: OWNER,
			createdAt: Date.now()
		});

		const read = (body: Record<string, string>) =>
			api.request('/api/steam/access', {
				method: 'POST',
				headers: { cookie: owner.cookie, 'content-type': 'application/json' },
				body: JSON.stringify(body)
			});

		try {
			// Another account's token is refused before Steam is asked (any fetch fails the test).
			expect((await read({ sessionKey: webToken(SISTER) })).status).toBe(403);

			fakeFetch = (async (input: string | URL | Request) => {
				const url =
					typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
				if (url.includes('GetOwnedGames') && url.includes(`access_token=${token}`)) {
					return Response.json({
						response: {
							game_count: 2,
							games: [
								{ appid: 570, name: 'Dota 2', playtime_forever: 1200 },
								{ appid: 440, name: 'Mine', playtime_forever: 0 }
							]
						}
					});
				}
				if (url.includes('IFriendsListService/GetFriendsList')) {
					return Response.json({
						response: {
							friendslist: {
								friends: [
									{ ulfriendid: FRIEND, efriendrelationship: 3 },
									// A pending request is not a friend.
									{ ulfriendid: SISTER, efriendrelationship: 2 }
								]
							}
						}
					});
				}
				if (url.includes('GetFamilyGroupForUser')) {
					return Response.json({
						response: {
							family_groupid: '123456',
							family_group: { name: 'Home', members: [{ steamid: OWNER }, { steamid: SISTER }] }
						}
					});
				}
				if (url.includes('GetSharedLibraryApps')) {
					return Response.json({
						response: {
							apps: [
								{ appid: 620, name: 'Portal 2', owner_steamids: [SISTER], exclude_reason: 0 },
								{ appid: 730, name: 'Excluded', owner_steamids: [SISTER], exclude_reason: 3 },
								{ appid: 440, name: 'Mine', owner_steamids: [OWNER], exclude_reason: 0 }
							]
						}
					});
				}
				if (url.includes('GetPlayerSummaries')) {
					return Response.json({ response: { players: [] } });
				}
				if (url.includes('appdetails')) {
					return Response.json({ '620': { success: false } });
				}
				throw new Error(`Unexpected fetch in test: ${url}`);
			}) as typeof fetch;

			// Pasted as the steamLoginSecure cookie value: `<steamid>||<token>`, URL-encoded.
			const res = await read({ sessionKey: `${OWNER}%7C%7C${token}` });
			expect(res.status).toBe(200);
			const body = (await res.json()) as {
				access: { gameCount: number; friendCount: number };
				familyRead: string;
				family: {
					source: string;
					members: Array<{ steamId: string }>;
					games: Array<{ appId: number; name: string }>;
				};
			};
			expect(body.access).toMatchObject({ gameCount: 2, friendCount: 1 });
			expect(body.familyRead).toBe('found');
			expect(body.family.source).toBe('steam_sync');
			expect(body.family.members.map((m) => m.steamId)).toEqual([OWNER, SISTER]);
			// Only what the sister can lend: not the excluded game, not the owner's own.
			expect(body.family.games.map((g) => g.appId)).toEqual([620]);
			expect(body.family.games[0].name).toBe('Portal 2');

			const tables = await client.execute(
				"SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'"
			);
			for (const row of tables.rows) {
				const rows = await client.execute(`SELECT * FROM "${String(row.name)}"`);
				expect(JSON.stringify(rows.rows)).not.toContain(token.split('.')[1]);
			}
		} finally {
			if (originalSteamKey === undefined) delete process.env.STEAM_API_KEY;
			else process.env.STEAM_API_KEY = originalSteamKey;
		}
	});

	it('links Steam from a session key Steam confirms, never from a Web API key or a key Steam refuses, nor to an account linked elsewhere', async () => {
		const originalSteamKey = process.env.STEAM_API_KEY;
		process.env.STEAM_API_KEY = 'test-steam-key';
		const NEWCOMER = '76561198000000110';
		const TAKEN = '76561198000000120';
		const validTokens = new Set([webToken(NEWCOMER), webToken(TAKEN)]);

		const newcomer = await signUpAndGetCookie('Newcomer', 'newcomer@example.com');
		const holder = await signUpAndGetCookie('Holder', 'holder@example.com');
		await deps.db.insert(externalAccounts).values({
			id: 'ext-holder',
			userId: holder.userId,
			provider: 'steam',
			providerAccountId: TAKEN,
			createdAt: Date.now()
		});

		const read = (body: Record<string, string>) =>
			api.request('/api/steam/access', {
				method: 'POST',
				headers: { cookie: newcomer.cookie, 'content-type': 'application/json' },
				body: JSON.stringify(body)
			});
		const linkedSteamId = async () => {
			const me = await api.request('/api/me', { headers: { cookie: newcomer.cookie } });
			return ((await me.json()) as { accounts: { steamId: string | null } }).accounts.steamId;
		};

		try {
			// A Web API key does not say whose it is: refused before Steam is asked.
			expect((await read({ apiKey: 'A'.repeat(32) })).status).toBe(409);

			fakeFetch = (async (input: string | URL | Request) => {
				const url =
					typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
				const token = new URL(url).searchParams.get('access_token') ?? '';
				// A public library answers even a forged key; the friend list does not.
				if (url.includes('GetOwnedGames')) {
					return Response.json({ response: { game_count: 1, games: [{ appid: 570 }] } });
				}
				if (url.includes('IFriendsListService/GetFriendsList')) {
					if (!validTokens.has(token)) return new Response('', { status: 401 });
					return Response.json({ response: { friendslist: { friends: [] } } });
				}
				if (url.includes('GetFamilyGroupForUser')) {
					return Response.json({ response: {} });
				}
				throw new Error(`Unexpected fetch in test: ${url}`);
			}) as typeof fetch;

			const forged = webToken(NEWCOMER).replace('signature-checked-by-steam', 'forged');
			expect((await read({ sessionKey: forged })).status).toBe(400);
			expect(await linkedSteamId()).toBeNull();

			expect((await read({ sessionKey: webToken(TAKEN) })).status).toBe(409);
			expect(await linkedSteamId()).toBeNull();

			const res = await read({ sessionKey: webToken(NEWCOMER) });
			expect(res.status).toBe(200);
			expect(await res.json()).toMatchObject({
				steamId: NEWCOMER,
				linked: true,
				access: { gameCount: 1 }
			});
			expect(await linkedSteamId()).toBe(NEWCOMER);
		} finally {
			if (originalSteamKey === undefined) delete process.env.STEAM_API_KEY;
			else process.env.STEAM_API_KEY = originalSteamKey;
		}
	});

	it('serves a Steam library without the games its owner hid, and with adult games only when its owner shows them', async () => {
		const originalSteamKey = process.env.STEAM_API_KEY;
		process.env.STEAM_API_KEY = 'test-steam-key';
		const OWNER = '76561198000000310';
		const STRANGER = '76561198000000320';
		const VIEWER = '76561198000000330';

		const owner = await signUpAndGetCookie('Chooser', 'chooser@example.com');
		await deps.db.insert(externalAccounts).values({
			id: 'ext-chooser',
			userId: owner.userId,
			provider: 'steam',
			providerAccountId: OWNER,
			createdAt: Date.now()
		});
		const adultListing = {
			title: 'Adult Game',
			description: null,
			images: [],
			requirements: {},
			tags: [],
			price: null,
			kind: 'game' as const,
			isNsfw: true,
			providerMeta: { isNsfw: true, contentDescriptorIds: [3] }
		};
		await upsertListings(deps, 'steam', [{ ...adultListing, storeGameId: '9001' }]);

		const library = [
			{ appid: 620, name: 'Portal 2' },
			{ appid: 9001, name: 'Adult Game' },
			{ appid: 9002, name: 'Embarrassing Game' }
		];
		fakeFetch = (async (input: string | URL | Request) => {
			const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
			if (url.includes('GetOwnedGames')) {
				return Response.json({ response: { game_count: library.length, games: library } });
			}
			if (url.includes('ISteamUser/GetFriendList')) {
				return Response.json({ friendslist: { friends: [{ steamid: VIEWER }] } });
			}
			throw new Error(`Unexpected fetch in test: ${url}`);
		}) as typeof fetch;

		const asOwner = (path: string, method: string, body?: unknown) =>
			api.request(path, {
				method,
				headers: { cookie: owner.cookie, 'content-type': 'application/json' },
				body: body === undefined ? undefined : JSON.stringify(body)
			});

		try {
			// Nobody chose for an account outside QuickCoop: adult games stay out.
			expect(await steamLibraryNames(STRANGER, steamProofCookie(STRANGER))).toEqual([
				'Portal 2',
				'Embarrassing Game'
			]);

			expect(
				(await asOwner('/api/me/hidden-games', 'POST', { name: 'Embarrassing Game™' })).status
			).toBe(200);
			// Hidden for the owner too, and for a friend.
			expect(await steamLibraryNames(OWNER, owner.cookie)).toEqual(['Portal 2']);
			expect(await steamLibraryNames(OWNER, steamProofCookie(VIEWER))).toEqual(['Portal 2']);

			expect(
				(await asOwner('/api/me/game-visibility', 'PATCH', { showAdultGames: true })).status
			).toBe(200);
			expect(await steamLibraryNames(OWNER, steamProofCookie(VIEWER))).toEqual([
				'Portal 2',
				'Adult Game'
			]);

			const listed = (await (await asOwner('/api/me/game-visibility', 'GET')).json()) as {
				hiddenGames: Array<{ matchKey: string; name: string }>;
			};
			expect(listed.hiddenGames.map((g) => g.name)).toEqual(['Embarrassing Game™']);
			const key = encodeURIComponent(listed.hiddenGames[0].matchKey);
			expect((await asOwner(`/api/me/hidden-games/${key}`, 'DELETE')).status).toBe(200);
			expect(await steamLibraryNames(OWNER, steamProofCookie(VIEWER))).toHaveLength(3);
		} finally {
			if (originalSteamKey === undefined) delete process.env.STEAM_API_KEY;
			else process.env.STEAM_API_KEY = originalSteamKey;
		}
	});

	it("returns the friends' games read with the viewer's access without what each owner hid, and keeps none of them", async () => {
		const originalSteamKey = process.env.STEAM_API_KEY;
		process.env.STEAM_API_KEY = 'test-steam-key';
		const VIEWER = '76561198000000510';
		const CHOOSER = '76561198000000520';
		const STRANGER = '76561198000000530';
		const CLOSED = '76561198000000540';
		const token = webToken(VIEWER);

		const viewer = await signUpAndGetCookie('Viewer', 'viewer-friends@example.com');
		const chooser = await signUpAndGetCookie('Chooser', 'chooser-friends@example.com');
		await deps.db.insert(externalAccounts).values([
			{
				id: 'ext-viewer-friends',
				userId: viewer.userId,
				provider: 'steam',
				providerAccountId: VIEWER,
				createdAt: Date.now()
			},
			{
				id: 'ext-chooser-friends',
				userId: chooser.userId,
				provider: 'steam',
				providerAccountId: CHOOSER,
				createdAt: Date.now()
			}
		]);
		await upsertListings(deps, 'steam', [
			{
				storeGameId: '9301',
				title: 'Adult Game',
				description: null,
				images: [],
				requirements: {},
				tags: [],
				price: null,
				kind: 'game',
				isNsfw: true,
				providerMeta: { isNsfw: true, contentDescriptorIds: [3] }
			}
		]);
		const hide = await api.request('/api/me/hidden-games', {
			method: 'POST',
			headers: { cookie: chooser.cookie, 'content-type': 'application/json' },
			body: JSON.stringify({ name: 'Secret Game' })
		});
		expect(hide.status).toBe(200);

		const libraries: Record<string, Array<{ appid: number; name: string }>> = {
			[VIEWER]: [{ appid: 620, name: 'Portal 2' }],
			[CHOOSER]: [
				{ appid: 620, name: 'Portal 2' },
				{ appid: 9302, name: 'Secret Game' }
			],
			[STRANGER]: [
				{ appid: 440, name: 'Team Fortress 2' },
				{ appid: 9301, name: 'Adult Game' }
			]
		};
		fakeFetch = (async (input: string | URL | Request) => {
			const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
			if (url.includes('GetOwnedGames') && url.includes(`access_token=${token}`)) {
				const steamId = new URL(url).searchParams.get('steamid') ?? '';
				const owned = libraries[steamId];
				// Steam answers an empty response for a library it does not show to this viewer.
				return Response.json({ response: owned ? { game_count: owned.length, games: owned } : {} });
			}
			if (url.includes('IFriendsListService/GetFriendsList')) {
				return Response.json({
					response: {
						friendslist: {
							friends: [CHOOSER, STRANGER, CLOSED].map((id) => ({
								ulfriendid: id,
								efriendrelationship: 3
							}))
						}
					}
				});
			}
			if (url.includes('GetFamilyGroupForUser')) return Response.json({ response: {} });
			if (url.includes('GetPlayerSummaries')) return Response.json({ response: { players: [] } });
			throw new Error(`Unexpected fetch in test: ${url}`);
		}) as typeof fetch;

		try {
			const res = await api.request('/api/steam/access', {
				method: 'POST',
				headers: { cookie: viewer.cookie, 'content-type': 'application/json' },
				body: JSON.stringify({ sessionKey: token })
			});
			expect(res.status).toBe(200);
			const body = (await res.json()) as {
				friendLibraries: Array<{ steamId: string; games: Array<{ name: string }> }>;
			};
			const byFriend = Object.fromEntries(
				body.friendLibraries.map((f) => [f.steamId, f.games.map((g) => g.name)])
			);
			// What a QuickCoop friend hid, and adult games of someone who never chose, stay out.
			expect(byFriend).toEqual({ [CHOOSER]: ['Portal 2'], [STRANGER]: ['Team Fortress 2'] });

			const tables = await client.execute(
				"SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'"
			);
			for (const row of tables.rows) {
				const rows = await client.execute(`SELECT * FROM "${String(row.name)}"`);
				expect(JSON.stringify(rows.rows)).not.toContain('Team Fortress 2');
			}
		} finally {
			if (originalSteamKey === undefined) delete process.env.STEAM_API_KEY;
			else process.env.STEAM_API_KEY = originalSteamKey;
		}
	});

	it('reads the games of a player without an account and of their friends with their own key, for their browser only', async () => {
		const originalSteamKey = process.env.STEAM_API_KEY;
		process.env.STEAM_API_KEY = 'test-steam-key';
		const PLAYER = '76561198000000610';
		const FRIEND = '76561198000000620';
		const OTHER = '76561198000000630';
		const userKey = 'ABCDEF0123456789ABCDEF0123456789';
		await upsertListings(deps, 'steam', [
			steamListing('620', 'Portal 2', false),
			steamListing('9401', 'Adult Game', true)
		]);

		const libraries: Record<string, Array<{ appid: number; name: string }>> = {
			[PLAYER]: [
				{ appid: 620, name: 'Portal 2' },
				{ appid: 9401, name: 'Adult Game' }
			],
			[FRIEND]: [{ appid: 440, name: 'Team Fortress 2' }]
		};
		fakeFetch = (async (input: string | URL | Request) => {
			const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
			const params = new URL(url).searchParams;
			if (url.includes('GetOwnedGames') && params.get('key') === userKey) {
				const owned = libraries[params.get('steamid') ?? ''];
				return Response.json({ response: owned ? { game_count: owned.length, games: owned } : {} });
			}
			if (url.includes('ISteamUser/GetFriendList') && params.get('key') === userKey) {
				return Response.json({ friendslist: { friends: [{ steamid: FRIEND }] } });
			}
			if (url.includes('GetPlayerSummaries')) {
				return Response.json({
					response: {
						players: [{ steamid: FRIEND, personaname: 'Friend', communityvisibilitystate: 1 }]
					}
				});
			}
			throw new Error(`Unexpected fetch in test: ${url}`);
		}) as typeof fetch;

		try {
			// The account read is the one this browser signed in to through Steam.
			expect((await browserSteamRead(null, { apiKey: userKey })).status).toBe(401);
			expect(
				(await browserSteamRead(steamProofCookie(PLAYER), { sessionKey: webToken(OTHER) })).status
			).toBe(403);

			const res = await browserSteamRead(steamProofCookie(PLAYER), { apiKey: userKey });
			expect(res.status).toBe(200);
			const body = (await res.json()) as {
				games: Array<{ name: string }>;
				friends: Array<{ steamId: string }>;
				friendLibraries: Array<{ steamId: string; games: Array<{ name: string }> }>;
			};
			// Adult games stay out for someone who never chose to show them.
			expect(body.games.map((g) => g.name)).toEqual(['Portal 2']);
			expect(body.friends.map((f) => f.steamId)).toEqual([FRIEND]);
			expect(body.friendLibraries).toEqual([
				{ steamId: FRIEND, games: [expect.objectContaining({ name: 'Team Fortress 2' })] }
			]);

			const tables = await client.execute(
				"SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'"
			);
			for (const row of tables.rows) {
				const rows = JSON.stringify(
					(await client.execute(`SELECT * FROM "${String(row.name)}"`)).rows
				);
				expect(rows).not.toContain('Team Fortress 2');
				expect(rows).not.toContain(userKey);
				expect(rows).not.toContain(PLAYER);
			}
		} finally {
			if (originalSteamKey === undefined) delete process.env.STEAM_API_KEY;
			else process.env.STEAM_API_KEY = originalSteamKey;
		}
	});

	it('reads again from Steam a game flagged as adult for its age rating alone, and counts it', async () => {
		const originalSteamKey = process.env.STEAM_API_KEY;
		process.env.STEAM_API_KEY = 'test-steam-key';
		const PLAYER = '76561198000000410';
		// Saved by the earlier rule: an 18+ rating made it adult, and no descriptors were kept.
		await upsertListings(deps, 'steam', [
			{
				storeGameId: '9100',
				title: 'Gory Shooter',
				description: null,
				images: [],
				requirements: {},
				tags: [],
				price: null,
				kind: 'game',
				isNsfw: true,
				providerMeta: { appId: 9100, isNsfw: true }
			}
		]);
		fakeFetch = (async (input: string | URL | Request) => {
			const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
			if (url.includes('GetOwnedGames')) {
				return Response.json({
					response: { game_count: 1, games: [{ appid: 9100, name: 'Gory Shooter' }] }
				});
			}
			if (url.includes('appdetails')) {
				return Response.json({
					'9100': {
						success: true,
						data: {
							type: 'game',
							name: 'Gory Shooter',
							required_age: 18,
							content_descriptors: { ids: [2, 5] },
							categories: [{ id: 9, description: 'Co-op' }]
						}
					}
				});
			}
			throw new Error(`Unexpected fetch in test: ${url}`);
		}) as typeof fetch;

		try {
			const res = await api.request(`/api/steam/library?steamId=${PLAYER}`, {
				headers: { cookie: steamProofCookie(PLAYER) }
			});
			expect(res.status).toBe(200);
			const body = (await res.json()) as { games: Array<{ name: string }> };
			expect(body.games.map((g) => g.name)).toEqual(['Gory Shooter']);
			const [row] = await deps.db.select().from(games).where(eq(games.name, 'Gory Shooter'));
			expect(row.isNsfw).toBe(false);
		} finally {
			if (originalSteamKey === undefined) delete process.env.STEAM_API_KEY;
			else process.env.STEAM_API_KEY = originalSteamKey;
		}
	});

	it('serves saved games and friends when Steam keeps them private, and refuses a key that cannot see the library', async () => {
		const originalSteamKey = process.env.STEAM_API_KEY;
		process.env.STEAM_API_KEY = 'test-steam-key';
		const OWNER = '76561198000000210';
		const VIEWER = '76561198000000220';
		const USER_KEY = 'ABCDEF0123456789ABCDEF0123456789';
		let keyReadsLibrary = true;

		const owner = await signUpAndGetCookie('Saver', 'saver@example.com');
		await deps.db.insert(externalAccounts).values({
			id: 'ext-saver',
			userId: owner.userId,
			provider: 'steam',
			providerAccountId: OWNER,
			createdAt: Date.now()
		});

		fakeFetch = (async (input: string | URL | Request) => {
			const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
			const withUserKey = url.includes(`key=${USER_KEY}`);
			if (url.includes('GetOwnedGames')) {
				if (withUserKey && keyReadsLibrary) {
					return Response.json({
						response: {
							game_count: 1,
							games: [{ appid: 570, name: 'Dota 2', playtime_forever: 90 }]
						}
					});
				}
				// The server's key, or a key of another account, sees nothing of a private library.
				return Response.json({ response: {} });
			}
			if (url.includes('ISteamUser/GetFriendList')) {
				if (withUserKey) return Response.json({ friendslist: { friends: [{ steamid: VIEWER }] } });
				return new Response('', { status: 401 });
			}
			if (url.includes('GetPlayerSummaries')) {
				const asked = new URL(url).searchParams.get('steamids')?.split(',') ?? [];
				return Response.json({
					response: {
						players: asked.map((steamid) => ({
							steamid,
							personaname: steamid,
							communityvisibilitystate: 1
						}))
					}
				});
			}
			throw new Error(`Unexpected fetch in test: ${url}`);
		}) as typeof fetch;

		const readWithKey = () =>
			api.request('/api/steam/access', {
				method: 'POST',
				headers: { cookie: owner.cookie, 'content-type': 'application/json' },
				body: JSON.stringify({ apiKey: USER_KEY.toLowerCase() })
			});

		try {
			// Nothing saved yet: Steam keeps the viewer's friend list private, so OWNER is a stranger.
			expect(await libraryStatus(OWNER, steamProofCookie(VIEWER))).toBe(403);

			const saved = await readWithKey();
			expect(saved.status).toBe(200);
			const access = (
				(await saved.json()) as { access: { gameCount: number; friendCount: number } }
			).access;
			expect(access).toMatchObject({ gameCount: 1, friendCount: 1 });

			// OWNER's saved friend list now makes VIEWER their friend, and the saved games answer.
			const res = await api.request(`/api/steam/library?steamId=${OWNER}&enrich=false`, {
				headers: { cookie: steamProofCookie(VIEWER) }
			});
			expect(res.status).toBe(200);
			const library = (await res.json()) as {
				isPrivate: boolean;
				savedAt: number | null;
				games: Array<{ appId: number; playtimeMinutes: number }>;
			};
			expect(library.isPrivate).toBe(false);
			expect(library.savedAt).not.toBeNull();
			expect(library.games).toEqual([expect.objectContaining({ appId: 570, playtimeMinutes: 90 })]);

			// The owner's private friend list still loads, from the saved read.
			const friends = await api.request(`/api/steam/friends?steamId=${OWNER}`, {
				headers: { cookie: owner.cookie }
			});
			expect(friends.status).toBe(200);
			const friendList = (await friends.json()) as {
				isPrivate: boolean;
				friends: Array<{ steamId: string }>;
			};
			expect(friendList.isPrivate).toBe(false);
			expect(friendList.friends.map((f) => f.steamId)).toEqual([VIEWER]);

			// A key of another account cannot see the library, and the saved read stays.
			keyReadsLibrary = false;
			expect((await readWithKey()).status).toBe(400);
			expect(await libraryStatus(OWNER, steamProofCookie(VIEWER))).toBe(200);

			// Disconnecting Steam drops the saved read.
			await api.request('/api/steam/disconnect', {
				method: 'POST',
				headers: { cookie: owner.cookie }
			});
			deps.memoryCache.clear();
			expect(await libraryStatus(OWNER, steamProofCookie(VIEWER))).toBe(403);
		} finally {
			if (originalSteamKey === undefined) delete process.env.STEAM_API_KEY;
			else process.env.STEAM_API_KEY = originalSteamKey;
		}
	});

	it('links a Steam sign-in only in the browser that started it', async () => {
		const ana = await signUpAndGetCookie('Ana', 'ana@example.com');
		fakeFetch = steamConfirmsSignatures;

		const start = await api.request('http://localhost:5173/api/steam/login', {
			headers: { cookie: ana.cookie }
		});
		expect(start.status).toBe(302);
		const stateCookie = extractCookies(start);
		const returnTo = new URL(start.headers.get('location') ?? '').searchParams.get(
			'openid.return_to'
		);
		expect(stateCookie).toContain('qcoop_steam_state=');
		const callback = `${returnTo}&${steamAnswer(returnTo ?? '', '76561190000000021')}`;

		// Someone else's answer opened in Ana's browser, which never started a sign-in.
		const slipped = await api.request(callback, { headers: { cookie: ana.cookie } });
		expect(await slipped.text()).toContain('steam-auth-error');
		expect(await linkedAccountIds()).toEqual([]);

		const finished = await api.request(callback, {
			headers: { cookie: `${ana.cookie}; ${stateCookie}` }
		});
		expect(await finished.text()).toContain('steam-auth-success');
		expect(await linkedAccountIds()).toEqual(['76561190000000021']);
	});

	it("accepts only recent Steam answers with the account fields under Steam's signature", async () => {
		fakeFetch = steamConfirmsSignatures;
		const returnTo = 'http://localhost:5173/api/steam/callback?state=abc';
		const verify = (changes: Record<string, string> = {}) =>
			verifySteamOpenIdCallback(
				deps,
				steamAnswer(returnTo, '76561190000000022', changes),
				returnTo
			);

		expect(await verify()).toBe('76561190000000022');
		expect(
			await verify({ 'openid.signed': 'signed,op_endpoint,identity,return_to,response_nonce' })
		).toBeNull();
		expect(
			await verify({ 'openid.identity': 'https://steamcommunity.com/openid/id/76561190000000023' })
		).toBeNull();
		const tenMinutesAgo = new Date(Date.now() - 10 * 60_000).toISOString().slice(0, 19);
		expect(await verify({ 'openid.response_nonce': `${tenMinutesAgo}Zn0nce` })).toBeNull();
	});

	it('keeps a second account apart from every main account, from other users and to three per store', async () => {
		const ana = await signUpAndGetCookie('Ana', 'ana@example.com');
		const ben = await signUpAndGetCookie('Ben', 'ben@example.com');
		await saveExternalAccount(deps, ana.userId, 'steam', '76561190000000001');
		await saveExternalAccount(deps, ben.userId, 'steam', '76561190000000002');
		expect(
			await secondAccountProblem(
				saveSecondaryAccount(deps, ana.userId, 'steam', '76561190000000001', null)
			)
		).toBe('main-account');
		expect(
			await secondAccountProblem(
				saveSecondaryAccount(deps, ana.userId, 'steam', '76561190000000002', null)
			)
		).toBe('taken');

		for (const id of ['76561190000000011', '76561190000000012', '76561190000000013']) {
			await saveSecondaryAccount(deps, ana.userId, 'steam', id, null);
		}
		// Adding one she already has again only refreshes it.
		await saveSecondaryAccount(deps, ana.userId, 'steam', '76561190000000011', 'Alt');
		expect(
			await secondAccountProblem(
				saveSecondaryAccount(deps, ana.userId, 'steam', '76561190000000014', null)
			)
		).toBe('limit');
		expect(
			await secondAccountProblem(
				saveSecondaryAccount(deps, ben.userId, 'steam', '76561190000000011', null)
			)
		).toBe('taken');
		// The cap is per store.
		await saveSecondaryAccount(deps, ana.userId, 'epic', 'epic-ana-alt', null);
		expect((await listSecondaryAccounts(deps, ana.userId)).map((a) => a.displayName)).toEqual([
			'Alt',
			null,
			null,
			null
		]);

		// Nobody can link a second account as their main one, its owner included.
		await expect(
			saveExternalAccount(deps, ben.userId, 'steam', '76561190000000012')
		).rejects.toBeInstanceOf(DuplicateAccountLinkError);
		await expect(saveExternalAccount(deps, ana.userId, 'epic', 'epic-ana-alt')).rejects.toThrow(
			/one of your additional accounts/
		);
	});

	it('reads a second Epic account once, revokes its session and shares its games only with friends', async () => {
		const ana = await signUpAndGetCookie('Ana', 'ana@example.com');
		const ben = await signUpAndGetCookie('Ben', 'ben@example.com');
		const cleo = await signUpAndGetCookie('Cleo', 'cleo@example.com');
		await saveEpicSnapshot(deps, ana.userId, {
			accountId: 'epic-ana',
			displayName: 'Ana',
			friends: [{ accountId: 'epic-ben', displayName: 'Ben' }],
			friendsSynced: true,
			syncedAt: 1
		});
		await saveEpicSnapshot(deps, ben.userId, {
			accountId: 'epic-ben',
			displayName: 'Ben',
			friends: [{ accountId: 'epic-ana', displayName: 'Ana' }],
			friendsSynced: true,
			syncedAt: 1
		});

		const ALT_CODE = 'a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1';
		const MAIN_CODE = 'b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2';
		const revoked: string[] = [];
		const epicAccount: Record<string, { token: string; accountId: string }> = {
			[ALT_CODE]: { token: 'alt-token', accountId: 'epic-ana-alt' },
			[MAIN_CODE]: { token: 'main-token', accountId: 'epic-ana' }
		};
		fakeFetch = (async (input: string | URL | Request, init?: RequestInit) => {
			const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
			if (url.includes('/account/api/oauth/token')) {
				const code = new URLSearchParams(String(init?.body ?? '')).get('code') ?? '';
				const found = epicAccount[code];
				return jsonResponse({
					access_token: found.token,
					expires_in: 7200,
					account_id: found.accountId,
					displayName: 'Ana Alt'
				});
			}
			if (url.includes('/sessions/kill/')) {
				revoked.push(decodeURIComponent(url.split('/sessions/kill/')[1] ?? ''));
				return new Response(null, { status: 204 });
			}
			if (url.includes('/library/api/public/items')) {
				return jsonResponse({
					records: [
						{
							namespace: 'ns-alt',
							catalogItemId: 'cat-alt-1',
							appName: 'AltOne',
							metadata: { title: 'Alt Game One' }
						},
						{
							namespace: 'ns-alt',
							catalogItemId: 'cat-alt-2',
							appName: 'AltTwo',
							metadata: { title: 'Alt Game Two' }
						}
					]
				});
			}
			if (url.includes('/catalog/api/shared/bulk/items')) {
				const ids = new URL(url).searchParams.getAll('id');
				const titles: Record<string, string> = {
					'cat-alt-1': 'Alt Game One',
					'cat-alt-2': 'Alt Game Two'
				};
				return jsonResponse(Object.fromEntries(ids.map((id) => [id, { id, title: titles[id] }])));
			}
			if (url.includes('store-content.ak.epicgames.com')) return jsonResponse({});
			throw new Error(`Unexpected fetch in test: ${url}`);
		}) as typeof fetch;

		const addEpic = (cookie: string, authorizationCode: string) =>
			api.request('http://localhost:5173/api/secondary-accounts/epic', {
				method: 'POST',
				headers: { 'content-type': 'application/json', cookie },
				body: JSON.stringify({ authorizationCode })
			});

		// Her main Epic account is refused, its session revoked and nothing kept.
		const refused = await addEpic(ana.cookie, MAIN_CODE);
		expect(refused.status).toBe(409);
		expect(revoked).toEqual(['main-token']);
		expect(await deps.db.select().from(secondaryAccountGames)).toEqual([]);

		const added = await addEpic(ana.cookie, ALT_CODE);
		expect(added.status).toBe(200);
		const { account } = (await added.json()) as { account: { id: string; gamesCount: number } };
		expect(account.gamesCount).toBe(2);
		expect(revoked).toEqual(['main-token', 'alt-token']);
		const rows = await client.execute('SELECT * FROM secondary_accounts');
		expect(JSON.stringify(rows.rows)).not.toContain('alt-token');

		const of = (cookie: string) =>
			api.request(`http://localhost:5173/api/secondary-accounts/of/${ana.userId}`, {
				headers: { cookie }
			});
		const forBen = (await (await of(ben.cookie)).json()) as { epic: Array<{ name: string }> };
		expect(forBen.epic.map((g) => g.name).toSorted()).toEqual(['Alt Game One', 'Alt Game Two']);
		expect((await of(cleo.cookie)).status).toBe(403);

		const removed = await api.request(
			`http://localhost:5173/api/secondary-accounts/${account.id}`,
			{ method: 'DELETE', headers: { cookie: ana.cookie } }
		);
		expect(removed.status).toBe(200);
		expect(await deps.db.select().from(secondaryAccountGames)).toEqual([]);
	});

	it('mergeEnrichedMetadata keeps an existing rating and Steam enrichment fills only unrated games', async () => {
		const ratedTarget = {
			tags: ['Puzzle'],
			coopModes: ['Online Co-op'],
			rating: 95 as number | null,
			maxPlayers: null as string | null,
			price: null
		};
		mergeEnrichedMetadata(ratedTarget, {
			tags: ['Puzzle', 'Sci-Fi'],
			coopModes: ['Online Co-op', 'Split Screen'],
			rating: 72,
			maxPlayers: 'Up to 2 players'
		});
		expect(ratedTarget.rating).toBe(95);
		expect(ratedTarget.tags).toEqual(['Puzzle', 'Sci-Fi']);
		expect(ratedTarget.coopModes).toEqual(['Online Co-op', 'Split Screen']);
		expect(ratedTarget.maxPlayers).toBe('Up to 2 players');

		const originalClientId = process.env.IGDB_CLIENT_ID;
		const originalClientSecret = process.env.IGDB_CLIENT_SECRET;
		process.env.IGDB_CLIENT_ID = 'test-igdb-id';
		process.env.IGDB_CLIENT_SECRET = 'test-igdb-secret';

		fakeFetch = (async (input: string | URL | Request) => {
			const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
			if (url.includes('appdetails?appids=620')) {
				return Response.json({
					'620': {
						success: true,
						data: {
							name: 'Portal 2',
							type: 'game',
							metacritic: { score: 95 },
							genres: [{ description: 'Puzzle' }],
							categories: [
								{ id: 38, description: 'Online Co-op' },
								{ id: 62, description: 'Family Sharing' }
							]
						}
					}
				});
			}
			if (url.includes('appdetails?appids=999')) {
				return Response.json({
					'999': {
						success: true,
						data: {
							name: 'Unrated Co-op',
							type: 'game',
							genres: [{ description: 'Action' }],
							categories: [{ description: 'Online Co-op' }]
						}
					}
				});
			}
			if (url.includes('id.twitch.tv/oauth2/token')) {
				return Response.json({ access_token: 'igdb-test-token', expires_in: 3600 });
			}
			if (url.includes('api.igdb.com/v4/games')) {
				return Response.json([
					{
						name: 'Unrated Co-op',
						total_rating: 83.6,
						genres: [{ name: 'Indie' }],
						multiplayer_modes: [{ onlinecoop: true, onlinecoopmax: 4 }]
					}
				]);
			}
			throw new Error(`Unexpected fetch in test: ${url}`);
		}) as typeof fetch;

		try {
			const { games: loaded } = await buildSteamGameDetails(deps, [620, 999]);
			const portal = loaded.find((g) => g.appId === 620);
			const unrated = loaded.find((g) => g.appId === 999);
			expect(portal?.rating).toBe(95);
			expect(unrated?.rating).toBe(84);
			expect(unrated?.tags).toEqual(expect.arrayContaining(['Action', 'Online Co-op', 'Indie']));
			// Steam Families can lend Portal 2 (store category 62) but not the unrated game.
			const listings = await getCachedListings(deps, 'steam', ['620', '999']);
			expect(listings.get('620')?.providerMeta.familySharing).toBe(true);
			expect(listings.get('999')?.providerMeta.familySharing).toBe(false);
		} finally {
			if (originalClientId === undefined) delete process.env.IGDB_CLIENT_ID;
			else process.env.IGDB_CLIENT_ID = originalClientId;
			if (originalClientSecret === undefined) delete process.env.IGDB_CLIENT_SECRET;
			else process.env.IGDB_CLIENT_SECRET = originalClientSecret;
		}
	});
});

describe('database migrations', () => {
	it('upgrades a database created before migrations without recreating its tables', async () => {
		const legacy = createClient({ url: ':memory:' });
		const baselineSql = readFileSync('drizzle/0000_baseline.sql', 'utf8');
		await legacy.executeMultiple(baselineSql.replaceAll('--> statement-breakpoint', ''));
		// Databases from before `friends_json` lack the column the old startup code added later.
		await legacy.execute('ALTER TABLE external_accounts DROP COLUMN friends_json');
		await legacy.execute(
			"INSERT INTO user (id, name, email, created_at, updated_at) VALUES ('u1', 'Ana', 'ana@example.com', 0, 0)"
		);

		await runMigrations(legacy);
		await runMigrations(legacy);

		const columns = await legacy.execute('PRAGMA table_info(external_accounts)');
		expect(columns.rows.map((row) => row.name)).toContain('friends_json');
		const users = await legacy.execute('SELECT name FROM user');
		expect(users.rows.map((row) => row.name)).toEqual(['Ana']);
		const journal = JSON.parse(readFileSync('drizzle/meta/_journal.json', 'utf8')) as {
			entries: unknown[];
		};
		const history = await legacy.execute('SELECT COUNT(*) AS n FROM "__drizzle_migrations"');
		expect(Number(history.rows[0].n)).toBe(journal.entries.length);
		legacy.close();
	});
});
