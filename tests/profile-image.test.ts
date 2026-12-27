import { createClient, type Client } from '@libsql/client';
import { eq } from 'drizzle-orm';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getProfileAvatar } from '../src/lib/domain/friends';
import { createApi } from '../src/lib/server/api';
import { saveEpicSnapshot, saveExternalAccount } from '../src/lib/server/db/accounts';
import { user as userTable } from '../src/lib/server/db/schema';
import { createServerDeps, type ServerDeps } from '../src/lib/server/deps';
import { createMemoryImageStore, type MemoryImageStore } from '../src/lib/server/image-store';
import { PROFILE_IMAGE_SIZE } from '../src/lib/server/profile-image';
import { extractCookies, mockSteamApi, refuseFetch } from './helpers';

let client: Client;
let deps: ServerDeps;
let imageStore: MemoryImageStore;
let api: ReturnType<typeof createApi>;
let fakeFetch: typeof fetch;

const ORIGIN = 'http://localhost:5173';
const PASSWORD = 'Password123!';

async function signUp(name: string, email: string): Promise<{ cookie: string; userId: string }> {
	const res = await api.request(`${ORIGIN}/api/auth/sign-up/email`, {
		method: 'POST',
		headers: { 'content-type': 'application/json', origin: ORIGIN },
		body: JSON.stringify({ name, email, password: PASSWORD })
	});
	expect(res.status).toBe(200);
	const body = await res.json();
	return { cookie: extractCookies(res), userId: body.user.id as string };
}

function uploadImage(
	cookie: string,
	bytes: Buffer | Uint8Array,
	options: { filename?: string; mimeType?: string } = {}
) {
	const form = new FormData();
	form.set(
		'file',
		new File([new Uint8Array(bytes)], options.filename ?? 'avatar.png', {
			type: options.mimeType ?? 'image/png'
		})
	);
	return api.request(`${ORIGIN}/api/me/profile-image`, {
		method: 'POST',
		headers: { cookie },
		body: form
	});
}

async function makeSolidPng(
	r: number,
	g: number,
	b: number,
	width = 64,
	height = 64
): Promise<Buffer> {
	return sharp({
		create: { width, height, channels: 3, background: { r, g, b } }
	})
		.png()
		.toBuffer();
}

/**
 * 200x100 JPEG with left half red and right half blue, tagged with EXIF Orientation=6 (90° CW)
 * and GPS coordinates. After applying EXIF orientation, the top half is red and the bottom is blue.
 */
async function makeExifGpsRotatedJpeg(): Promise<Buffer> {
	const width = 200;
	const height = 100;
	const raw = Buffer.alloc(width * height * 3);
	for (let y = 0; y < height; y += 1) {
		for (let x = 0; x < width; x += 1) {
			const offset = (y * width + x) * 3;
			if (x < width / 2) {
				raw[offset] = 240;
				raw[offset + 1] = 20;
				raw[offset + 2] = 20;
			} else {
				raw[offset] = 20;
				raw[offset + 1] = 20;
				raw[offset + 2] = 240;
			}
		}
	}
	return sharp(raw, { raw: { width, height, channels: 3 } })
		.jpeg({ quality: 95 })
		.withMetadata({ orientation: 6 })
		.withExifMerge({
			IFD0: {
				ImageDescription: 'SECRET_EXIF_MARKER_12345'
			},
			IFD3: {
				GPSLatitudeRef: 'N',
				GPSLatitude: '37/1 46/1 30/1',
				GPSLongitudeRef: 'W',
				GPSLongitude: '122/1 25/1 10/1'
			}
		})
		.toBuffer();
}

function decodeDataUrl(url: string): Buffer {
	const withoutFragment = url.split('#')[0];
	const base64 = withoutFragment.split(',')[1] ?? '';
	return Buffer.from(base64, 'base64');
}

