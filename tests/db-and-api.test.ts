import { createClient, type Client } from '@libsql/client';
import { count, eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getAuth } from '../src/lib/server/auth';
import { createApi } from '../src/lib/server/api';
import { createServerDeps, type ServerDeps } from '../src/lib/server/deps';
import {
	getCachedListings,
	getCatalogRecommendations,
	upsertListings
} from '../src/lib/server/db/catalog';
import {
	listSecondaryAccounts,
	saveEpicSnapshot,
	saveExternalAccount,
	saveSecondaryAccount
} from '../src/lib/server/db/accounts';
import { deleteCache, getCache, setCache } from '../src/lib/server/db/kv-cache';
import { saveSteamAccess } from '../src/lib/server/db/steam-access';
import {
	account as accountTable,
	externalAccounts,
	gameListings,
	games,
	hiddenGames,
	kvCache,
	secondaryAccountGames,
	secondaryAccounts,
	secondarySteamGames,
	session,
	steamAccess,
	steamAccessFriends,
	steamAccessGames,
	steamFamilyApps,
	steamFamilyGroups,
	steamFamilyMembers,
	user,
	userGames
} from '../src/lib/server/db/schema';
import { DomainError } from '../src/lib/server/errors';
import {
	buildSteamGameDetails,
	verifySteamOpenIdCallback
} from '../src/lib/server/providers/steam';
import { webToken } from '../src/lib/server/simulated/steam';
import {
	expectDbNotToContain,
	extractCookies,
	makeListing,
	mockEpicApi,
	mockSteamApi,
	refuseFetch,
	secondAccountProblem,
	steamAnswer,
	steamConfirmsSignatures,
	steamPlayersResponse,
	steamProofCookie
} from './helpers';

let deps: ServerDeps;
let api: ReturnType<typeof createApi>;
let fakeFetch: typeof fetch;

type ReqOptions = {
	method?: string;
	body?: unknown;
	cookie?: string;
	headers?: Record<string, string>;
};

function req(path: string, { method = 'GET', body, cookie, headers }: ReqOptions = {}) {
	return api.request(path, {
		method,
		headers: {
			...(cookie ? { cookie } : {}),
			...(body !== undefined ? { 'content-type': 'application/json' } : {}),
			...headers
		},
		body: body === undefined ? undefined : JSON.stringify(body)
	});
}

async function reqJson(path: string, opts?: ReqOptions) {
	const res = await req(path, opts);
	return { res, body: await res.json() };
}

async function signUpAndGetCookie(
	name: string,
	email: string
): Promise<{ cookie: string; userId: string }> {
	const res = await req('http://localhost:5173/api/auth/sign-up/email', {
		method: 'POST',
		headers: { origin: 'http://localhost:5173' },
		body: { name, email, password: 'Password123!' }
	});
	expect(res.status).toBe(200);
	const body = await res.json();
	return { cookie: extractCookies(res), userId: body.user.id as string };
}

async function linkedAccountIds(): Promise<string[]> {
	return (await deps.db.select().from(externalAccounts)).map((a) => a.providerAccountId);
}

async function steamLibraryNames(steamId: string, cookie: string): Promise<string[]> {
	const { res, body } = await reqJson(`/api/steam/library?steamId=${steamId}&enrich=false`, {
		cookie
	});
	expect(res.status).toBe(200);
	return body.games.map((g: { name: string }) => g.name);
}

async function libraryStatus(steamId: string, cookie?: string): Promise<number> {
	return (await req(`/api/steam/library?steamId=${steamId}&enrich=false`, { cookie })).status;
}

async function regionalPrices(
	currency: string
): Promise<Record<string, { formatted: string } | null>> {
	const { res, body } = await reqJson(`/api/steam/prices?currency=${currency}&appids=620,570,99`);
	expect(res.status).toBe(200);
	return body.prices;
}

