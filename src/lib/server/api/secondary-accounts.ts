import { and, eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { hashIdFromString } from '$lib/domain/matching';
import type { GameCard } from '$lib/types';
import {
	getLinkedAccountId,
	listSecondaryAccounts,
	saveSecondaryAccount,
	type SecondaryAccount
} from '../db/accounts';
import { getEpicOwnedListings, replaceEpicOwnedListings } from '../db/catalog';
import { applyGameVisibility, getGameVisibility } from '../db/game-visibility';
import { secondaryAccounts as secondaryAccountsTable } from '../db/schema';
import { sameFamilyAs } from '../db/steam-family';
import type { ServerDeps } from '../deps';
import { isEpicDlc } from '../providers/epic';
import { syncEpicWithCode } from '../providers/epic-account';
import { fetchSteamOwnedGames, fetchSteamProfiles } from '../providers/steam';
import {
	epicCodeSchema,
	mountSteamPopupRoutes,
	onFailure,
	requireUser,
	respondEpicLibrary,
	zodJson,
	type ApiEnv
} from './shared';
import { areQcoopFriends } from './steam-access';

const SIGN_IN_REQUIRED = 'Sign in to add an additional account.';
const STEAM_CALLBACK_PATH = '/api/secondary-accounts/steam/callback';
const requireSecondUser = requireUser(SIGN_IN_REQUIRED, 'second_sign_in');

async function withGamesCount(deps: ServerDeps, account: SecondaryAccount) {
	const gamesCount =
		account.store === 'epic'
			? (await getEpicOwnedListings(deps, { accountId: account.id })).filter((g) => !isEpicDlc(g))
					.length
			: null;
	return { ...account, gamesCount };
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
		return c.json({ accounts: await Promise.all(accounts.map((a) => withGamesCount(deps, a))) });
	})
	.delete('/:id', requireSecondUser, async (c) => {
		const deps = c.var.deps;
		await deps.ready();
		const removed = await deps.db
			.delete(secondaryAccountsTable)
			.where(
				and(
					eq(secondaryAccountsTable.id, c.req.param('id')),
					eq(secondaryAccountsTable.userId, c.get('userId'))
				)
			)
			.returning({ id: secondaryAccountsTable.id });
		return removed.length > 0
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
			let account!: SecondaryAccount;

			const result = await syncEpicWithCode(deps, c.req.valid('json').authorizationCode, {
				// Check before saving any game, so a refused account leaves nothing behind.
				beforePersist: async (identity) => {
					account = await saveSecondaryAccount(
						deps,
						userId,
						'epic',
						identity.accountId,
						identity.displayName
					);
				}
			});
			await replaceEpicOwnedListings(deps, { accountId: account.id }, result.listingIds, {
				preserveExistingOnTruncated: result.truncated
			});

			return c.json({
				account: await withGamesCount(deps, account),
				gamesCount: result.gamesCount
			});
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

			const storeGameIds = (await getEpicOwnedListings(deps, { accountId: account.id })).map(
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
			return c.json({
				steam: [] as LibraryEntry[],
				steamFamily: [] as LibraryEntry[],
				epic: [] as LibraryEntry[]
			});
		if (targetId !== userId && !(await areQcoopFriends(deps, userId, targetId))) {
			return c.json({ error: 'Forbidden', code: 'forbidden' }, 403);
		}

		const steamIds = accounts.filter((a) => a.store === 'steam').map((a) => a.accountId);
		const mainSteamId =
			steamIds.length > 0 ? await getLinkedAccountId(deps, targetId, 'steam') : null;
		const inFamily = mainSteamId
			? await sameFamilyAs(deps, mainSteamId, steamIds)
			: new Set<string>();
		const libraries: Record<'steam' | 'steamFamily' | 'epic', LibraryEntry[]> = {
			steam: [],
			steamFamily: [],
			epic: []
		};
		await Promise.all(
			accounts.map(async (account) => {
				if (account.store === 'steam') {
					// A second account that turned private adds nothing; the friend still counts.
					const owned = await fetchSteamOwnedGames(deps, account.accountId).catch(() => null);
					for (const game of owned?.games ?? []) {
						libraries[inFamily.has(account.accountId) ? 'steamFamily' : 'steam'].push({
							appId: game.appid,
							name: game.name ?? `Steam App ${game.appid}`
						});
					}
					return;
				}
				for (const row of await getEpicOwnedListings(deps, { accountId: account.id })) {
					if (isEpicDlc(row)) continue;
					libraries.epic.push({ appId: hashIdFromString(row.storeGameId), name: row.title });
				}
			})
		);
		const visibility = await getGameVisibility(deps, targetId);
		const [steam, steamFamily, epic] = await Promise.all([
			applyGameVisibility(deps, visibility, libraries.steam),
			applyGameVisibility(deps, visibility, libraries.steamFamily),
			applyGameVisibility(deps, visibility, libraries.epic)
		]);
		return c.json({ steam, steamFamily, epic });
	});