describe('profile image API, storage & visibility', () => {
	beforeEach(async () => {
		vi.stubEnv('STEAM_API_KEY', 'test-steam-key');
		client = createClient({ url: ':memory:' });
		fakeFetch = refuseFetch;
		imageStore = createMemoryImageStore();
		deps = createServerDeps({
			client,
			fetch: (input, init) => fakeFetch(input, init),
			imageStore,
			migrate: true
		});
		await deps.ready();
		api = createApi(deps);
	});

	afterEach(() => {
		client.close();
		vi.unstubAllEnvs();
	});

	it('rejects files that lie about their type (SVG, text, animated WebP) and oversized pixel dimensions', async () => {
		const ana = await signUp('Ana', 'ana@example.com');

		const fakeSvg = Buffer.from(
			'<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'
		);
		const svgRes = await uploadImage(ana.cookie, fakeSvg, {
			filename: 'avatar.png',
			mimeType: 'image/png'
		});
		expect(svgRes.status).toBe(400);
		expect((await svgRes.json()).code).toBe('profile_image_invalid_type');

		const fakeText = Buffer.from('not really a jpeg image at all');
		const textRes = await uploadImage(ana.cookie, fakeText, {
			filename: 'photo.jpg',
			mimeType: 'image/jpeg'
		});
		expect(textRes.status).toBe(400);
		expect((await textRes.json()).code).toBe('profile_image_invalid_type');

		// 2-frame animated WebP with distinct frames so libwebp keeps both pages.
		const frame1 = await sharp({
			create: { width: 32, height: 32, channels: 4, background: { r: 240, g: 20, b: 20, alpha: 1 } }
		})
			.raw()
			.toBuffer();
		const frame2 = await sharp({
			create: { width: 32, height: 32, channels: 4, background: { r: 20, g: 20, b: 240, alpha: 1 } }
		})
			.raw()
			.toBuffer();
		const animatedWebp = await sharp(Buffer.concat([frame1, frame2]), {
			raw: { width: 32, height: 64, channels: 4, pageHeight: 32 }
		})
			.webp({ delay: [100, 100] })
			.toBuffer();
		expect((await sharp(animatedWebp).metadata()).pages).toBe(2);
		const animRes = await uploadImage(ana.cookie, animatedWebp, {
			filename: 'anim.webp',
			mimeType: 'image/webp'
		});
		expect(animRes.status).toBe(400);
		expect((await animRes.json()).code).toBe('profile_image_animated');

		// Highly compressible PNG with dimensions exceeding the 10,000px side / 25MP decompression cap.
		const pixelBomb = await makeSolidPng(10, 20, 30, 10_001, 16);
		const bombRes = await uploadImage(ana.cookie, pixelBomb, {
			filename: 'bomb.png',
			mimeType: 'image/png'
		});
		expect(bombRes.status).toBe(400);
		const bombBody = await bombRes.json();
		expect(bombBody.code).toBe('profile_image_too_large_dimensions');
		expect(bombBody.error).not.toMatch(/vips|sharp|pixel limit/i);

		expect(imageStore.size()).toBe(0);
	});

	it('stops reading an oversized upload stream early even when Content-Length is missing or understated', async () => {
		const ana = await signUp('Ana', 'ana@example.com');

		const chunkSize = 256 * 1024;
		const totalChunks = 40; // 10 MiB total if fully consumed
		let chunksRead = 0;

		const stream = new ReadableStream<Uint8Array>({
			pull(controller) {
				if (chunksRead >= totalChunks) {
					controller.close();
					return;
				}
				chunksRead += 1;
				controller.enqueue(new Uint8Array(chunkSize));
			}
		});

		// Lying small Content-Length header must not bypass the streaming byte cap.
		const request = new Request(`${ORIGIN}/api/me/profile-image`, {
			method: 'POST',
			headers: {
				cookie: ana.cookie,
				'content-type': 'multipart/form-data; boundary=----qcooptest',
				'content-length': '128'
			},
			body: stream,
			// @ts-expect-error Node fetch Request requires duplex for ReadableStream bodies
			duplex: 'half'
		});

		const res = await api.request(request);
		expect(res.status).toBe(413);
		expect((await res.json()).code).toBe('profile_image_too_large');
		expect(chunksRead).toBeLessThan(totalChunks);
		expect(imageStore.size()).toBe(0);
	});

	it('converts uploads to square WebP, applies EXIF orientation, strips GPS/EXIF metadata, and keeps URLs unpredictable', async () => {
		const ana = await signUp('AnaSecretName', 'ana@example.com');
		const jpegWithGps = await makeExifGpsRotatedJpeg();
		const inputMeta = await sharp(jpegWithGps).metadata();
		expect(inputMeta.exif).toBeDefined();
		expect(inputMeta.orientation).toBe(6);
		expect(jpegWithGps.toString('latin1')).toContain('SECRET_EXIF_MARKER_12345');

		const res = await uploadImage(ana.cookie, jpegWithGps, {
			filename: 'camera.jpg',
			mimeType: 'image/jpeg'
		});
		expect(res.status).toBe(200);
		const body = await res.json();
		expect(body.profileImageSource).toBe('upload');
		expect(body.profileImage).toMatch(/^data:image\/webp;base64,/);
		expect(body.profileImage).not.toContain(ana.userId);
		expect(body.profileImage).not.toContain('AnaSecretName');

		const storedBytes = decodeDataUrl(body.profileImage);
		const meta = await sharp(storedBytes).metadata();
		expect(meta.format).toBe('webp');
		expect(meta.width).toBe(PROFILE_IMAGE_SIZE);
		expect(meta.height).toBe(PROFILE_IMAGE_SIZE);
		expect(meta.exif).toBeUndefined();
		expect(meta.xmp).toBeUndefined();
		expect(meta.iptc).toBeUndefined();
		expect(storedBytes.toString('latin1')).not.toContain('SECRET_EXIF_MARKER_12345');

		// Orientation=6 rotated left-red/right-blue 90° CW into top-red/bottom-blue.
		const { data, info } = await sharp(storedBytes).raw().toBuffer({ resolveWithObject: true });
		const topIdx = (16 * info.width + Math.floor(info.width / 2)) * info.channels;
		const bottomIdx =
			((info.height - 16) * info.width + Math.floor(info.width / 2)) * info.channels;
		expect(data[topIdx]).toBeGreaterThan(180); // top is red
		expect(data[topIdx + 2]).toBeLessThan(80);
		expect(data[bottomIdx + 2]).toBeGreaterThan(180); // bottom is blue
		expect(data[bottomIdx]).toBeLessThan(80);
	});

	it('deletes the previous upload on replace, Steam switch, remove, and concurrent uploads without orphans', async () => {
		const anaSteamId = '76561198000000101';
		let steamAvatar = 'https://avatars.steamstatic.com/initial_full.jpg';
		fakeFetch = mockSteamApi({
			playerSummaries: (_url, ids) =>
				Response.json({
					response: {
						players: ids.map((steamid) => ({
							steamid,
							personaname: 'Ana',
							avatarfull: steamAvatar,
							communityvisibilitystate: 3
						}))
					}
				})
		});

		const ana = await signUp('Ana', 'ana@example.com');
		await saveExternalAccount(deps, ana.userId, 'steam', anaSteamId);

		const pngA = await makeSolidPng(200, 10, 10);
		const pngB = await makeSolidPng(10, 200, 10);
		const pngC = await makeSolidPng(10, 10, 200);

		const up1 = await (await uploadImage(ana.cookie, pngA)).json();
		expect(imageStore.size()).toBe(1);
		expect(imageStore.has(up1.profileImage)).toBe(true);

		// Replace deletes old blob.
		const up2 = await (await uploadImage(ana.cookie, pngB)).json();
		expect(up2.profileImage).not.toBe(up1.profileImage);
		expect(imageStore.size()).toBe(1);
		expect(imageStore.has(up1.profileImage)).toBe(false);
		expect(imageStore.has(up2.profileImage)).toBe(true);

		// Two simultaneous uploads leave exactly one blob matching the active DB row.
		const [resC1, resC2] = await Promise.all([
			uploadImage(ana.cookie, pngA),
			uploadImage(ana.cookie, pngC)
		]);
		expect(resC1.status).toBe(200);
		expect(resC2.status).toBe(200);
		const meAfterConcurrent = await (
			await api.request(`${ORIGIN}/api/me`, { headers: { cookie: ana.cookie } })
		).json();
		expect(imageStore.size()).toBe(1);
		expect(imageStore.has(meAfterConcurrent.user.profileImage)).toBe(true);

		// Switching to Steam avatar deletes the uploaded blob.
		const steamRes = await api.request(`${ORIGIN}/api/me/profile-image/steam`, {
			method: 'PUT',
			headers: { cookie: ana.cookie }
		});
		expect(steamRes.status).toBe(200);
		expect(await steamRes.json()).toEqual({
			profileImage: steamAvatar,
			profileImageSource: 'steam'
		});
		expect(imageStore.size()).toBe(0);

		// Reading Steam profile in GET /api/steam/access passively refreshes a changed Steam avatar.
		steamAvatar = 'https://avatars.steamstatic.com/updated_full.jpg';
		const accessRes = await api.request(`${ORIGIN}/api/steam/access`, {
			headers: { cookie: ana.cookie }
		});
		expect(accessRes.status).toBe(200);
		const meAfterRefresh = await (
			await api.request(`${ORIGIN}/api/me`, { headers: { cookie: ana.cookie } })
		).json();
		expect(meAfterRefresh.user.profileImage).toBe(steamAvatar);
		expect(meAfterRefresh.user.profileImageSource).toBe('steam');

		// Disconnecting Steam clears a Steam-sourced profile image.
		await api.request(`${ORIGIN}/api/steam/disconnect`, {
			method: 'POST',
			headers: { cookie: ana.cookie }
		});
		const meAfterDisconnect = await (
			await api.request(`${ORIGIN}/api/me`, { headers: { cookie: ana.cookie } })
		).json();
		expect(meAfterDisconnect.user.profileImage).toBeNull();
		expect(meAfterDisconnect.user.profileImageSource).toBeNull();

		// Removing an uploaded image deletes the blob and clears DB fields.
		const up3 = await (await uploadImage(ana.cookie, pngA)).json();
		expect(imageStore.has(up3.profileImage)).toBe(true);
		const delRes = await api.request(`${ORIGIN}/api/me/profile-image`, {
			method: 'DELETE',
			headers: { cookie: ana.cookie }
		});
		expect(delRes.status).toBe(200);
		expect(await delRes.json()).toEqual({ profileImage: null, profileImageSource: null });
		expect(imageStore.size()).toBe(0);
	});

	it('deletes the uploaded file when the user deletes their account, and keeps it on failed delete', async () => {
		const ana = await signUp('Ana', 'ana@example.com');
		const uploaded = await (await uploadImage(ana.cookie, await makeSolidPng(90, 90, 200))).json();
		expect(imageStore.size()).toBe(1);

		const badDelete = await api.request(`${ORIGIN}/api/auth/delete-user`, {
			method: 'POST',
			headers: { 'content-type': 'application/json', origin: ORIGIN, cookie: ana.cookie },
			body: JSON.stringify({ password: 'WrongPassword!' })
		});
		expect(badDelete.status).toBe(400);
		expect(imageStore.size()).toBe(1);
		expect(imageStore.has(uploaded.profileImage)).toBe(true);

		const goodDelete = await api.request(`${ORIGIN}/api/auth/delete-user`, {
			method: 'POST',
			headers: { 'content-type': 'application/json', origin: ORIGIN, cookie: ana.cookie },
			body: JSON.stringify({ password: PASSWORD })
		});
		expect(goodDelete.status).toBe(200);
		expect(imageStore.size()).toBe(0);
	});

	it('exposes the profile image only to the owner and Steam/Epic friends, never to non-friends, and ignores Better Auth update-user image', async () => {
		const anaSteam = '76561198000000201';
		const betoSteam = '76561198000000202';
		const carlosSteam = '76561198000000203';

		fakeFetch = mockSteamApi({
			friendList: (_url, steamId) => {
				if (steamId === betoSteam) {
					return Response.json({ friendslist: { friends: [{ steamid: anaSteam }] } });
				}
				if (steamId === carlosSteam) {
					return Response.json({ friendslist: { friends: [] } });
				}
				return Response.json({ friendslist: { friends: [{ steamid: betoSteam }] } });
			},
			playerSummaries: (_url, ids) =>
				Response.json({
					response: {
						players: ids.map((steamid) => ({
							steamid,
							personaname: steamid === anaSteam ? 'AnaSteam' : steamid,
							avatarfull: `https://avatars.steamstatic.com/${steamid}.jpg`,
							communityvisibilitystate: 3
						}))
					}
				})
		});

		const ana = await signUp('Ana', 'ana@example.com');
		const beto = await signUp('Beto', 'beto@example.com');
		const carlos = await signUp('Carlos', 'carlos@example.com');

		await saveExternalAccount(deps, ana.userId, 'steam', anaSteam);
		await saveExternalAccount(deps, beto.userId, 'steam', betoSteam);
		await saveExternalAccount(deps, carlos.userId, 'steam', carlosSteam);

		await saveEpicSnapshot(deps, ana.userId, {
			accountId: 'epic-ana',
			displayName: 'AnaEpic',
			friends: [{ accountId: 'epic-beto', displayName: 'BetoEpic' }],
			friendsSynced: true
		});
		await saveEpicSnapshot(deps, beto.userId, {
			accountId: 'epic-beto',
			displayName: 'BetoEpic',
			friends: [{ accountId: 'epic-ana', displayName: 'AnaEpic' }],
			friendsSynced: true
		});
		await saveEpicSnapshot(deps, carlos.userId, {
			accountId: 'epic-carlos',
			displayName: 'CarlosEpic',
			friends: [],
			friendsSynced: true
		});

		// Better Auth update-user writes user.image, which must never leak to /api/me or friends.
		const updateRes = await api.request(`${ORIGIN}/api/auth/update-user`, {
			method: 'POST',
			headers: { 'content-type': 'application/json', origin: ORIGIN, cookie: ana.cookie },
			body: JSON.stringify({
				image: 'https://evil.example/tracker.png',
				profileImageUrl: 'https://evil.example/injected.png'
			})
		});
		expect(updateRes.status).toBe(200);
		const dbAna = await deps.db.select().from(userTable).where(eq(userTable.id, ana.userId)).get();
		expect(dbAna?.image).toBe('https://evil.example/tracker.png');
		expect(dbAna?.profileImageUrl).toBeNull();

		const anaMeBefore = await (
			await api.request(`${ORIGIN}/api/me`, { headers: { cookie: ana.cookie } })
		).json();
		expect(anaMeBefore.user.profileImage).toBeNull();

		const betoSteamFriendsBefore = await (
			await api.request(`${ORIGIN}/api/steam/friends?steamId=${betoSteam}`, {
				headers: { cookie: beto.cookie }
			})
		).json();
		expect(betoSteamFriendsBefore.friends[0].qcoopProfileImage).toBeNull();

		const betoEpicFriendsBefore = await (
			await api.request(`${ORIGIN}/api/epic/friends`, { headers: { cookie: beto.cookie } })
		).json();
		expect(betoEpicFriendsBefore.friends[0].qcoopProfileImage).toBeNull();

		// Now Ana uploads a real QuickCoop profile image.
		const uploaded = await (await uploadImage(ana.cookie, await makeSolidPng(40, 180, 90))).json();

		// Steam friend Beto receives it.
		const betoSteamFriends = await (
			await api.request(`${ORIGIN}/api/steam/friends?steamId=${betoSteam}`, {
				headers: { cookie: beto.cookie }
			})
		).json();
		expect(betoSteamFriends.friends[0]).toMatchObject({
			steamId: anaSteam,
			qcoopUserId: ana.userId,
			qcoopProfileImage: uploaded.profileImage
		});

		// Epic friend Beto receives it.
		const betoEpicFriends = await (
			await api.request(`${ORIGIN}/api/epic/friends`, { headers: { cookie: beto.cookie } })
		).json();
		expect(betoEpicFriends.friends[0]).toMatchObject({
			accountId: 'epic-ana',
			qcoopUserId: ana.userId,
			qcoopProfileImage: uploaded.profileImage
		});

		// Non-friend Carlos cannot see Ana's image via his friend lists or by querying Ana's Steam friends.
		const carlosSteamFriends = await (
			await api.request(`${ORIGIN}/api/steam/friends?steamId=${carlosSteam}`, {
				headers: { cookie: carlos.cookie }
			})
		).json();
		expect(carlosSteamFriends.friends).toEqual([]);
		const carlosSnooping = await api.request(`${ORIGIN}/api/steam/friends?steamId=${anaSteam}`, {
			headers: { cookie: carlos.cookie }
		});
		expect(carlosSnooping.status).toBe(403);
		const carlosEpicFriends = await (
			await api.request(`${ORIGIN}/api/epic/friends`, { headers: { cookie: carlos.cookie } })
		).json();
		expect(carlosEpicFriends.friends).toEqual([]);
	});

	it('reports uploads unavailable and returns 503 when no image store is configured', async () => {
		const noStoreClient = createClient({ url: ':memory:' });
		const noStoreDeps = createServerDeps({
			client: noStoreClient,
			fetch: refuseFetch,
			imageStore: null,
			migrate: true
		});
		await noStoreDeps.ready();
		const noStoreApi = createApi(noStoreDeps);

		try {
			const signUpRes = await noStoreApi.request(`${ORIGIN}/api/auth/sign-up/email`, {
				method: 'POST',
				headers: { 'content-type': 'application/json', origin: ORIGIN },
				body: JSON.stringify({ name: 'NoBlob', email: 'noblob@example.com', password: PASSWORD })
			});
			const cookie = extractCookies(signUpRes);

			const meBody = await (
				await noStoreApi.request(`${ORIGIN}/api/me`, { headers: { cookie } })
			).json();
			expect(meBody.profileImageUploadAvailable).toBe(false);

			const form = new FormData();
			form.set(
				'file',
				new File([new Uint8Array(await makeSolidPng(10, 10, 10))], 'a.png', { type: 'image/png' })
			);
			const uploadRes = await noStoreApi.request(`${ORIGIN}/api/me/profile-image`, {
				method: 'POST',
				headers: { cookie },
				body: form
			});
			expect(uploadRes.status).toBe(503);
			expect((await uploadRes.json()).code).toBe('profile_image_upload_unavailable');
		} finally {
			noStoreClient.close();
		}
	});
});

