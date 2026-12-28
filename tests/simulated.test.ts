import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createApi } from '../src/lib/server/api';
import type { ServerDeps } from '../src/lib/server/deps';
import {
	createSimulatedDeps,
	simulatedEmail,
	SIMULATED_PASSWORD
} from '../src/lib/server/simulated';
import { SCENARIOS } from '../src/lib/server/simulated/scenarios';
import { simulatedSteamId, webToken } from '../src/lib/server/simulated/steam';
import { extractCookies } from './helpers';

let deps: ServerDeps;
let api: ReturnType<typeof createApi>;

beforeEach(async () => {
	vi.stubEnv('STEAM_API_KEY', 'simulated');
	deps = await createSimulatedDeps();
	api = createApi(deps);
});

afterEach(() => {
	deps.client.close();
	vi.unstubAllEnvs();
});

async function signIn(index: number) {
	const res = await api.request('http://localhost:5173/api/auth/sign-in/email', {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ email: simulatedEmail(index), password: SIMULATED_PASSWORD })
	});
	expect(res.status).toBe(200);
	const cookie = extractCookies(res);
	return async (path: string, body?: unknown) => {
		const answer = await api.request(`http://localhost:5173${path}`, {
			method: body ? 'POST' : 'GET',
			headers: { cookie, 'content-type': 'application/json' },
			body: body ? JSON.stringify(body) : undefined
		});
		expect(answer.status).toBe(200);
		return answer.json();
	};
}

const names = (games: Array<{ name: string }>) => games.map((game) => game.name).toSorted();

it('simulated Steam hides a "friends only" library from the server key and shows it to a friend', async () => {
	const index = SCENARIOS.findIndex((scenario) => scenario.friend.visibility === 'friends');
	const call = await signIn(index);
	const friendId = simulatedSteamId(index, 'friend');

	const hidden = await call(`/api/steam/library?steamId=${friendId}`);
	expect(hidden).toMatchObject({ isPrivate: true, games: [] });

	const read = await call('/api/steam/access', {
		sessionKey: webToken(simulatedSteamId(index, 'main'))
	});
	expect(read.friendLibraries).toEqual([expect.objectContaining({ steamId: friendId })]);
	expect(names(read.friendLibraries[0].games)).toEqual(['Deep Rock Galactic', 'Portal 2']);
});

it('a simulated family reaches the app with the owner of each copy', async () => {
	const index = SCENARIOS.findIndex((scenario) => scenario.family?.includes('second'));
	const call = await signIn(index);

	const { family } = await call('/api/steam/family');
	const deepRock = family.apps.find((app: { appId: number }) => app.appId === 548430);
	expect(deepRock.ownerSteamIds).toEqual([simulatedSteamId(index, 'second')]);
	expect(names(family.games)).toEqual(['Deep Rock Galactic']);
});

it('finds the free games in a list of Steam apps, for a signed-in or connected player only', async () => {
	const call = await signIn(0);
	const freeGames = () => call('/api/steam/free-games', { appIds: [620, 548430, 570] });

	// The first read looks the games up on Steam; the second finds them in the catalog.
	expect(names((await freeGames()).games)).toEqual(['Dota 2']);
	expect(names((await freeGames()).games)).toEqual(['Dota 2']);

	const guest = await api.request('http://localhost:5173/api/steam/free-games', {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ appIds: [570] })
	});
	expect(guest.status).toBe(401);
});

it('simulated Steam serves public wishlists for the wishlist scenario and hides friends-only wishlists from the server key', async () => {
	const wishIndex = SCENARIOS.length - 1;
	const callWish = await signIn(wishIndex);
	const mainId = simulatedSteamId(wishIndex, 'main');
	const friendId = simulatedSteamId(wishIndex, 'friend');

	const res = await callWish('/api/steam/wishlists', { steamIds: [mainId, friendId] });
	expect(names(res.games)).toEqual(['Dota 2', 'Stardew Valley', 'Valheim']);
	expect(res.wishlists[mainId].map((item: { appId: number }) => item.appId)).toEqual([413150, 570]);
	expect(res.wishlists[friendId].map((item: { appId: number }) => item.appId)).toEqual([
		413150, 892970
	]);

	const friendsOnlyIndex = SCENARIOS.findIndex(
		(scenario) => scenario.friend.visibility === 'friends'
	);
	const hiddenRes = await deps.fetch(
		`https://api.steampowered.com/IWishlistService/GetWishlist/v1/?key=simulated&steamid=${simulatedSteamId(friendsOnlyIndex, 'friend')}`
	);
	expect(await hiddenRes.json()).toEqual({ response: {} });
});

it('simulated requests never reach the network', async () => {
	const network = vi.spyOn(globalThis, 'fetch');
	vi.spyOn(console, 'warn').mockImplementation(() => {});
	await expect(deps.fetch('https://example.com/data?key=secret')).rejects.toThrow(
		/^No simulated answer for https:\/\/example\.com\/data$/
	);
	expect(network).not.toHaveBeenCalled();
	vi.restoreAllMocks();
});

it('keeps what a Steam family lent apart from the games of a public library', async () => {
	const index = SCENARIOS.findIndex((scenario) => scenario.friend.borrowed);
	const call = await signIn(index);

	const library = await call(`/api/steam/library?steamId=${simulatedSteamId(index, 'friend')}`);
	expect(names(library.games)).toEqual(['Portal 2']);
	expect(names(library.borrowed)).toEqual(['Deep Rock Galactic']);
});
