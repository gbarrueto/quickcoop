import { createClient, type Client } from '@libsql/client';
import { count } from 'drizzle-orm';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { api } from '../src/lib/server/api';
import { getCachedListings, upsertListings } from '../src/lib/server/db/catalog';
import { __setTestDbClient, ensureDbSchema, getDb } from '../src/lib/server/db/client';
import { deleteCache, getCache, setCache } from '../src/lib/server/db/kv-cache';
import { gameListings, games } from '../src/lib/server/db/schema';

describe('Turso/libSQL persistence & Hono API', () => {
	let client: Client;
	const originalCurationSecret = process.env.CURATION_SECRET;

	beforeEach(async () => {
		client = createClient({ url: ':memory:' });
		__setTestDbClient(client);
		await ensureDbSchema();
	});

	afterEach(() => {
		if (originalCurationSecret === undefined) {
			delete process.env.CURATION_SECRET;
		} else {
			process.env.CURATION_SECRET = originalCurationSecret;
		}
	});

	afterAll(() => {
		__setTestDbClient(null);
	});

	it('kv-cache expires TTL entries and cleans them up on read', async () => {
		await setCache('test:key', { hello: 'world' }, 60);
		expect(await getCache<{ hello: string }>('test:key')).toEqual({ hello: 'world' });

		await deleteCache('test:key');
		expect(await getCache('test:key')).toBeNull();

		await setCache('test:expired', { stale: true }, -1);
		expect(await getCache('test:expired')).toBeNull();
	});

	it('upsertListings shares canonical games across stores and updates in-place with zero orphan rows', async () => {
		const steamIds = await upsertListings('steam', [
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

		const canonicalGameId = (await getCachedListings('steam', ['620'])).get('620')!.gameId;

		await upsertListings('epic', [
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

		const reupsertedIds = await upsertListings('steam', [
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
		const db = getDb();
		const [{ value: gameCount }] = await db.select({ value: count() }).from(games);
		const [{ value: listingCount }] = await db.select({ value: count() }).from(gameListings);
		expect(gameCount).toBe(1);
		expect(listingCount).toBe(2);

		const epicCached = (await getCachedListings('epic', ['epic-portal-2'])).get('epic-portal-2');
		expect(epicCached?.gameId).toBe(canonicalGameId);
		// Re-upserting Steam must preserve tags merged from Epic on the canonical games row
		expect(epicCached?.gameTags).toEqual(
			expect.arrayContaining(['Puzzle', 'Co-op', 'Sci-Fi', 'First-Person'])
		);
	});

	it('GET /api/catalog/recommendations ranks Turso catalog candidates by tag overlap', async () => {
		await upsertListings('steam', [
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

	it('GET & POST /api/admin/curate enforce CURATION_SECRET and backfill incomplete Epic listings', async () => {
		process.env.CURATION_SECRET = 'test-curation-secret';

		await upsertListings('epic', [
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

		const cached = (await getCachedListings('epic', ['epic-it-takes-two'])).get(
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

	it('GET /api/steam/library?stream=1 emits NDJSON progress only when uncached games exist', async () => {
		const originalFetch = globalThis.fetch;
		const originalSteamKey = process.env.STEAM_API_KEY;
		process.env.STEAM_API_KEY = 'test-steam-key';

		// Pre-cache app 620 so only app 400 is missing from the catalog
		await upsertListings('steam', [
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

		globalThis.fetch = (async (input: string | URL | Request) => {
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
			const firstRes = await api.request('/api/steam/library?steamId=76561198000000001&stream=1');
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
			const secondRes = await api.request('/api/steam/library?steamId=76561198000000001&stream=1');
			expect(secondRes.status).toBe(200);
			expect(secondRes.headers.get('content-type')).toContain('application/json');
			const secondBody = (await secondRes.json()) as { games: Array<{ appId: number }> };
			expect(secondBody.games.map((g) => g.appId)).toEqual([620, 400]);
		} finally {
			globalThis.fetch = originalFetch;
			if (originalSteamKey === undefined) {
				delete process.env.STEAM_API_KEY;
			} else {
				process.env.STEAM_API_KEY = originalSteamKey;
			}
		}
	});
});