describe('getProfileAvatar precedence and determinism', () => {
	it('prefers QuickCoop profile image over store avatar regardless of identity order', () => {
		const steam = {
			platform: 'steam' as const,
			accountId: '76561198000000001',
			displayName: 'Ana',
			avatar: 'https://steam.example/a.jpg',
			qcoopUserId: 'u1',
			qcoopProfileImage: null
		};
		const epic = {
			platform: 'epic' as const,
			accountId: 'epic-1',
			displayName: 'AnaE',
			avatar: null,
			qcoopUserId: 'u1',
			qcoopProfileImage: 'https://blob.example/qcoop.webp'
		};

		expect(getProfileAvatar({ identities: [steam, epic] })).toBe('https://blob.example/qcoop.webp');
		expect(getProfileAvatar({ identities: [epic, steam] })).toBe('https://blob.example/qcoop.webp');
	});

	it('falls back to store avatar deterministically across merged accounts regardless of order', () => {
		const first = {
			platform: 'steam' as const,
			accountId: '76561198000000001',
			displayName: 'Ana1',
			avatar: 'https://steam.example/first.jpg'
		};
		const second = {
			platform: 'steam' as const,
			accountId: '76561198000000002',
			displayName: 'Ana2',
			avatar: 'https://steam.example/second.jpg'
		};

		const ab = getProfileAvatar({ identities: [first, second] });
		const ba = getProfileAvatar({ identities: [second, first] });
		expect(ab).toBe('https://steam.example/first.jpg');
		expect(ba).toBe(ab);
	});
});
