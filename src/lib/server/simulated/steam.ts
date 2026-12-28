import { webTokenClaims } from '../providers/steam-access';
import type { Scenario, SimulatedAccount, SimulatedGame } from './scenarios';

const ROLES = ['main', 'second', 'friend'] as const;
type Role = (typeof ROLES)[number];

type Account = SimulatedAccount & { friendIds: string[]; familyIds: string[]; familyId: string };

/** The SteamID64 of an account of the scenario at `index`. */
export function simulatedSteamId(index: number, role: Role): string {
	return `7656119999999${String(index).padStart(2, '0')}0${ROLES.indexOf(role)}`;
}

/** A Steam web token for `steamId`, in the format of the `steamLoginSecure` cookie's token. */
export function webToken(steamId: string, exp = 9999999999): string {
	return [
		Buffer.from('{"alg":"EdDSA"}').toString('base64url'),
		Buffer.from(JSON.stringify({ sub: steamId, exp })).toString('base64url'),
		'signature-checked-by-steam'
	].join('.');
}

function buildAccounts(scenarios: Scenario[]): Map<string, Account> {
	const accounts = new Map<string, Account>();
	scenarios.forEach((scenario, index) => {
		for (const role of ROLES) {
			const account = scenario[role];
			if (!account) continue;
			const friendOf: Partial<Record<Role, Role>> = { main: 'friend', friend: 'main' };
			const other = friendOf[role];
			accounts.set(simulatedSteamId(index, role), {
				...account,
				friendIds: other ? [simulatedSteamId(index, other)] : [],
				familyIds: scenario.family?.includes(role)
					? scenario.family.map((member) => simulatedSteamId(index, member))
					: [],
				familyId: String(index + 1)
			});
		}
	});
	return accounts;
}

function unauthorized(): Response {
	return new Response(null, { status: 401 });
}