describe('Turso/libSQL persistence & Hono API', () => {
	let client: Client;

	beforeEach(async () => {
		vi.stubEnv('STEAM_API_KEY', 'test-steam-key');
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
		vi.unstubAllEnvs();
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
			makeListing('620', 'Portal 2', {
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
				providerMeta: { appId: 620 }
			})
		]);

		const canonicalGameId = (await getCachedListings(deps, 'steam', ['620'])).get('620')!.gameId;

		await upsertListings(deps, 'epic', [
			makeListing('epic-portal-2', 'Portal 2!', {
				images: [{ type: 'portrait', url: 'https://epic.cdn/portal2.jpg' }],
				tags: ['Sci-Fi'],
				coopModes: ['Split Screen'],
				providerMeta: { epicNamespace: 'ns-portal', offerId: 'offer-1' }
			})
		]);

		const reupsertedIds = await upsertListings(deps, 'steam', [
			makeListing('620', 'Portal 2', {
				description: 'Updated description',
				images: [{ type: 'header', url: 'https://steam.cdn/portal2-v2.jpg' }],
				tags: ['First-Person'],
				coopModes: ['Online Co-op'],
				rating: 97,
				providerMeta: { refreshed: true }
			})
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

	it('a video or a logo that Epic lists first never becomes the cover', async () => {
		await upsertListings(deps, 'epic', [
			makeListing('epic-video', 'Video First', {
				images: [
					{ type: 'heroCarouselVideo', url: 'com.epicgames.video.qs://1?cover=x.jpg' },
					{ type: 'ProductLogo', url: 'https://cdn1.epicgames.com/logo.png' },
					{ type: 'OfferImageTall', url: 'https://cdn1.epicgames.com/tall.jpg' },
					{ type: 'OfferImageWide', url: 'https://cdn1.epicgames.com/wide.jpg' }
				]
			})
		]);
		const [game] = await deps.db.select().from(games).where(eq(games.name, 'Video First'));
		expect(game.primaryImageUrl).toBe('https://cdn1.epicgames.com/wide.jpg');
	});

	it('upsertListings keeps known requirements when a refresh only brings empty fields', async () => {
		const base = { tags: ['Co-op'], rating: null };
		await upsertListings(deps, 'steam', [
			makeListing('620', 'Portal 2', {
				...base,
				requirements: { os: 'Windows 10', memoryGb: 4, rawText: 'OS: Windows 10' }
			})
		]);
		await upsertListings(deps, 'steam', [
			makeListing('620', 'Portal 2', { ...base, requirements: { os: '', rawText: '' } })
		]);

		const cached = (await getCachedListings(deps, 'steam', ['620'])).get('620');
		expect(cached?.requirements).toMatchObject({ os: 'Windows 10', memoryGb: 4 });
	});

	it('GET /api/catalog/recommendations ranks Turso catalog candidates by tag overlap', async () => {
		await upsertListings(deps, 'steam', [
			makeListing('548430', 'Deep Rock Galactic', {
				description: 'Co-op mining shooter',
				images: [{ type: 'header', url: 'https://steam.cdn/drg.jpg' }],
				tags: ['Co-op', 'FPS', 'Sci-Fi'],
				rating: 95,
				price: {
					currency: 'USD',
					initial: 2999,
					final: 2999,
					discountPercent: 0,
					formatted: '$29.99'
				}
			}),
			makeListing('413150', 'Stardew Valley', {
				description: 'Relaxing farming RPG',
				images: [{ type: 'header', url: 'https://steam.cdn/sdv.jpg' }],
				tags: ['Farming', 'Co-op'],
				rating: 98,
				price: {
					currency: 'USD',
					initial: 1499,
					final: 1499,
					discountPercent: 0,
					formatted: '$14.99'
				}
			})
		]);

		const { res, body } = await reqJson('/api/catalog/recommendations?tags=Co-op,FPS');
		expect(res.status).toBe(200);
		expect(body.candidates.map((c: { name: string }) => c.name)).toEqual([
			'Deep Rock Galactic',
			'Stardew Valley'
		]);
	});

	it('getCatalogRecommendations finds older matching games beyond 150 recent rows, uses coopModes and ranked tag weights, and keeps Steam details across multi-store listings', async () => {
		// Insert an older high-scoring multi-store game (Epic first without price, Steam second with price)
		await upsertListings(deps, 'epic', [
			makeListing('epic-old-gem', 'Old Co-op Gem', {
				tags: ['FPS'],
				coopModes: ['Online Co-op'],
				rating: 90,
				price: null
			})
		]);
		await upsertListings(deps, 'steam', [
			makeListing('620', 'Old Co-op Gem', {
				tags: ['FPS'],
				coopModes: ['Online Co-op'],
				rating: 90,
				price: {
					currency: 'USD',
					initial: 1999,
					final: 1999,
					discountPercent: 0,
					formatted: '$19.99'
				}
			}),
			makeListing('700', 'Higher Rank Tag Match', {
				tags: ['Co-op'],
				rating: 80
			}),
			makeListing('701', 'Lower Rank Tag Match', {
				tags: ['Puzzle'],
				rating: 80
			}),
			makeListing('702', 'Adult Co-op Game', {
				tags: ['Co-op', 'FPS'],
				rating: 99,
				isNsfw: true
			})
		]);

		// Make those games older than 160 newly updated unrelated games
		await deps.db.update(games).set({ updatedAt: 1_000 });

		const filler = Array.from({ length: 160 }, (_, i) =>
			makeListing(String(50_000 + i), `Recent Unrelated ${i}`, {
				tags: ['Singleplayer'],
				rating: 50
			})
		);
		await upsertListings(deps, 'steam', filler);

		const recs = await getCatalogRecommendations(
			deps,
			['coop', 'shooter', 'online-coop', 'puzzle'],
			5
		);
		expect(recs.slice(0, 3).map((r) => r.name)).toEqual([
			'Old Co-op Gem',
			'Higher Rank Tag Match',
			'Lower Rank Tag Match'
		]);
		expect(recs.some((r) => r.name === 'Adult Co-op Game')).toBe(false);
		expect(recs[0]).toMatchObject({
			appId: 620,
			steamAppId: 620,
			price: '$19.99'
		});
		expect(recs[0].categories).toEqual(expect.arrayContaining(['shooter', 'online-coop']));
	});

	it('sends the Epic sign-in to the client ID the server exchanges codes with', async () => {
		vi.stubEnv('EPIC_CLIENT_ID', 'custom-client-id');
		const res = await req('/api/epic/auth/login');
		expect(res.status).toBe(302);
		const login = new URL(res.headers.get('location') ?? '');
		const redirect = new URL(login.searchParams.get('redirect_uri') ?? '');
		expect(redirect.searchParams.get('clientId')).toBe('custom-client-id');
	});

	it('GET & POST /api/admin/curate enforce CURATION_SECRET and backfill incomplete Epic listings', async () => {
		vi.stubEnv('CURATION_SECRET', 'test-curation-secret');
		const secretHeader = { 'x-curation-secret': 'test-curation-secret' };

		await upsertListings(deps, 'epic', [
			makeListing('epic-it-takes-two', 'It Takes Two', {
				description: 'Co-op adventure',
				tags: ['Adventure'],
				providerMeta: { epicNamespace: 'ns-itt', offerId: 'offer-itt' }
			})
		]);

		expect((await req('/api/admin/curate?provider=epic')).status).toBe(401);
		expect((await req('/api/admin/curate', { method: 'POST', body: { items: [] } })).status).toBe(
			401
		);

		const { res: listRes, body: listed } = await reqJson('/api/admin/curate?provider=epic', {
			headers: secretHeader
		});
		expect(listRes.status).toBe(200);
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

		const { res: patchRes, body: patchBody } = await reqJson('/api/admin/curate', {
			method: 'POST',
			headers: secretHeader,
			body: {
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
			}
		});
		expect(patchRes.status).toBe(200);
		expect(patchBody).toEqual({ updated: 1, notFound: 0 });

		const cached = (await getCachedListings(deps, 'epic', ['epic-it-takes-two'])).get(
			'epic-it-takes-two'
		);
		expect(cached?.rating).toBe(93);
		expect(cached?.price?.formatted).toBe('$19.99');
		expect(cached?.tags).toEqual(
			expect.arrayContaining(['Adventure', 'Online Co-op', 'Split Screen'])
		);

		const { body: afterList } = await reqJson('/api/admin/curate?provider=epic', {
			headers: secretHeader
		});
		expect(afterList.listings).toHaveLength(0);
		expect(afterList.summary.epic).toMatchObject({
			missingPrice: 0,
			missingRating: 0,
			missingImage: 1
		});

		const { body: missingImageRes } = await reqJson(
			'/api/admin/curate?provider=all&missing=image',
			{
				headers: secretHeader
			}
		);
		expect(missingImageRes.listings).toEqual([
			expect.objectContaining({
				storeGameId: 'epic-it-takes-two',
				missingFields: ['image']
			})
		]);
	});

	it('trusts the branch address of a preview, not only the one of its deployment', async () => {
		vi.stubEnv('VERCEL_URL', 'app-abc123.vercel.app');
		vi.stubEnv('VERCEL_BRANCH_URL', 'app-git-development.vercel.app');
		// Better Auth skips its origin check under test, so this asks it directly.
		const context = await getAuth(deps).$context;
		expect(context.isTrustedOrigin('https://app-git-development.vercel.app')).toBe(true);
		expect(context.isTrustedOrigin('https://app-abc123.vercel.app')).toBe(true);
		expect(context.isTrustedOrigin('https://elsewhere.vercel.app')).toBe(false);
	});

	it('resolves Better Auth sign-in sessions and guards unverified Steam link and anonymous Epic friend library', async () => {
		await signUpAndGetCookie('PlayerOne', 'player1@example.com');
		const signInRes = await req('http://localhost:5173/api/auth/sign-in/email', {
			method: 'POST',
			headers: { origin: 'http://localhost:5173' },
			body: { email: 'player1@example.com', password: 'Password123!' }
		});
		expect(signInRes.status).toBe(200);
		const cookie = extractCookies(signInRes);
		expect((await reqJson('/api/me', { cookie })).body.user).toMatchObject({
			email: 'player1@example.com',
			name: 'PlayerOne'
		});
		expect(
			(
				await req('/api/steam/link', {
					method: 'POST',
					cookie,
					body: { steamId: '76561198000000001' }
				})
			).status
		).toBe(403);
		expect((await req('/api/epic/friend-library/some-victim-user-id')).status).toBe(401);
	});

	it('keeps the currency a player chose, and refuses one Steam does not price in', async () => {
		const { cookie } = await signUpAndGetCookie('Shopper', 'shopper@example.com');
		const choose = (preferredCurrency: unknown, withCookie = cookie) =>
			req('/api/me/preferred-currency', {
				method: 'PUT',
				cookie: withCookie,
				body: { preferredCurrency }
			});
		const savedCurrency = async () => (await reqJson('/api/me', { cookie })).body.preferredCurrency;

		expect(await savedCurrency()).toBeNull();
		expect((await choose('clp')).status).toBe(200);
		expect(await savedCurrency()).toBe('CLP');

		expect((await choose('XXX')).status).toBe(400);
		expect((await choose('JPY', '')).status).toBe(401);
		expect(await savedCurrency()).toBe('CLP');

		expect((await choose(null)).status).toBe(200);
		expect(await savedCurrency()).toBeNull();
	});

	it('says Steam failed, not that nothing matched, when the store cannot be reached', async () => {
		const search = await req('/api/steam/search?term=portal');
		expect(search.status).toBe(502);
		expect((await search.json()).code).toBe('steam_search_failed');

		const requirements = await req('/api/steam/requirements?appId=620');
		expect(requirements.status).toBe(502);
		expect((await requirements.json()).code).toBe('steam_reqs_failed');
	});

	it('reads Steam prices in a currency from its store in one request and serves them again from the cache', async () => {
		const asked: string[] = [];
		fakeFetch = mockSteamApi({
			appDetails: (url, appIds) => {
				const cc = url.searchParams.get('cc');
				asked.push(`${cc}:${appIds}`);
				return Response.json({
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
			}
		});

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
		await upsertListings(deps, 'steam', [
			makeListing('620', 'Portal 2', {
				description: 'Co-op puzzle',
				images: [{ type: 'header', url: 'https://steam.cdn/620.jpg' }],
				requirements: {},
				tags: ['Puzzle', 'Co-op'],
				coopModes: ['Online Co-op'],
				providerMeta: { appId: 620, isNsfw: false }
			})
		]);

		fakeFetch = mockSteamApi({
			ownedGames: () =>
				Response.json({
					response: {
						game_count: 2,
						games: [
							{ appid: 620, name: 'Portal 2', playtime_forever: 120 },
							{ appid: 400, name: 'Portal', playtime_forever: 60 }
						]
					}
				}),
			appDetails: (_, appIds) =>
				appIds === '400'
					? Response.json({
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
						})
					: undefined
		});

		const ownerCookie = steamProofCookie('76561198000000001');
		const firstRes = await req('/api/steam/library?steamId=76561198000000001&stream=1', {
			cookie: ownerCookie
		});
		expect(firstRes.status).toBe(200);
		expect(firstRes.headers.get('content-type')).toContain('application/x-ndjson');

		const lines = (await firstRes.text())
			.trim()
			.split('\n')
			.map((line) => JSON.parse(line));
		expect(lines).toHaveLength(2);
		expect(lines[0]).toEqual({ type: 'progress', newGames: 1, batchSize: 1 });
		expect(lines[1]).toMatchObject({
			type: 'done',
			data: { steamId: '76561198000000001', isPrivate: false }
		});
		expect(lines[1].data.games.map((g: { appId: number }) => g.appId)).toEqual([620, 400]);

		// Second load: both games are now cached -> fast JSON response without streaming overhead
		const { res: secondRes, body: secondBody } = await reqJson(
			'/api/steam/library?steamId=76561198000000001&stream=1',
			{ cookie: ownerCookie }
		);
		expect(secondRes.status).toBe(200);
		expect(secondRes.headers.get('content-type')).toContain('application/json');
		expect(secondBody.games.map((g: { appId: number }) => g.appId)).toEqual([620, 400]);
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
		expect(rejected?.status === 'rejected' && rejected.reason).toBeInstanceOf(DomainError);
		expect(rejected?.status === 'rejected' && (rejected.reason as DomainError).code).toBe(
			'account_duplicate_other'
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

		let failFriendsForAlice = true;
		let bobListsAlice = false;
		let aliceDropGame39 = false;

		const aliceRecords = [
			...Array.from({ length: 40 }, (_, i) => ({
				namespace: `ns-${i}`,
				catalogItemId: `cat-game-${i}`,
				appName: `AppGame${i}`,
				metadata: { title: `Epic Game ${i}` }
			})),
			{
				namespace: 'ns-0',
				catalogItemId: 'cat-dlc-0',
				appName: 'AppGame0Dlc',
				metadata: { title: 'Epic Game 0 DLC' }
			}
		];

		const epic = mockEpicApi({
			codes: {
				[CODE_ALICE]: {
					token: 'secret-token-alice',
					refreshToken: 'secret-refresh-alice',
					accountId: 'epic-alice',
					displayName: 'AliceEpic',
					library: () =>
						aliceDropGame39
							? aliceRecords.filter((r) => r.catalogItemId !== 'cat-game-39')
							: aliceRecords
				},
				[CODE_BOB]: {
					token: 'secret-token-bob',
					refreshToken: 'secret-refresh-bob',
					accountId: 'epic-bob',
					displayName: 'BobEpic',
					library: () => [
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
				},
				[CODE_GUEST]: {
					token: 'secret-token-guest',
					refreshToken: 'secret-refresh-guest',
					accountId: 'epic-guest',
					displayName: 'GuestEpic',
					library: () => [
						{
							namespace: 'ns-guest',
							catalogItemId: 'cat-guest-1',
							appName: 'GuestGame',
							metadata: { title: 'Guest Co-op Game' }
						}
					]
				},
				[CODE_FAIL_LIB]: {
					token: 'secret-token-fail-lib',
					refreshToken: 'secret-refresh-fail-lib',
					accountId: 'epic-fail-lib',
					displayName: 'FailLibEpic',
					library: () => new Response('Epic library outage', { status: 503 })
				},
				[CODE_EXPIRED]: () =>
					Response.json(
						{ errorCode: 'errors.com.epicgames.account.oauth.authorization_code_not_found' },
						{ status: 400 }
					)
			},
			catalogItem: (id) => {
				if (id === 'cat-dlc-0') {
					return {
						id,
						title: 'Epic Game 0 DLC',
						mainGameItem: { id: 'cat-game-0', title: 'Epic Game 0' }
					};
				}
				if (id === 'cat-bob-dlc') {
					return {
						id,
						title: 'Bob DLC',
						mainGameItem: { id: 'cat-bob-1', title: 'Bob Base Game' }
					};
				}
				return { id, title: `Title ${id}` };
			},
			friends: (accountId) => {
				if (accountId === 'epic-alice') {
					return failFriendsForAlice
						? new Response('Upstream error', { status: 503 })
						: [{ accountId: 'epic-bob' }];
				}
				if (accountId === 'epic-bob') {
					return bobListsAlice ? [{ accountId: 'epic-alice' }] : [];
				}
				return [];
			}
		});
		fakeFetch = epic.fetch;
		const { killedTokens } = epic;
		const syncEpic = (authorizationCode: string, cookie?: string) =>
			req('http://localhost:5173/api/epic/sync', {
				method: 'POST',
				cookie,
				body: { authorizationCode }
			});

		const badCt = await req('http://localhost:5173/api/epic/sync', {
			method: 'POST',
			cookie: userA.cookie,
			headers: { 'content-type': 'text/plain' },
			body: { authorizationCode: CODE_ALICE }
		});
		expect(badCt.status).toBe(415);
		const malformed = await api.request('http://localhost:5173/api/epic/sync', {
			method: 'POST',
			headers: { cookie: userA.cookie, 'content-type': 'application/json' },
			body: '{bad'
		});
		expect(malformed.status).toBe(400);
		expect((await malformed.json()).code).toBe('epic_code_invalid');
		expect((await syncEpic(CODE_EXPIRED, userA.cookie)).status).toBe(400);

		expect((await syncEpic(CODE_FAIL_LIB, userA.cookie)).status).toBe(500);
		expect(killedTokens).toContain('secret-token-fail-lib');

		const syncA1 = await syncEpic(CODE_ALICE, userA.cookie);
		expect(syncA1.status).toBe(200);
		const syncA1Body = await syncA1.json();
		expect(syncA1Body.gamesCount).toBe(40);
		expect(syncA1Body.friendsSynced).toBe(false);
		expect(syncA1Body.lastSyncedAt).toBeGreaterThan(0);
		expect(killedTokens).toContain('secret-token-alice');

		const killedBeforeDup = killedTokens.filter((t) => t === 'secret-token-alice').length;
		expect((await syncEpic(CODE_ALICE, userB.cookie)).status).toBe(409);
		expect(killedTokens.filter((t) => t === 'secret-token-alice').length).toBe(killedBeforeDup + 1);

		const db = deps.db;
		const aliceRow = await db
			.select()
			.from(externalAccounts)
			.where(eq(externalAccounts.userId, userA.userId))
			.get();
		expect(aliceRow?.lastSyncedAt).toBe(syncA1Body.lastSyncedAt);

		const { res: libA, body: libABody } = await reqJson('http://localhost:5173/api/epic/library', {
			cookie: userA.cookie
		});
		expect(libA.status).toBe(200);
		expect(libABody.synced).toBe(true);
		expect(libABody.gamesCount).toBe(40);
		const game0 = libABody.games.find(
			(g: { storeGameId: string }) => g.storeGameId === 'cat-game-0'
		);
		expect(game0?.dlcs?.map((d: { storeGameId: string }) => d.storeGameId)).toEqual(['cat-dlc-0']);

		failFriendsForAlice = false;
		aliceDropGame39 = true;
		expect((await syncEpic(CODE_ALICE, userA.cookie)).status).toBe(200);
		expect(
			(await reqJson('http://localhost:5173/api/epic/library', { cookie: userA.cookie })).body
				.gamesCount
		).toBe(39);

		expect((await syncEpic(CODE_BOB, userB.cookie)).status).toBe(200);
		expect(
			(
				await req(`http://localhost:5173/api/epic/friend-library/${userB.userId}`, {
					cookie: userA.cookie
				})
			).status
		).toBe(403);

		bobListsAlice = true;
		expect((await syncEpic(CODE_BOB, userB.cookie)).status).toBe(200);

		const { res: mutual, body: mutualBody } = await reqJson(
			`http://localhost:5173/api/epic/friend-library/${userB.userId}`,
			{ cookie: userA.cookie }
		);
		expect(mutual.status).toBe(200);
		expect(mutualBody.games.map((g: { name: string }) => g.name)).toEqual(['Title cat-bob-1']);

		const guestSync = await syncEpic(CODE_GUEST);
		expect(guestSync.status).toBe(200);
		expect(killedTokens).toContain('secret-token-guest');
		const guestCookie = extractCookies(guestSync);
		expect(guestCookie).toContain('qcoop_epic_session=');

		for (const entry of await db.select().from(kvCache)) {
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
		expect(
			(
				await req('http://localhost:5173/api/epic/auth/migrate', {
					method: 'POST',
					cookie: `${userC.cookie}; qcoop_epic_session=${staleSessionId}`
				})
			).status
		).toBe(409);

		const { res: guestLib, body: guestLibBody } = await reqJson(
			'http://localhost:5173/api/epic/library',
			{ cookie: guestCookie }
		);
		expect(guestLib.status).toBe(200);
		expect(guestLibBody.gamesCount).toBe(1);

		const { res: migrateRes, body: migrateBody } = await reqJson(
			'http://localhost:5173/api/epic/auth/migrate',
			{ method: 'POST', cookie: `${userC.cookie}; ${guestCookie}` }
		);
		expect(migrateRes.status).toBe(200);
		expect(migrateBody).toMatchObject({ migrated: true, accountId: 'epic-guest' });

		const carolRow = await db
			.select()
			.from(externalAccounts)
			.where(eq(externalAccounts.userId, userC.userId))
			.get();
		expect(carolRow?.providerAccountId).toBe('epic-guest');

		const { res: carolLib, body: carolLibBody } = await reqJson(
			'http://localhost:5173/api/epic/library',
			{ cookie: userC.cookie }
		);
		expect(carolLib.status).toBe(200);
		expect(carolLibBody.gamesCount).toBe(1);
	});

	it('GET /api/steam/friends answers only the owner of the Steam account, with who is on QuickCoop', async () => {
		const owner = await signUpAndGetCookie('Owner', 'owner@example.com');
		const friend = await signUpAndGetCookie('FriendOnQcoop', 'friend@example.com');
		await saveExternalAccount(deps, owner.userId, 'steam', '76561198000000010');
		await saveExternalAccount(deps, friend.userId, 'steam', '76561198000000020');

		fakeFetch = mockSteamApi({
			friendList: () =>
				Response.json({
					friendslist: {
						friends: [{ steamid: '76561198000000020' }, { steamid: '76561198000000030' }]
					}
				}),
			playerSummaries: () =>
				steamPlayersResponse(['76561198000000020', '76561198000000030'], 3, {
					'76561198000000020': 'Linked',
					'76561198000000030': 'Stranger'
				})
		});

		const { res: ownerRes, body: ownerBody } = await reqJson(
			'/api/steam/friends?steamId=76561198000000010',
			{ cookie: owner.cookie }
		);
		expect(ownerRes.status).toBe(200);
		const qcoopIdOf = (steamId: string) =>
			ownerBody.friends.find((f: { steamId: string }) => f.steamId === steamId)?.qcoopUserId;
		expect(qcoopIdOf('76561198000000020')).toBe(friend.userId);
		expect(qcoopIdOf('76561198000000030')).toBeNull();

		// Nobody else reads that friends list, not even another QuickCoop user.
		expect((await req('/api/steam/friends?steamId=76561198000000010')).status).toBe(401);
		expect(
			(await req('/api/steam/friends?steamId=76561198000000010', { cookie: friend.cookie })).status
		).toBe(403);
	});

	it('serves a Steam library only to its owner, their Steam friends and their own family, and links only a recent sign-in', async () => {
		const ME = '76561198000000010';
		const FRIEND = '76561198000000020';
		const STRANGER = '76561198000000030';
		const SISTER = '76561198000000040';

		fakeFetch = mockSteamApi({
			friendList: (_, of) =>
				Response.json({ friendslist: { friends: of === ME ? [{ steamid: FRIEND }] : [] } }),
			ownedGames: () => Response.json({ response: { game_count: 1, games: [{ appid: 620 }] } }),
			playerSummaries: (_, ids) => steamPlayersResponse(ids)
		});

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
		expect(
			(
				await req('/api/steam/link', {
					method: 'POST',
					cookie: `${player.cookie}; ${oldGuest}`,
					body: { steamId: ME }
				})
			).status
		).toBe(403);

		// A family member added by hand counts as one of the player's own accounts.
		await saveExternalAccount(deps, player.userId, 'steam', ME);
		expect(
			(
				await req('/api/steam/family', {
					method: 'PUT',
					cookie: player.cookie,
					body: { memberSteamIds: [SISTER] }
				})
			).status
		).toBe(200);
		expect(await libraryStatus(SISTER, player.cookie)).toBe(200);
		expect(await libraryStatus(STRANGER, player.cookie)).toBe(403);
	});

	it('a Steam family keeps its owner, stays within six members and is shared only with Steam friends', async () => {
		const owner = await signUpAndGetCookie('Owner', 'owner@example.com');
		const friend = await signUpAndGetCookie('Friend', 'friend@example.com');
		const stranger = await signUpAndGetCookie('Stranger', 'stranger@example.com');
		const OWNER = '76561198000000010';
		const FRIEND = '76561198000000020';
		const STRANGER = '76561198000000030';
		await saveExternalAccount(deps, owner.userId, 'steam', OWNER);
		await saveExternalAccount(deps, friend.userId, 'steam', FRIEND);
		await saveExternalAccount(deps, stranger.userId, 'steam', STRANGER);

		fakeFetch = mockSteamApi({
			playerSummaries: (_, ids) => steamPlayersResponse(ids),
			friendList: (_, of) =>
				Response.json({
					friendslist: { friends: of === FRIEND ? [{ steamid: OWNER }] : [] }
				}),
			ownedGames: (_, of) => {
				const owned = ['76561198000000041', '76561198000000043'].includes(of ?? '')
					? [{ appid: 620, name: 'Portal 2' }]
					: [];
				return Response.json({ response: { game_count: owned.length, games: owned } });
			}
		});

		const save = (memberSteamIds: string[]) =>
			req('/api/steam/family', { method: 'PUT', cookie: owner.cookie, body: { memberSteamIds } });
		const familyOf = (viewer: { cookie: string }) =>
			req(`/api/steam/family/of/${owner.userId}`, { cookie: viewer.cookie });

		// The owner is always a member, listed first, even when left out of the request.
		const saved = await save(['76561198000000041', '76561198000000042']);
		expect(saved.status).toBe(200);
		expect((await saved.json()).family.members.map((m: { steamId: string }) => m.steamId)).toEqual([
			OWNER,
			'76561198000000041',
			'76561198000000042'
		]);

		// Steam Families hold six accounts: the owner plus five more.
		expect((await save(Array.from({ length: 6 }, (_, i) => `7656119800000005${i}`))).status).toBe(
			400
		);

		const friendView = await familyOf(friend);
		expect(friendView.status).toBe(200);
		const friendFamily = await friendView.json();
		expect(friendFamily.memberSteamIds).toContain(OWNER);
		expect(friendFamily.apps).toEqual([
			expect.objectContaining({ appId: 620, ownerSteamIds: ['76561198000000041'] })
		]);
		expect(
			(await req('/api/steam/library?steamId=76561198000000041', { cookie: friend.cookie })).status
		).toBe(403);
		expect((await familyOf(stranger)).status).toBe(403);

		// A copy on an account in the family is the family's; one on any other account is the owner's own.
		const secondOf = async () =>
			(await req(`/api/secondary-accounts/of/${owner.userId}`, { cookie: friend.cookie })).json();
		const portal = [{ appId: 620, name: 'Portal 2' }];
		await saveSecondaryAccount(deps, owner.userId, 'steam', '76561198000000041', null);
		expect(await secondOf()).toMatchObject({ steam: [], steamFamily: portal });
		await saveSecondaryAccount(deps, owner.userId, 'steam', '76561198000000043', null);
		expect(await secondOf()).toMatchObject({ steam: portal, steamFamily: portal });

		await req('/api/steam/disconnect', { method: 'POST', cookie: owner.cookie });
		expect((await (await familyOf(friend)).json()).memberSteamIds).toBeNull();
	});

	it('reads the own games, friends and family with the steamLoginSecure key of the linked account only, and never stores it', async () => {
		const OWNER = '76561198000000010';
		const SISTER = '76561198000000020';
		const FRIEND = '76561198000000030';
		const token = webToken(OWNER);

		const owner = await signUpAndGetCookie('Owner', 'owner@example.com');
		await saveExternalAccount(deps, owner.userId, 'steam', OWNER);
		// Another user's saved read must not add to the owner's counts.
		const other = await signUpAndGetCookie('Other', 'other@example.com');
		await saveSteamAccess(deps, other.userId, '76561198000000099', {
			games: [{ appId: 10, name: 'Other', playtimeMinutes: 0 }],
			friendSteamIds: [FRIEND]
		});

		const read = (body: Record<string, string>) =>
			req('/api/steam/access', { method: 'POST', cookie: owner.cookie, body });

		// Another account's token is refused before Steam is asked (any fetch fails the test).
		expect((await read({ sessionKey: webToken(SISTER) })).status).toBe(403);

		fakeFetch = mockSteamApi({
			ownedGames: (url) =>
				url.searchParams.get('access_token') === token
					? Response.json({
							response: {
								game_count: 2,
								games: [
									{ appid: 570, name: 'Dota 2', playtime_forever: 1200 },
									{ appid: 440, name: 'Mine', playtime_forever: 0 }
								]
							}
						})
					: undefined,
			friendsListService: () =>
				Response.json({
					response: {
						friendslist: {
							friends: [
								{ ulfriendid: FRIEND, efriendrelationship: 3 },
								// A pending request is not a friend.
								{ ulfriendid: SISTER, efriendrelationship: 2 }
							]
						}
					}
				}),
			familyGroup: () =>
				Response.json({
					response: {
						family_groupid: '123456',
						family_group: { name: 'Home', members: [{ steamid: OWNER }, { steamid: SISTER }] }
					}
				}),
			sharedLibraryApps: () =>
				Response.json({
					response: {
						apps: [
							{ appid: 620, name: 'Portal 2', owner_steamids: [SISTER], exclude_reason: 0 },
							{ appid: 730, name: 'Excluded', owner_steamids: [SISTER], exclude_reason: 3 },
							{ appid: 440, name: 'Mine', owner_steamids: [OWNER], exclude_reason: 0 }
						]
					}
				}),
			playerSummaries: () => steamPlayersResponse([]),
			appDetails: () => Response.json({ '620': { success: false } })
		});

		// Pasted as the steamLoginSecure cookie value: `<steamid>||<token>`, URL-encoded.
		const res = await read({ sessionKey: `${OWNER}%7C%7C${token}` });
		expect(res.status).toBe(200);
		const body = await res.json();
		expect(body.access).toMatchObject({ gameCount: 2, friendCount: 1 });
		expect(body.familyRead).toBe('found');
		expect(body.family.source).toBe('steam_sync');
		expect(body.family.members.map((m: { steamId: string }) => m.steamId)).toEqual([OWNER, SISTER]);
		// Only what the sister can lend: not the excluded game, not the owner's own.
		expect(body.family.games.map((g: { appId: number }) => g.appId)).toEqual([620]);
		expect(body.family.games[0].name).toBe('Portal 2');

		await expectDbNotToContain(client, token.split('.')[1]);
	});

	it('links Steam from a session key Steam confirms, never from a key Steam refuses, nor to an account linked elsewhere', async () => {
		const NEWCOMER = '76561198000000110';
		const TAKEN = '76561198000000120';
		const validTokens = new Set([webToken(NEWCOMER), webToken(TAKEN)]);

		const newcomer = await signUpAndGetCookie('Newcomer', 'newcomer@example.com');
		const holder = await signUpAndGetCookie('Holder', 'holder@example.com');
		await saveExternalAccount(deps, holder.userId, 'steam', TAKEN);

		const read = (body: Record<string, string>) =>
			req('/api/steam/access', { method: 'POST', cookie: newcomer.cookie, body });
		const linkedSteamId = async () =>
			(await reqJson('/api/me', { cookie: newcomer.cookie })).body.accounts.steamId;

		fakeFetch = mockSteamApi({
			// A public library answers even a forged key; the friend list does not.
			// Steam leaves out an empty friend list, as for an account with no friends.
			ownedGames: () => Response.json({ response: { game_count: 1, games: [{ appid: 570 }] } }),
			friendsListService: (url) =>
				validTokens.has(url.searchParams.get('access_token') ?? '')
					? Response.json({ response: {} })
					: new Response('', { status: 401 }),
			familyGroup: () => Response.json({ response: {} })
		});

		const forged = webToken(NEWCOMER).replace('signature-checked-by-steam', 'forged');
		expect((await read({ sessionKey: forged })).status).toBe(400);
		expect(await linkedSteamId()).toBeNull();

		// An expired session is named as expired, without asking Steam.
		const expired = await read({ sessionKey: webToken(NEWCOMER, 1_000_000_000) });
		expect(await expired.json()).toMatchObject({ code: 'access_session_expired' });
		expect(await linkedSteamId()).toBeNull();

		expect((await read({ sessionKey: webToken(TAKEN) })).status).toBe(409);
		expect(await linkedSteamId()).toBeNull();

		// The account to confirm: shown, not linked; one held by another user is refused up front.
		const preview = (sessionKey: string) =>
			req('/api/steam/access/account', {
				method: 'POST',
				cookie: newcomer.cookie,
				body: { sessionKey }
			});
		expect((await preview(webToken(TAKEN))).status).toBe(409);
		const shown = await preview(webToken(NEWCOMER));
		expect(shown.status).toBe(200);
		expect(await shown.json()).toMatchObject({ steamId: NEWCOMER });
		expect(await linkedSteamId()).toBeNull();

		const res = await read({ sessionKey: webToken(NEWCOMER) });
		expect(res.status).toBe(200);
		expect(await res.json()).toMatchObject({
			steamId: NEWCOMER,
			linked: true,
			access: { gameCount: 1 }
		});
		expect(await linkedSteamId()).toBe(NEWCOMER);
	});

	it('serves a Steam library without the games its owner hid, and with adult games only when its owner shows them', async () => {
		const OWNER = '76561198000000310';
		const STRANGER = '76561198000000320';
		const VIEWER = '76561198000000330';

		const owner = await signUpAndGetCookie('Chooser', 'chooser@example.com');
		await saveExternalAccount(deps, owner.userId, 'steam', OWNER);
		await upsertListings(deps, 'steam', [
			makeListing('9001', 'Adult Game', {
				requirements: {},
				isNsfw: true,
				providerMeta: { isNsfw: true, contentDescriptorIds: [3] }
			})
		]);

		const library = [
			{ appid: 620, name: 'Portal 2' },
			{ appid: 9001, name: 'Adult Game' },
			{ appid: 9002, name: 'Embarrassing Game' }
		];
		fakeFetch = mockSteamApi({
			ownedGames: () => Response.json({ response: { game_count: library.length, games: library } }),
			friendList: () => Response.json({ friendslist: { friends: [{ steamid: VIEWER }] } })
		});

		// Nobody chose for an account outside QuickCoop: adult games stay out.
		expect(await steamLibraryNames(STRANGER, steamProofCookie(STRANGER))).toEqual([
			'Portal 2',
			'Embarrassing Game'
		]);

		expect(
			(
				await req('/api/me/hidden-games', {
					method: 'POST',
					cookie: owner.cookie,
					body: { name: 'Embarrassing Game™' }
				})
			).status
		).toBe(200);
		expect(await steamLibraryNames(OWNER, owner.cookie)).toEqual(['Portal 2']);
		expect(await steamLibraryNames(OWNER, steamProofCookie(VIEWER))).toEqual(['Portal 2']);

		expect(
			(
				await req('/api/me/game-visibility', {
					method: 'PATCH',
					cookie: owner.cookie,
					body: { showAdultGames: true }
				})
			).status
		).toBe(200);
		expect(await steamLibraryNames(OWNER, steamProofCookie(VIEWER))).toEqual([
			'Portal 2',
			'Adult Game'
		]);

		const { body: listed } = await reqJson('/api/me/game-visibility', { cookie: owner.cookie });
		expect(listed.hiddenGames.map((g: { name: string }) => g.name)).toEqual(['Embarrassing Game™']);
		const key = encodeURIComponent(listed.hiddenGames[0].matchKey as string);
		expect(
			(await req(`/api/me/hidden-games/${key}`, { method: 'DELETE', cookie: owner.cookie })).status
		).toBe(200);
		expect(await steamLibraryNames(OWNER, steamProofCookie(VIEWER))).toHaveLength(3);
	});

	it("returns the friends' games read with the viewer's access without what each owner hid, and keeps none of them", async () => {
		const VIEWER = '76561198000000510';
		const CHOOSER = '76561198000000520';
		const STRANGER = '76561198000000530';
		const CLOSED = '76561198000000540';
		const token = webToken(VIEWER);

		const viewer = await signUpAndGetCookie('Viewer', 'viewer-friends@example.com');
		const chooser = await signUpAndGetCookie('Chooser', 'chooser-friends@example.com');
		await saveExternalAccount(deps, viewer.userId, 'steam', VIEWER);
		await saveExternalAccount(deps, chooser.userId, 'steam', CHOOSER);
		await upsertListings(deps, 'steam', [
			makeListing('9301', 'Adult Game', {
				requirements: {},
				isNsfw: true,
				providerMeta: { isNsfw: true, contentDescriptorIds: [3] }
			})
		]);
		expect(
			(
				await req('/api/me/hidden-games', {
					method: 'POST',
					cookie: chooser.cookie,
					body: { name: 'Secret Game' }
				})
			).status
		).toBe(200);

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
		fakeFetch = mockSteamApi({
			ownedGames: (url, steamId) => {
				if (url.searchParams.get('access_token') !== token) return;
				const owned = libraries[steamId];
				// Steam answers an empty response for a library it does not show to this viewer.
				return Response.json({ response: owned ? { game_count: owned.length, games: owned } : {} });
			},
			friendsListService: () =>
				Response.json({
					response: {
						friendslist: {
							friends: [CHOOSER, STRANGER, CLOSED].map((id) => ({
								ulfriendid: id,
								efriendrelationship: 3
							}))
						}
					}
				}),
			familyGroup: () => Response.json({ response: {} }),
			playerSummaries: () => steamPlayersResponse([])
		});

		const { res, body } = await reqJson('/api/steam/access', {
			method: 'POST',
			cookie: viewer.cookie,
			body: { sessionKey: token }
		});
		expect(res.status).toBe(200);
		const byFriend = Object.fromEntries(
			body.friendLibraries.map((f: { steamId: string; games: Array<{ name: string }> }) => [
				f.steamId,
				f.games.map((g) => g.name)
			])
		);
		expect(byFriend).toEqual({ [CHOOSER]: ['Portal 2'], [STRANGER]: ['Team Fortress 2'] });

		await expectDbNotToContain(client, 'Team Fortress 2');
	});

	it('connects a player without an account from a session Steam confirms, and keeps what it reads for their browser only', async () => {
		const PLAYER = '76561198000000610';
		const FRIEND = '76561198000000620';
		const OTHER = '76561198000000630';
		const token = webToken(PLAYER);
		await upsertListings(deps, 'steam', [
			makeListing('620', 'Portal 2', {
				requirements: {},
				isNsfw: false,
				providerMeta: { isNsfw: false, contentDescriptorIds: [] }
			}),
			makeListing('9401', 'Adult Game', {
				requirements: {},
				isNsfw: true,
				providerMeta: { isNsfw: true, contentDescriptorIds: [3] }
			})
		]);

		const libraries: Record<string, Array<{ appid: number; name: string }>> = {
			[PLAYER]: [
				{ appid: 620, name: 'Portal 2' },
				{ appid: 9401, name: 'Adult Game' }
			],
			[FRIEND]: [{ appid: 440, name: 'Team Fortress 2' }]
		};
		fakeFetch = mockSteamApi({
			ownedGames: (url, steamId) => {
				if (steamId !== PLAYER && url.searchParams.get('access_token') !== token) return;
				const owned = libraries[steamId];
				return Response.json({ response: owned ? { game_count: owned.length, games: owned } : {} });
			},
			friendsListService: (url) =>
				url.searchParams.get('access_token') === token
					? Response.json({
							response: {
								friendslist: { friends: [{ ulfriendid: FRIEND, efriendrelationship: 3 }] }
							}
						})
					: new Response('', { status: 401 }),
			playerSummaries: () => steamPlayersResponse([FRIEND], 1, { [FRIEND]: 'Friend' })
		});

		expect(
			(
				await req('/api/steam/access/browser', {
					method: 'POST',
					cookie: steamProofCookie(PLAYER),
					body: { sessionKey: webToken(OTHER), steamId: PLAYER }
				})
			).status
		).toBe(403);

		// A forged session of an account with a public library proves nothing: no cookie for it.
		const refused = await req('/api/steam/access/browser', {
			method: 'POST',
			body: { sessionKey: token.replace('signature-checked-by-steam', 'forged') }
		});
		expect(refused.status).toBe(400);
		expect(refused.headers.get('set-cookie')).toBeNull();

		const { res, body } = await reqJson('/api/steam/access/browser', {
			method: 'POST',
			body: { sessionKey: token }
		});
		expect(res.status).toBe(200);
		// The session alone connects the account: this browser can now ask for its library.
		expect(await libraryStatus(PLAYER)).toBe(401);
		expect(await libraryStatus(PLAYER, extractCookies(res))).toBe(200);
		expect(body.games.map((g: { name: string }) => g.name)).toEqual(['Portal 2']);
		expect(body.friends.map((f: { steamId: string }) => f.steamId)).toEqual([FRIEND]);
		expect(body.friendLibraries).toEqual([
			{ steamId: FRIEND, games: [expect.objectContaining({ name: 'Team Fortress 2' })] }
		]);

		await expectDbNotToContain(client, 'Team Fortress 2', token, PLAYER);
	});

	it('reads again from Steam a game flagged as adult for its age rating alone, and counts it', async () => {
		const PLAYER = '76561198000000410';
		await upsertListings(deps, 'steam', [
			makeListing('9100', 'Gory Shooter', {
				requirements: {},
				isNsfw: true,
				providerMeta: { appId: 9100, isNsfw: true }
			})
		]);
		fakeFetch = mockSteamApi({
			ownedGames: () =>
				Response.json({
					response: { game_count: 1, games: [{ appid: 9100, name: 'Gory Shooter' }] }
				}),
			appDetails: () =>
				Response.json({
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
				})
		});

		const { res, body } = await reqJson(`/api/steam/library?steamId=${PLAYER}`, {
			cookie: steamProofCookie(PLAYER)
		});
		expect(res.status).toBe(200);
		expect(body.games.map((g: { name: string }) => g.name)).toEqual(['Gory Shooter']);
		const [row] = await deps.db.select().from(games).where(eq(games.name, 'Gory Shooter'));
		expect(row.isNsfw).toBe(false);
	});

	it('serves saved games and friends when Steam keeps them private, and refuses a session that cannot see the library', async () => {
		const OWNER = '76561198000000210';
		const VIEWER = '76561198000000220';
		const token = webToken(OWNER);
		let sessionReadsLibrary = true;

		const owner = await signUpAndGetCookie('Saver', 'saver@example.com');
		await saveExternalAccount(deps, owner.userId, 'steam', OWNER);

		fakeFetch = mockSteamApi({
			ownedGames: (url) => {
				if (url.searchParams.get('access_token') === token && sessionReadsLibrary) {
					return Response.json({
						response: {
							game_count: 1,
							games: [{ appid: 570, name: 'Dota 2', playtime_forever: 90 }]
						}
					});
				}
				// The server's key sees nothing of a private library.
				return Response.json({ response: {} });
			},
			friendList: () => new Response('', { status: 401 }),
			friendsListService: (url) =>
				url.searchParams.get('access_token') === token
					? Response.json({
							response: {
								friendslist: { friends: [{ ulfriendid: VIEWER, efriendrelationship: 3 }] }
							}
						})
					: new Response('', { status: 401 }),
			familyGroup: () => Response.json({ response: { is_not_member_of_any_group: true } }),
			playerSummaries: (_, ids) => steamPlayersResponse(ids, 1)
		});

		const readWithSession = () =>
			req('/api/steam/access', {
				method: 'POST',
				cookie: owner.cookie,
				body: { sessionKey: `${OWNER}%7C%7C${token}` }
			});

		expect(await libraryStatus(OWNER, steamProofCookie(VIEWER))).toBe(403);

		const saved = await readWithSession();
		expect(saved.status).toBe(200);
		expect((await saved.json()).access).toMatchObject({ gameCount: 1, friendCount: 1 });

		const { res, body: library } = await reqJson(
			`/api/steam/library?steamId=${OWNER}&enrich=false`,
			{ cookie: steamProofCookie(VIEWER) }
		);
		expect(res.status).toBe(200);
		expect(library.isPrivate).toBe(false);
		expect(library.savedAt).not.toBeNull();
		expect(library.games).toEqual([expect.objectContaining({ appId: 570, playtimeMinutes: 90 })]);

		const { res: friends, body: friendList } = await reqJson(
			`/api/steam/friends?steamId=${OWNER}`,
			{ cookie: owner.cookie }
		);
		expect(friends.status).toBe(200);
		expect(friendList.isPrivate).toBe(false);
		expect(friendList.friends.map((f: { steamId: string }) => f.steamId)).toEqual([VIEWER]);

		sessionReadsLibrary = false;
		expect((await readWithSession()).status).toBe(400);
		expect(await libraryStatus(OWNER, steamProofCookie(VIEWER))).toBe(200);

		await req('/api/steam/disconnect', { method: 'POST', cookie: owner.cookie });
		deps.memoryCache.clear();
		expect(await libraryStatus(OWNER, steamProofCookie(VIEWER))).toBe(403);
	});

	it('links a Steam sign-in only in the browser that started it', async () => {
		const ana = await signUpAndGetCookie('Ana', 'ana@example.com');
		fakeFetch = steamConfirmsSignatures;

		const start = await req('http://localhost:5173/api/steam/login', { cookie: ana.cookie });
		expect(start.status).toBe(302);
		const stateCookie = extractCookies(start);
		const returnTo = new URL(start.headers.get('location') ?? '').searchParams.get(
			'openid.return_to'
		);
		expect(stateCookie).toContain('qcoop_steam_state=');
		const callback = `${returnTo}&${steamAnswer(returnTo ?? '', '76561190000000021')}`;

		// Someone else's answer opened in Ana's browser, which never started a sign-in.
		expect(await (await req(callback, { cookie: ana.cookie })).text()).toContain(
			'steam-auth-error'
		);
		expect(await linkedAccountIds()).toEqual([]);

		expect(
			await (await req(callback, { cookie: `${ana.cookie}; ${stateCookie}` })).text()
		).toContain('steam-auth-success');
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
		).toBe('second_main_account');
		expect(
			await secondAccountProblem(
				saveSecondaryAccount(deps, ana.userId, 'steam', '76561190000000002', null)
			)
		).toBe('second_taken');

		for (const id of ['76561190000000011', '76561190000000012', '76561190000000013']) {
			await saveSecondaryAccount(deps, ana.userId, 'steam', id, null);
		}
		await saveSecondaryAccount(deps, ana.userId, 'steam', '76561190000000011', 'Alt');
		expect(
			await secondAccountProblem(
				saveSecondaryAccount(deps, ana.userId, 'steam', '76561190000000014', null)
			)
		).toBe('second_limit');
		expect(
			await secondAccountProblem(
				saveSecondaryAccount(deps, ben.userId, 'steam', '76561190000000011', null)
			)
		).toBe('second_taken');
		await saveSecondaryAccount(deps, ana.userId, 'epic', 'epic-ana-alt', null);
		expect((await listSecondaryAccounts(deps, ana.userId)).map((a) => a.displayName)).toEqual([
			'Alt',
			null,
			null,
			null
		]);

		await expect(
			saveExternalAccount(deps, ben.userId, 'steam', '76561190000000012')
		).rejects.toBeInstanceOf(DomainError);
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
		const altLibrary = [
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
		];
		const titles: Record<string, string> = {
			'cat-alt-1': 'Alt Game One',
			'cat-alt-2': 'Alt Game Two'
		};
		const epic = mockEpicApi({
			codes: {
				[ALT_CODE]: {
					token: 'alt-token',
					accountId: 'epic-ana-alt',
					displayName: 'Ana Alt',
					library: () => altLibrary
				},
				[MAIN_CODE]: {
					token: 'main-token',
					accountId: 'epic-ana',
					displayName: 'Ana Alt',
					library: () => altLibrary
				}
			},
			catalogItem: (id) => ({ id, title: titles[id] })
		});
		fakeFetch = epic.fetch;

		const addEpic = (authorizationCode: string) =>
			req('http://localhost:5173/api/secondary-accounts/epic', {
				method: 'POST',
				cookie: ana.cookie,
				body: { authorizationCode }
			});

		expect((await addEpic(MAIN_CODE)).status).toBe(409);
		expect(epic.killedTokens).toEqual(['main-token']);
		expect(await deps.db.select().from(secondaryAccountGames)).toEqual([]);

		const added = await addEpic(ALT_CODE);
		expect(added.status).toBe(200);
		const { account } = await added.json();
		expect(account.gamesCount).toBe(2);
		expect(epic.killedTokens).toEqual(['main-token', 'alt-token']);
		await expectDbNotToContain(client, 'alt-token');

		const of = (cookie: string) =>
			req(`http://localhost:5173/api/secondary-accounts/of/${ana.userId}`, { cookie });
		const forBen = await (await of(ben.cookie)).json();
		expect(forBen.epic.map((g: { name: string }) => g.name).toSorted()).toEqual([
			'Alt Game One',
			'Alt Game Two'
		]);
		expect((await of(cleo.cookie)).status).toBe(403);

		const removed = await req(`http://localhost:5173/api/secondary-accounts/${account.id}`, {
			method: 'DELETE',
			cookie: ana.cookie
		});
		expect(removed.status).toBe(200);
		expect(await deps.db.select().from(secondaryAccountGames)).toEqual([]);
	});

	it('reads a private second Steam account with its own session, for its owner and their QuickCoop friends only', async () => {
		const MAIN = '76561198000000010';
		const SECOND = '76561198000000011';
		const FRIEND = '76561198000000020';
		const SECOND_FRIEND = '76561198000000030';
		const ana = await signUpAndGetCookie('Ana', 'ana@example.com');
		const ben = await signUpAndGetCookie('Ben', 'ben@example.com');
		const cleo = await signUpAndGetCookie('Cleo', 'cleo@example.com');
		await saveExternalAccount(deps, ana.userId, 'steam', MAIN);
		await saveExternalAccount(deps, ben.userId, 'steam', FRIEND);
		await saveExternalAccount(deps, cleo.userId, 'steam', SECOND_FRIEND);

		let sessionValid = false;
		fakeFetch = mockSteamApi({
			playerSummaries: (_, ids) => steamPlayersResponse(ids, 1),
			friendList: (_, of) => {
				const friends: Record<string, string> = { [MAIN]: FRIEND, [SECOND_FRIEND]: SECOND };
				return Response.json({
					friendslist: { friends: friends[of] ? [{ steamid: friends[of] }] : [] }
				});
			},
			friendsListService: () =>
				sessionValid
					? Response.json({ response: { friendslist: {} } })
					: new Response(null, { status: 401 }),
			ownedGames: (url) =>
				Response.json({
					response: url.searchParams.has('access_token')
						? { game_count: 1, games: [{ appid: 620, name: 'Portal 2' }] }
						: {}
				}),
			appDetails: () => Response.json({ '620': { success: false } })
		});

		const token = webToken(SECOND);
		const read = (body: Record<string, string>) =>
			req('/api/secondary-accounts/steam', { method: 'POST', cookie: ana.cookie, body });
		const library = async (cookie: string) =>
			(await req(`/api/steam/library?steamId=${SECOND}`, { cookie })).json();

		// Steam can answer games to a made-up session, so only its friend list proves the owner.
		expect((await read({ sessionKey: token })).status).toBe(400);
		expect(await listSecondaryAccounts(deps, ana.userId)).toEqual([]);

		sessionValid = true;
		expect((await read({ sessionKey: webToken(MAIN) })).status).toBe(409);
		const added = await read({ sessionKey: token });
		expect(added.status).toBe(200);
		const { id } = await added.json();
		await expectDbNotToContain(client, token);

		const saved = [expect.objectContaining({ appId: 620 })];
		expect(await library(ana.cookie)).toMatchObject({ isPrivate: false, games: saved });
		// Being a Steam friend of the second account does not open what its owner saved.
		expect(await library(cleo.cookie)).toMatchObject({ isPrivate: true, games: [] });
		const of = (cookie: string) => req(`/api/secondary-accounts/of/${ana.userId}`, { cookie });
		expect((await (await of(ben.cookie)).json()).steam).toEqual(saved);
		expect((await of(cleo.cookie)).status).toBe(403);

		// Reading it again takes only a session of that same account.
		expect((await read({ sessionKey: webToken(MAIN), accountId: id })).status).toBe(403);

		await req(`/api/secondary-accounts/${id}`, { method: 'DELETE', cookie: ana.cookie });
		expect(await deps.db.select().from(secondarySteamGames)).toEqual([]);
	});

	it("prices an Epic game in the player's currency with the sale ITAD knows only in dollars, and finds its missing offer once", async () => {
		vi.stubEnv('ITAD_API_KEY', 'itad-key');
		let offerSearches = 0;
		fakeFetch = async (input) => {
			const url = new URL(String(input instanceof Request ? input.url : input));
			if (url.pathname === '/lookup/id/title/v1') return Response.json({ Control: 'itad-control' });
			if (url.pathname === '/games/prices/v3') {
				return Response.json([
					{
						id: 'itad-control',
						deals: [
							{
								shop: { id: 16 },
								price: { amount: 2.99, currency: 'USD' },
								regular: { amount: 29.99, currency: 'USD' },
								cut: 90
							}
						]
					}
				]);
			}
			if (url.pathname.endsWith('/oauth/token')) return Response.json({ access_token: 'client' });
			if (url.pathname.endsWith('/namespace/calluna/offers')) {
				offerSearches += 1;
				return Response.json({
					elements: [
						['unreleased', 'BASE_GAME', '2099-01-01T00:00:00.000Z'],
						['ultimate', 'EDITION', '2020-09-09T00:00:00.000Z'],
						['base', 'BASE_GAME', '2019-08-26T00:00:00.000Z']
					].map(([id, offerType, effectiveDate]) => ({
						id,
						offerType,
						effectiveDate,
						customAttributes: { 'com.epicgames.app.productSlug': { value: 'control/home' } }
					}))
				});
			}
			if (url.pathname.endsWith('/bulk/offers') && url.searchParams.get('country') === 'CL') {
				return Response.json({
					base: { id: 'base', currencyCode: 'CLP', currentPrice: 2_316_000 }
				});
			}
			return new Response('', { status: 404 });
		};
		await upsertListings(deps, 'epic', [
			{
				storeGameId: 'control-id',
				title: 'Control',
				description: null,
				images: [],
				requirements: null,
				tags: [],
				price: null,
				providerMeta: { epicNamespace: 'calluna' },
				kind: 'game'
			}
		]);

		const question = {
			method: 'POST',
			body: { currency: 'CLP', storeGameIds: ['control-id'] }
		};
		const { body } = await reqJson('/api/catalog/epic-prices', question);
		expect(body.prices['control-id']).toMatchObject({
			currency: 'CLP',
			initial: 2_316_000,
			final: 231_600,
			discountPercent: 90
		});
		await reqJson('/api/catalog/epic-prices', {
			...question,
			body: { ...question.body, currency: 'MXN' }
		});
		expect(offerSearches).toBe(1);
		const saved = await getCachedListings(deps, 'epic', ['control-id']);
		expect(saved.get('control-id')?.providerMeta).toMatchObject({
			offerId: 'base',
			slug: 'control'
		});
	});

	it('completes missing ratings from enough players, also of another edition, never from critics or another game, and asks once', async () => {
		vi.stubEnv('ITAD_API_KEY', 'itad-key');
		vi.stubEnv('IGDB_CLIENT_ID', 'igdb-id');
		vi.stubEnv('IGDB_CLIENT_SECRET', 'igdb-secret');
		const REVIEWS: Record<string, Array<{ score: number; source: string; count: number }>> = {
			Critics: [
				{ score: 86, source: 'Metascore', count: 40 },
				{ score: 97, source: 'Steam', count: 9000 }
			],
			Players: [{ score: 91, source: 'Steam', count: 500 }],
			Obscure: [{ score: 100, source: 'Steam', count: 3 }],
			Ultimate: [{ score: 88, source: 'Steam', count: 30_000 }],
			Sequel: [{ score: 12, source: 'Steam', count: 90_000 }]
		};
		let calls = 0;
		fakeFetch = async (input) => {
			const url = new URL(String(input instanceof Request ? input.url : input));
			calls += 1;
			if (url.pathname === '/games/lookup/v1') {
				const title = url.searchParams.get('title') ?? '';
				if (title === 'Down') return new Response('', { status: 500 });
				return Response.json({ found: true, game: { id: title } });
			}
			if (url.pathname === '/games/search/v1') {
				return Response.json(
					url.searchParams.get('title') === 'Control'
						? [
								{ id: 'Sequel', title: 'Control 2' },
								{ id: 'Ultimate', title: 'CONTROL Ultimate Edition' }
							]
						: []
				);
			}
			if (url.pathname === '/games/info/v2') {
				return Response.json({ reviews: REVIEWS[url.searchParams.get('id') ?? ''] });
			}
			if (url.pathname === '/oauth2/token') return Response.json({ access_token: 't' });
			return Response.json([{ name: 'Obscure 2', rating: 95, rating_count: 900 }]);
		};
		await upsertListings(
			deps,
			'epic',
			['Critics', 'Players', 'Obscure', 'Down', 'Control'].map((title) => ({
				storeGameId: `id-${title}`,
				title,
				description: null,
				images: [],
				requirements: null,
				tags: [],
				price: null,
				providerMeta: {},
				kind: 'game' as const
			}))
		);

		const question = {
			method: 'POST',
			body: {
				provider: 'epic',
				storeGameIds: [
					'id-Critics',
					'id-Players',
					'id-Obscure',
					'id-Down',
					'id-Control',
					'id-unknown'
				]
			}
		};
		const expected = {
			ratings: { 'id-Critics': 97, 'id-Players': 91, 'id-Control': 88 },
			pending: 0
		};
		expect((await reqJson('/api/catalog/ratings', question)).body).toEqual(expected);

		const before = calls;
		expect((await reqJson('/api/catalog/ratings', question)).body).toEqual(expected);
		expect(calls).toBe(before);
	});

	it('Steam enrichment rates a game by its players, not by the score of the critics that Steam gives', async () => {
		vi.stubEnv('IGDB_CLIENT_ID', 'test-igdb-id');
		vi.stubEnv('IGDB_CLIENT_SECRET', 'test-igdb-secret');

		fakeFetch = mockSteamApi({
			appDetails: (_, appIds) => {
				if (appIds === '620') {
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
				if (appIds === '999') {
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
			},
			fallback: (url) => {
				if (url.includes('id.twitch.tv/oauth2/token')) {
					return Response.json({ access_token: 'igdb-test-token', expires_in: 3600 });
				}
				if (url.includes('api.igdb.com/v4/games')) {
					return Response.json([
						{
							name: 'Unrated Co-op',
							total_rating: 40,
							rating: 83.6,
							rating_count: 120,
							genres: [{ name: 'Indie' }],
							multiplayer_modes: [{ onlinecoop: true, onlinecoopmax: 4 }]
						}
					]);
				}
			}
		});

		const loaded = await buildSteamGameDetails(deps, [620, 999]);
		const portal = loaded.find((g) => g.appId === 620);
		const unrated = loaded.find((g) => g.appId === 999);
		expect(portal?.rating).toBeNull();
		expect(unrated?.rating).toBe(84);
		expect(unrated?.tags).toEqual(expect.arrayContaining(['action', 'online-coop', 'indie']));
		// Steam Families can lend Portal 2 (store category 62) but not the unrated game.
		const listings = await getCachedListings(deps, 'steam', ['620', '999']);
		expect(listings.get('620')?.providerMeta.familySharing).toBe(true);
		expect(listings.get('999')?.providerMeta.familySharing).toBe(false);
	});
});

describe('account deletion', () => {
	let client: Client;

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
	});

	it('rejects a wrong password and keeps the user and linked data', async () => {
		const ana = await signUpAndGetCookie('Ana', 'ana@example.com');
		await saveExternalAccount(deps, ana.userId, 'steam', '76561198000000001');

		const { res, body } = await reqJson('http://localhost:5173/api/auth/delete-user', {
			method: 'POST',
			headers: { origin: 'http://localhost:5173' },
			cookie: ana.cookie,
			body: { password: 'WrongPassword!' }
		});

		expect(res.status).toBe(400);
		expect(body.code).toBe('INVALID_PASSWORD');
		expect(await deps.db.select().from(user).where(eq(user.id, ana.userId))).toHaveLength(1);
		expect(
			await deps.db.select().from(externalAccounts).where(eq(externalAccounts.userId, ana.userId))
		).toHaveLength(1);
	});

	it('deletes the user and cascades across user-owned tables without touching catalog or others', async () => {
		const ana = await signUpAndGetCookie('Ana', 'ana@example.com');
		const bob = await signUpAndGetCookie('Bob', 'bob@example.com');
		const now = Date.now();

		const listingIds = await upsertListings(deps, 'epic', [
			makeListing('epic-portal-2', 'Portal 2')
		]);
		const listingId = listingIds.get('epic-portal-2')!;

		await saveExternalAccount(deps, ana.userId, 'steam', '76561198000000001');
		await deps.db.insert(userGames).values({
			userId: ana.userId,
			listingId,
			playtimeMinutes: 120,
			lastSyncedAt: now
		});
		const anaSecondary = await saveSecondaryAccount(
			deps,
			ana.userId,
			'epic',
			'epic-sec-ana',
			'Ana Alt'
		);
		await deps.db.insert(secondaryAccountGames).values({
			accountId: anaSecondary.id,
			listingId
		});
		const anaFamilyId = 'fam-ana';
		await deps.db.insert(steamFamilyGroups).values({
			id: anaFamilyId,
			ownerUserId: ana.userId,
			source: 'steam_sync',
			enabled: true,
			createdAt: now,
			updatedAt: now
		});
		await deps.db.insert(steamFamilyMembers).values({
			groupId: anaFamilyId,
			steamId: '76561198000000001',
			addedAt: now
		});
		await deps.db.insert(steamFamilyApps).values({
			groupId: anaFamilyId,
			appId: 620,
			name: 'Portal 2',
			ownerSteamIdsJson: JSON.stringify(['76561198000000001']),
			shareable: true
		});
		await deps.db.insert(steamAccess).values({
			userId: ana.userId,
			steamId: '76561198000000001',
			friendsReadAt: now,
			syncedAt: now
		});
		await deps.db.insert(steamAccessGames).values({
			userId: ana.userId,
			appId: 620,
			name: 'Portal 2',
			playtimeMinutes: 60
		});
		await deps.db.insert(steamAccessFriends).values({
			userId: ana.userId,
			friendSteamId: '76561198000000099'
		});
		await deps.db.insert(hiddenGames).values({
			userId: ana.userId,
			matchKey: 'portal 2',
			name: 'Portal 2',
			createdAt: now
		});

		await saveExternalAccount(deps, bob.userId, 'steam', '76561198000000002');
		await deps.db.insert(userGames).values({
			userId: bob.userId,
			listingId,
			playtimeMinutes: 30,
			lastSyncedAt: now
		});

		const { res, body } = await reqJson('http://localhost:5173/api/auth/delete-user', {
			method: 'POST',
			headers: { origin: 'http://localhost:5173' },
			cookie: ana.cookie,
			body: { password: 'Password123!' }
		});
		expect(res.status).toBe(200);
		expect(body.success).toBe(true);

		expect(await deps.db.select().from(user).where(eq(user.id, ana.userId))).toEqual([]);
		expect(await deps.db.select().from(session).where(eq(session.userId, ana.userId))).toEqual([]);
		expect(
			await deps.db.select().from(accountTable).where(eq(accountTable.userId, ana.userId))
		).toEqual([]);
		expect(
			await deps.db.select().from(externalAccounts).where(eq(externalAccounts.userId, ana.userId))
		).toEqual([]);
		expect(await deps.db.select().from(userGames).where(eq(userGames.userId, ana.userId))).toEqual(
			[]
		);
		expect(
			await deps.db.select().from(secondaryAccounts).where(eq(secondaryAccounts.userId, ana.userId))
		).toEqual([]);
		expect(
			await deps.db
				.select()
				.from(secondaryAccountGames)
				.where(eq(secondaryAccountGames.accountId, anaSecondary.id))
		).toEqual([]);
		expect(
			await deps.db
				.select()
				.from(steamFamilyGroups)
				.where(eq(steamFamilyGroups.ownerUserId, ana.userId))
		).toEqual([]);
		expect(
			await deps.db
				.select()
				.from(steamFamilyMembers)
				.where(eq(steamFamilyMembers.groupId, anaFamilyId))
		).toEqual([]);
		expect(
			await deps.db.select().from(steamFamilyApps).where(eq(steamFamilyApps.groupId, anaFamilyId))
		).toEqual([]);
		expect(
			await deps.db.select().from(steamAccess).where(eq(steamAccess.userId, ana.userId))
		).toEqual([]);
		expect(
			await deps.db.select().from(steamAccessGames).where(eq(steamAccessGames.userId, ana.userId))
		).toEqual([]);
		expect(
			await deps.db
				.select()
				.from(steamAccessFriends)
				.where(eq(steamAccessFriends.userId, ana.userId))
		).toEqual([]);
		expect(
			await deps.db.select().from(hiddenGames).where(eq(hiddenGames.userId, ana.userId))
		).toEqual([]);

		const meAfter = await reqJson('/api/me', { cookie: ana.cookie });
		expect(meAfter.res.status).toBe(200);
		expect(meAfter.body.user).toBeNull();

		// Shared catalog and another user's records remain untouched.
		expect(await deps.db.select({ n: count() }).from(games)).toEqual([{ n: 1 }]);
		expect(await deps.db.select({ n: count() }).from(gameListings)).toEqual([{ n: 1 }]);
		expect(await deps.db.select().from(user).where(eq(user.id, bob.userId))).toHaveLength(1);
		expect(
			await deps.db.select().from(externalAccounts).where(eq(externalAccounts.userId, bob.userId))
		).toHaveLength(1);
		expect(
			await deps.db.select().from(userGames).where(eq(userGames.userId, bob.userId))
		).toHaveLength(1);
	});
});

function timingCallCount(res: Response, metric: 'db' | 'provider'): number {
	const header = res.headers.get('server-timing') ?? '';
	const match = header.match(new RegExp(`${metric};dur=[\\d.]+;desc="${metric} \\((\\d+)\\)"`));
	expect(match).not.toBeNull();
	return Number(match![1]);
}

describe('Server-Timing, batched DB mutations and CDN Cache-Control', () => {
	let client: Client;

	beforeEach(async () => {
		vi.stubEnv('STEAM_API_KEY', 'test-steam-key');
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
		vi.unstubAllEnvs();
	});

	it('emits Server-Timing without leaking user data on normal, error, redirect and NDJSON stream responses', async () => {
		const STEAM_ID = '76561198000000777';
		const userA = await signUpAndGetCookie('Timer', 'timer-secret@example.com');
		await saveExternalAccount(deps, userA.userId, 'steam', STEAM_ID);

		fakeFetch = mockSteamApi({
			ownedGames: () =>
				Response.json({
					response: {
						game_count: 1,
						games: [{ appid: 620, name: 'Portal 2', playtime_forever: 10 }]
					}
				}),
			appDetails: () =>
				Response.json({
					'620': {
						success: true,
						data: {
							name: 'Portal 2',
							type: 'game',
							genres: [{ description: 'Puzzle' }],
							categories: [{ description: 'Online Co-op' }]
						}
					}
				}),
			fallback: (url) => {
				if (url.includes('storesearch')) {
					return Response.json({ items: [{ id: 620, name: 'Portal 2', tiny_image: '' }] });
				}
			}
		});

		// Concurrent requests sharing deps must not mix provider/db counts.
		const [meRes, searchRes] = await Promise.all([
			req('/api/me', { cookie: userA.cookie }),
			req('/api/steam/search?term=portal')
		]);
		expect(meRes.status).toBe(200);
		expect(searchRes.status).toBe(200);
		const meTiming = meRes.headers.get('server-timing') ?? '';
		expect(meTiming).toMatch(
			/^session;dur=[\d.]+, db;dur=[\d.]+;desc="db \(\d+\)", provider;dur=[\d.]+;desc="provider \(0\)", total;dur=[\d.]+$/
		);
		expect(meTiming).not.toContain('timer-secret@example.com');
		expect(meTiming).not.toContain(STEAM_ID);
		expect(meTiming).not.toContain(userA.userId);
		expect(timingCallCount(searchRes, 'provider')).toBe(1);
		expect(timingCallCount(meRes, 'provider')).toBe(0);

		// Redirect (302), no-body (HEAD) and unknown route (404) all carry Server-Timing.
		const redirectRes = await req('/api/epic/auth/login');
		expect(redirectRes.status).toBe(302);
		expect(redirectRes.headers.get('server-timing')).toContain('total;dur=');

		const headRes = await req('/api/catalog/recommendations', { method: 'HEAD' });
		expect(headRes.status).toBe(200);
		expect(headRes.headers.get('server-timing')).toContain('total;dur=');

		const notFoundRes = await req('/api/does-not-exist');
		expect(notFoundRes.status).toBe(404);
		expect(notFoundRes.headers.get('server-timing')).toContain('total;dur=');

		// Streaming NDJSON keeps streaming intact and marks total as stream.
		const streamRes = await req(`/api/steam/library?steamId=${STEAM_ID}&stream=1`, {
			cookie: userA.cookie
		});
		expect(streamRes.status).toBe(200);
		expect(streamRes.headers.get('content-type')).toContain('application/x-ndjson');
		const streamTiming = streamRes.headers.get('server-timing') ?? '';
		expect(streamTiming).toContain(';desc="stream"');
		expect(streamTiming).not.toContain(STEAM_ID);
		const lines = (await streamRes.text())
			.trim()
			.split('\n')
			.map((line) => JSON.parse(line));
		expect(lines.map((l: { type: string }) => l.type)).toEqual(['progress', 'done']);
	});

	it('batches write + reads into a single DB trip for hidden-games and game-visibility mutations', async () => {
		const owner = await signUpAndGetCookie('Batcher', 'batcher@example.com');

		const baselineRes = await req('/api/me/game-visibility', { cookie: owner.cookie });
		expect(baselineRes.status).toBe(200);
		const baselineDbCalls = timingCallCount(baselineRes, 'db');

		const hideRes = await req('/api/me/hidden-games', {
			method: 'POST',
			cookie: owner.cookie,
			body: { name: 'Zelda Co-op' }
		});
		expect(hideRes.status).toBe(200);
		expect(timingCallCount(hideRes, 'db')).toBe(baselineDbCalls);
		const hideBody = await hideRes.json();
		expect(hideBody.showAdultGames).toBe(false);
		expect(hideBody.hiddenGames).toEqual([
			expect.objectContaining({ matchKey: 'zelda co op', name: 'Zelda Co-op' })
		]);

		const patchRes = await req('/api/me/game-visibility', {
			method: 'PATCH',
			cookie: owner.cookie,
			body: { showAdultGames: true }
		});
		expect(patchRes.status).toBe(200);
		expect(timingCallCount(patchRes, 'db')).toBe(baselineDbCalls);
		const patchBody = await patchRes.json();
		expect(patchBody.showAdultGames).toBe(true);
		expect(patchBody.hiddenGames).toHaveLength(1);

		const delRes = await req('/api/me/hidden-games/zelda%20co%20op', {
			method: 'DELETE',
			cookie: owner.cookie
		});
		expect(delRes.status).toBe(200);
		expect(timingCallCount(delRes, 'db')).toBe(baselineDbCalls);
		const delBody = await delRes.json();
		expect(delBody.showAdultGames).toBe(true);
		expect(delBody.hiddenGames).toEqual([]);
	});

	it('caches only valid, non-empty public responses and never errors, 404s, empty results or personal routes', async () => {
		const owner = await signUpAndGetCookie('Cacher', 'cacher@example.com');

		// Recommendations: empty catalog must not be cached; non-empty catalog gets CDN Cache-Control.
		const emptyRecs = await req('/api/catalog/recommendations?tags=Co-op');
		expect(emptyRecs.status).toBe(200);
		expect(emptyRecs.headers.get('cache-control')).toBeNull();

		await upsertListings(deps, 'steam', [
			makeListing('620', 'Portal 2', {
				tags: ['Co-op', 'Puzzle'],
				requirements: { os: 'Windows 10', memoryGb: 4, rawText: 'OS: Windows 10' }
			}),
			makeListing('730', 'No Reqs Game', {
				tags: ['FPS'],
				requirements: {}
			})
		]);

		const okRecs = await req('/api/catalog/recommendations?tags=Co-op');
		expect(okRecs.status).toBe(200);
		expect(okRecs.headers.get('cache-control')).toMatch(
			/public.*s-maxage=.*stale-while-revalidate=/
		);

		// Requirements: cached on 200, never cached on 404 or 502.
		const okReqs = await req('/api/steam/requirements?appId=620');
		expect(okReqs.status).toBe(200);
		expect(okReqs.headers.get('cache-control')).toMatch(
			/public.*s-maxage=.*stale-while-revalidate=/
		);

		const missingReqs = await req('/api/steam/requirements?appId=730');
		expect(missingReqs.status).toBe(404);
		expect(missingReqs.headers.get('cache-control')).toBeNull();

		const failedReqs = await req('/api/steam/requirements?appId=999999');
		expect(failedReqs.status).toBe(502);
		expect(failedReqs.headers.get('cache-control')).toBeNull();

		// Search: never cached on 502, empty term or empty results; cached when results exist.
		const failedSearch = await req('/api/steam/search?term=portal');
		expect(failedSearch.status).toBe(502);
		expect(failedSearch.headers.get('cache-control')).toBeNull();

		let searchItems: Array<{ id: number; name: string }> = [];
		fakeFetch = mockSteamApi({
			fallback: (url) => {
				if (url.includes('storesearch')) return Response.json({ items: searchItems });
			}
		});

		const emptyTermSearch = await req('/api/steam/search');
		expect(emptyTermSearch.status).toBe(200);
		expect(emptyTermSearch.headers.get('cache-control')).toBeNull();

		const emptyResultsSearch = await req('/api/steam/search?term=nothing');
		expect(emptyResultsSearch.status).toBe(200);
		expect(emptyResultsSearch.headers.get('cache-control')).toBeNull();

		searchItems = [{ id: 620, name: 'Portal 2' }];
		const okSearch = await req('/api/steam/search?term=portal');
		expect(okSearch.status).toBe(200);
		expect(okSearch.headers.get('cache-control')).toMatch(
			/public.*s-maxage=.*stale-while-revalidate=/
		);

		// Personal routes must never be marked public.
		const meRes = await req('/api/me', { cookie: owner.cookie });
		expect(meRes.headers.get('cache-control') ?? '').not.toContain('public');
		const visRes = await req('/api/me/game-visibility', { cookie: owner.cookie });
		expect(visRes.headers.get('cache-control') ?? '').not.toContain('public');
	});

	it('POST /api/steam/wishlists checks permission per SteamID, never queries or reveals strangers, and never persists wishlists', async () => {
		const SELF = '76561198000000101';
		const FRIEND = '76561198000000102';
		const STRANGER = '76561198000000103';

		const ana = await signUpAndGetCookie('Ana', 'ana-wish@example.com');
		await saveExternalAccount(deps, ana.userId, 'steam', SELF);

		await upsertListings(deps, 'steam', [
			makeListing('413150', 'Stardew Valley', {
				tags: ['Farming', 'Online Co-op'],
				coopModes: ['Online Co-op'],
				rating: 96,
				price: {
					currency: 'USD',
					initial: 1499,
					final: 1499,
					discountPercent: 0,
					formatted: '$14.99'
				}
			}),
			makeListing('892970', 'Valheim', {
				tags: ['Survival', 'Online Co-op'],
				coopModes: ['Online Co-op'],
				rating: 92,
				price: {
					currency: 'USD',
					initial: 1999,
					final: 1999,
					discountPercent: 0,
					formatted: '$19.99'
				}
			})
		]);

		const askedWishlists: string[] = [];
		fakeFetch = mockSteamApi({
			friendList: (_, of) =>
				Response.json({
					friendslist: {
						friends: of === SELF ? [{ steamid: FRIEND }] : of === FRIEND ? [{ steamid: SELF }] : []
					}
				}),
			fallback: (rawUrl) => {
				if (rawUrl.includes('IWishlistService/GetWishlist')) {
					const steamId = new URL(rawUrl).searchParams.get('steamid') ?? '';
					askedWishlists.push(steamId);
					if (steamId === SELF) {
						return Response.json({
							response: { items: [{ appid: 413150, priority: 1, date_added: 1_700_000_001 }] }
						});
					}
					if (steamId === FRIEND) {
						return Response.json({
							response: { items: [{ appid: 892970, priority: 2, date_added: 1_700_000_002 }] }
						});
					}
					return Response.json({
						response: { items: [{ appid: 413150, priority: 1, date_added: 1_700_000_003 }] }
					});
				}
			}
		});

		// Anonymous caller without Steam proof is rejected before touching Steam.
		expect(
			(await req('/api/steam/wishlists', { method: 'POST', body: { steamIds: [SELF] } })).status
		).toBe(401);

		// Invalid input returns 400 and does not echo the malformed id.
		const bad = await reqJson('/api/steam/wishlists', {
			method: 'POST',
			cookie: ana.cookie,
			body: { steamIds: ['not-a-valid-steamid'] }
		});
		expect(bad.res.status).toBe(400);
		expect(JSON.stringify(bad.body)).not.toContain('not-a-valid-steamid');

		// Asking only for a stranger fails with 403 and never calls GetWishlist.
		const denied = await reqJson('/api/steam/wishlists', {
			method: 'POST',
			cookie: ana.cookie,
			body: { steamIds: [STRANGER] }
		});
		expect(denied.res.status).toBe(403);
		expect(askedWishlists).toEqual([]);
		expect(JSON.stringify(denied.body)).not.toContain(STRANGER);

		// Mixed batch reads only permitted accounts and silently omits the stranger.
		const ok = await reqJson('/api/steam/wishlists', {
			method: 'POST',
			cookie: ana.cookie,
			body: { steamIds: [SELF, FRIEND, STRANGER] }
		});
		expect(ok.res.status).toBe(200);
		expect(ok.res.headers.get('cache-control')).toContain('private');
		expect(ok.res.headers.get('cache-control')).not.toContain('public');
		expect(askedWishlists.toSorted()).toEqual([SELF, FRIEND]);
		expect(Object.keys(ok.body.wishlists).toSorted()).toEqual([SELF, FRIEND]);
		expect(ok.body.wishlists[STRANGER]).toBeUndefined();
		expect(ok.body.games.map((g: { appId: number }) => g.appId).toSorted()).toEqual([
			413150, 892970
		]);

		// Wishlists are never persisted to kv_cache or any non-catalog table.
		expect(await deps.db.select().from(kvCache)).toEqual([]);
	});

	it('POST /api/steam/wishlists enforces both viewer and owner adult/hidden visibility and omits uncataloged apps', async () => {
		const VIEWER_STEAM = '76561198000000201';
		const FRIEND_STEAM = '76561198000000202';

		const viewer = await signUpAndGetCookie('Viewer', 'viewer-wish@example.com');
		const friend = await signUpAndGetCookie('Friend', 'friend-wish@example.com');
		await saveExternalAccount(deps, viewer.userId, 'steam', VIEWER_STEAM);
		await saveExternalAccount(deps, friend.userId, 'steam', FRIEND_STEAM);

		await upsertListings(deps, 'steam', [
			makeListing('413150', 'Safe Co-op', {
				tags: ['Online Co-op'],
				coopModes: ['Online Co-op']
			}),
			makeListing('666001', 'Adult Co-op', {
				tags: ['Online Co-op'],
				coopModes: ['Online Co-op'],
				isNsfw: true,
				providerMeta: { appId: 666001, isNsfw: true, contentDescriptorIds: [3] }
			}),
			makeListing('666002', 'Owner Hidden Co-op', {
				tags: ['Online Co-op'],
				coopModes: ['Online Co-op']
			}),
			makeListing('666003', 'Viewer Hidden Co-op', {
				tags: ['Online Co-op'],
				coopModes: ['Online Co-op']
			})
		]);

		// Friend hides 666002; viewer hides 666003.
		await req('/api/me/hidden-games', {
			method: 'POST',
			cookie: friend.cookie,
			body: { name: 'Owner Hidden Co-op' }
		});
		await req('/api/me/hidden-games', {
			method: 'POST',
			cookie: viewer.cookie,
			body: { name: 'Viewer Hidden Co-op' }
		});

		fakeFetch = mockSteamApi({
			friendList: (_, of) =>
				Response.json({
					friendslist: {
						friends: [{ steamid: of === VIEWER_STEAM ? FRIEND_STEAM : VIEWER_STEAM }]
					}
				}),
			appDetails: (_, appIds) =>
				Response.json({
					[appIds]: { success: false }
				}),
			fallback: (rawUrl) => {
				if (rawUrl.includes('IWishlistService/GetWishlist')) {
					return Response.json({
						response: {
							items: [
								{ appid: 413150, priority: 1, date_added: 1_700_000_001 },
								{ appid: 666001, priority: 2, date_added: 1_700_000_002 },
								{ appid: 666002, priority: 3, date_added: 1_700_000_003 },
								{ appid: 666003, priority: 4, date_added: 1_700_000_004 },
								{ appid: 999888, priority: 5, date_added: 1_700_000_005 }
							]
						}
					});
				}
			}
		});

		const loadFriendWishlist = async () => {
			const { res, body } = await reqJson('/api/steam/wishlists', {
				method: 'POST',
				cookie: viewer.cookie,
				body: { steamIds: [FRIEND_STEAM] }
			});
			expect(res.status).toBe(200);
			return body.games.map((g: { appId: number }) => g.appId).toSorted();
		};

		// Viewer turns adult games ON, while friend keeps adult games OFF -> adult game still hidden.
		await req('/api/me/game-visibility', {
			method: 'PATCH',
			cookie: viewer.cookie,
			body: { showAdultGames: true }
		});
		expect(await loadFriendWishlist()).toEqual([413150]);

		// Friend turns adult games ON too -> adult game appears; hidden games & uncataloged 999888 stay out.
		await req('/api/me/game-visibility', {
			method: 'PATCH',
			cookie: friend.cookie,
			body: { showAdultGames: true }
		});
		expect(await loadFriendWishlist()).toEqual([413150, 666001]);

		// Viewer turns adult games OFF -> adult game disappears again even though friend allows it.
		await req('/api/me/game-visibility', {
			method: 'PATCH',
			cookie: viewer.cookie,
			body: { showAdultGames: false }
		});
		expect(await loadFriendWishlist()).toEqual([413150]);
	});
});
