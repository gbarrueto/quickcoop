import { Hono } from 'hono';
import { hashIdFromString } from '$lib/domain/matching';
import type { GameCard } from '$lib/types';
import { getCachedListings } from '../db/catalog';
import { applyGameVisibility, getGameVisibility } from '../db/game-visibility';
import {
	deleteSecondaryAccount,
	getSecondaryAccountGames,
	listSecondaryAccounts,
	replaceSecondaryAccountGames,
	saveSecondaryAccount,
	type SecondaryAccount
} from '../db/secondary-accounts';
import type { ServerDeps } from '../deps';
import { isEpicDlc, persistEpicBasicListings } from '../providers/epic';
import { fetchEpicCatalogBulkForSync, fetchEpicLibraryRecords } from '../providers/epic-account';
import { fetchSteamOwnedGames, fetchSteamProfiles } from '../providers/steam';
import {
	epicCodeSchema,
	mountSteamPopupRoutes,
	onFailure,
	readEpicWithCode,
	requireUser,
	respondEpicLibrary,
	zodJson,
	type ApiEnv
} from './shared';
import { areQcoopFriends } from './steam-access';

const SIGN_IN_REQUIRED = 'Sign in to add an additional account.';
const STEAM_CALLBACK_PATH = '/api/secondary-accounts/steam/callback';
const requireSecondUser = requireUser(SIGN_IN_REQUIRED, 'second_sign_in');

type PublicSecondaryAccount = Omit<SecondaryAccount, 'provider'> & {
	store: SecondaryAccount['provider'];
	gamesCount: number | null;
};

async function toPublic(
	deps: ServerDeps,
	account: SecondaryAccount
): Promise<PublicSecondaryAccount> {
	const { provider, ...rest } = account;
	const gamesCount =
		provider === 'epic'
			? (await getSecondaryAccountGames(deps, account.id)).filter((g) => !isEpicDlc(g)).length
			: null;
	return { ...rest, store: provider, gamesCount };
}

type LibraryEntry = Pick<GameCard, 'appId' | 'name'>;

export const secondaryAccounts = mountSteamPopupRoutes(new Hono<ApiEnv>(), {
	prefix: '/steam',
	callbackPath: STEAM_CALLBACK_PATH,
	errorType: 'steam-second-error',
	unconfirmed: {
		error: 'Steam could not confirm the sign-in.',
		code: 'second_steam_unconfirmed'
	},
	fallback: {
		error: 'Could not add the Steam account.',
		code: 'second_steam_add_failed'
	},
	precheck: (c, reply) =>
		c.get('userId')
			? null
			: reply({ type: 'steam-second-error', error: SIGN_IN_REQUIRED, code: 'second_sign_in' }),
	onVerified: async (c, steamId, reply) => {
		const [profile] = await fetchSteamProfiles(c.var.deps, [steamId]);
		const account = await saveSecondaryAccount(
			c.var.deps,
			c.get('userId')!,
			'steam',
			steamId,
			profile?.name ?? null
		);
		return reply({ type: 'steam-second-success', accountId: account.accountId });
	}
})
	.get('/', requireSecondUser, async (c) => {
		const deps = c.var.deps;
		const accounts = await listSecondaryAccounts(deps, c.get('userId'));
		return c.json({ accounts: await Promise.all(accounts.map((a) => toPublic(deps, a))) });
	})
	.delete('/:id', requireSecondUser, async (c) => {
		const removed = await deleteSecondaryAccount(c.var.deps, c.get('userId'), c.req.param('id'));
		return removed
			? c.json({ removed: true })
			: c.json({ error: 'Not found', code: 'not_found' }, 404);
	})
	.post(
		'/epic',
		requireSecondUser,
		onFailure(500, 'second_epic_add_failed', 'Could not add the Epic Games account.'),
		zodJson(epicCodeSchema, {
			error: 'Missing or invalid authorizationCode',
			code: 'epic_code_invalid'
		}),
		async (c) => {
			const deps = c.var.deps;
			const userId = c.get('userId');

			const { tokens, result } = await readEpicWithCode(
				deps,
				c.req.valid('json').authorizationCode,
				async (tok) => {
					const library = await fetchEpicLibraryRecords(deps, tok.access_token);
					const bulk = await fetchEpicCatalogBulkForSync(deps, tok.access_token, library.records);
					return { library, bulk };
				}
			);

			// Check before saving any game, so a refused account leaves nothing behind.
			const account = await saveSecondaryAccount(
				deps,
				userId,
				'epic',
				tokens.account_id,
				tokens.displayName ?? null
			);
			const { listingIds, gamesCount } = await persistEpicBasicListings(
				deps,
				result.library.records,
				result.bulk
			);
			// A cut-short read keeps what the account had, rather than dropping games Epic didn't list.
			const previous = result.library.truncated
				? (await getSecondaryAccountGames(deps, account.id)).map((g) => g.storeGameId)
				: [];
			const kept =
				previous.length > 0
					? [...(await getCachedListings(deps, 'epic', previous)).values()].map((l) => l.listingId)
					: [];
			await replaceSecondaryAccountGames(deps, account.id, [...kept, ...listingIds]);

			return c.json({ account: await toPublic(deps, account), gamesCount });
		}
	)
	.get(
		'/:id/library',
		requireSecondUser,
		onFailure(502, 'epic_library_failed', 'Failed to load the Epic library'),
		async (c) => {
			const deps = c.var.deps;
			const userId = c.get('userId');
			const account = (await listSecondaryAccounts(deps, userId, 'epic')).find(
				(a) => a.id === c.req.param('id')
			);
			if (!account) return c.json({ error: 'Not found', code: 'not_found' }, 404);

			const storeGameIds = (await getSecondaryAccountGames(deps, account.id)).map(
				(g) => g.storeGameId
			);
			return respondEpicLibrary(c, {
				deps,
				storeGameIds,
				ownerUserId: userId,
				errorMessage: 'Failed to load the Epic library',
				wrap: (games) => ({ games })
			});
		}
	)
	.get('/of/:userId', requireSecondUser, async (c) => {
		const deps = c.var.deps;
		const userId = c.get('userId');
		const targetId = c.req.param('userId');

		const accounts = await listSecondaryAccounts(deps, targetId);
		if (accounts.length === 0)
			return c.json({ steam: [] as LibraryEntry[], epic: [] as LibraryEntry[] });
		if (targetId !== userId && !(await areQcoopFriends(deps, userId, targetId))) {
			return c.json({ error: 'Forbidden', code: 'forbidden' }, 403);
		}

		const libraries: Record<'steam' | 'epic', LibraryEntry[]> = { steam: [], epic: [] };
		await Promise.all(
			accounts.map(async (account) => {
				if (account.provider === 'steam') {
					// A second account that turned private adds nothing; the friend still counts.
					const owned = await fetchSteamOwnedGames(deps, account.accountId).catch(() => null);
					for (const game of owned?.games ?? []) {
						libraries.steam.push({
							appId: game.appid,
							name: game.name ?? `Steam App ${game.appid}`
						});
					}
					return;
				}
				for (const row of await getSecondaryAccountGames(deps, account.id)) {
					if (isEpicDlc(row)) continue;
					libraries.epic.push({ appId: hashIdFromString(row.storeGameId), name: row.title });
				}
			})
		);
		const visibility = await getGameVisibility(deps, targetId);
		const [steam, epic] = await Promise.all([
			applyGameVisibility(deps, visibility, libraries.steam),
			applyGameVisibility(deps, visibility, libraries.epic)
		]);
		return c.json({ steam, epic });
	});