function simulatedAvatarUrl(steamId: string): string {
	const hue = Number(steamId.slice(-4)) % 360;
	const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="hsl(${hue} 55% 42%)"/></svg>`;
	return `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`;
}

function appDetails(appId: number, game: SimulatedGame, onlyPrice: boolean) {
	const formatted = `$${(game.price / 100).toFixed(2)}`;
	const price =
		game.price > 0
			? {
					price_overview: {
						currency: 'USD',
						initial: game.price,
						final: game.price,
						discount_percent: 0,
						final_formatted: formatted
					}
				}
			: {};
	if (onlyPrice) return price;
	return {
		...price,
		name: game.name,
		type: 'game',
		is_free: game.price === 0,
		short_description: `${game.name} (simulated)`,
		header_image: `https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/${appId}/header.jpg`,
		genres: [{ description: 'Action' }],
		categories: [
			{ id: 38, description: 'Online Co-op' },
			...(game.shareable === false ? [] : [{ id: 62, description: 'Family Sharing' }])
		]
	};
}

/**
 * A `fetch` that answers as Steam would for the accounts in `scenarios`. Every other request
 * fails without reaching the network.
 */
export function createSimulatedSteam(
	scenarios: Scenario[],
	games: Record<number, SimulatedGame>
): typeof fetch {
	const accounts = buildAccounts(scenarios);

	function answer(url: URL): Response | undefined {
		const params = url.searchParams;
		const token = params.get('access_token');
		const viewerId = token ? (webTokenClaims(token)?.steamId ?? null) : null;
		const viewer = viewerId ? accounts.get(viewerId) : undefined;
		if (token && !viewer) return unauthorized();

		const steamId = params.get('steamid') ?? '';
		const account = accounts.get(steamId);
		const canSee =
			account !== undefined &&
			(viewerId === steamId ||
				(account.visibility ?? 'public') === 'public' ||
				(account.visibility === 'friends' &&
					viewerId !== null &&
					account.friendIds.includes(viewerId)));

		const route = `${url.host}${url.pathname.replace(/\/$/, '')}`;
		switch (route) {
			case 'api.steampowered.com/IPlayerService/GetOwnedGames/v1': {
				if (!canSee) return Response.json({ response: {} });
				const lent = params.get('include_family_licenses') === '1' ? (account.borrowed ?? []) : [];
				const listed = [...account.games, ...lent].map((appid) => ({
					appid,
					name: games[appid].name,
					playtime_forever: 60,
					family_shared: lent.includes(appid)
				}));
				return Response.json({ response: { game_count: listed.length, games: listed } });
			}
			case 'api.steampowered.com/IWishlistService/GetWishlist/v1': {
				const items = canSee
					? (account.wishlist ?? []).map((entry, idx) =>
							typeof entry === 'number'
								? { appid: entry, priority: 0, date_added: 1_700_000_000 + idx }
								: {
										appid: entry.appId,
										priority: entry.priority ?? 0,
										date_added: entry.dateAdded ?? 1_700_000_000 + idx
									}
						)
					: [];
				return Response.json({ response: items.length > 0 ? { items } : {} });
			}
			case 'api.steampowered.com/ISteamUser/GetFriendList/v1':
				if (!canSee) return unauthorized();
				return Response.json({
					friendslist: { friends: account.friendIds.map((steamid) => ({ steamid })) }
				});
			case 'api.steampowered.com/IFriendsListService/GetFriendsList/v1':
				if (!viewer) return unauthorized();
				return Response.json({
					response: {
						friendslist: {
							friends: viewer.friendIds.map((ulfriendid) => ({
								ulfriendid,
								efriendrelationship: 3
							}))
						}
					}
				});
			case 'api.steampowered.com/ISteamUser/GetPlayerSummaries/v2':
				return Response.json({
					response: {
						players: (params.get('steamids') ?? '').split(',').flatMap((id) => {
							const player = accounts.get(id);
							if (!player) return [];
							return [
								{
									steamid: id,
									personaname: player.name,
									avatarfull: simulatedAvatarUrl(id),
									communityvisibilitystate: player.visibility === 'private' ? 1 : 3
								}
							];
						})
					}
				});
			case 'api.steampowered.com/IFamilyGroupsService/GetFamilyGroupForUser/v1':
				if (!viewer) return unauthorized();
				return Response.json({
					response:
						viewer.familyIds.length > 0
							? {
									family_groupid: viewer.familyId,
									family_group: {
										name: 'Familia de prueba',
										members: viewer.familyIds.map((steamid) => ({ steamid }))
									}
								}
							: { is_not_member_of_any_group: true }
				});
			case 'api.steampowered.com/IFamilyGroupsService/GetSharedLibraryApps/v1': {
				if (!viewer) return unauthorized();
				const owners = new Map<number, string[]>();
				for (const id of viewer.familyIds) {
					for (const appId of accounts.get(id)?.games ?? []) {
						owners.set(appId, [...(owners.get(appId) ?? []), id]);
					}
				}
				return Response.json({
					response: {
						apps: [...owners].map(([appid, owner_steamids]) => ({
							appid,
							name: games[appid].name,
							owner_steamids,
							exclude_reason: games[appid].shareable === false ? 1 : 0
						}))
					}
				});
			}
			case 'api.steampowered.com/ISteamChartsService/GetMostPlayedGames/v1':
				return Response.json({
					response: { ranks: Object.keys(games).map((id, i) => ({ rank: i + 1, appid: +id })) }
				});
			case 'store.steampowered.com/api/appdetails': {
				const onlyPrice = params.get('filters') === 'price_overview';
				return Response.json(
					Object.fromEntries(
						(params.get('appids') ?? '').split(',').map((id) => {
							const game = games[Number(id)];
							return [
								id,
								game
									? { success: true, data: appDetails(Number(id), game, onlyPrice) }
									: { success: false }
							];
						})
					)
				);
			}
			case 'store.steampowered.com/api/storesearch': {
				const term = (params.get('term') ?? '').toLowerCase();
				return Response.json({
					items: Object.entries(games)
						.filter(([, game]) => game.name.toLowerCase().includes(term))
						.map(([id, game]) => ({ id: Number(id), name: game.name }))
				});
			}
			default:
				return undefined;
		}
	}

	return (async (input) => {
		const url = new URL(input instanceof Request ? input.url : input);
		const response = answer(url);
		if (response) return response;
		// Callers may swallow the error, so it is also logged. The query can hold credentials.
		const message = `No simulated answer for ${url.origin}${url.pathname}`;
		console.warn(`[simulated] ${message}`);
		throw new Error(message);
	}) as typeof fetch;
}
