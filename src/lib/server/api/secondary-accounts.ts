import { and, eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import { hashIdFromString } from '$lib/domain/matching';
import type { GameCard } from '$lib/types';
import {
	assertSecondaryAccountAvailable,
	getLinkedAccountId,
	listSecondaryAccounts,
	saveSecondaryAccount,
	type SecondaryAccount
} from '../db/accounts';
import { getEpicOwnedListings, replaceEpicOwnedListings } from '../db/catalog';
import { applyGameVisibility, getGameVisibility } from '../db/game-visibility';
import { secondaryAccounts as secondaryAccountsTable } from '../db/schema';
import { getSecondarySteamGames, saveSecondarySteamGames } from '../db/steam-access';
import { sameFamilyAs } from '../db/steam-family';
import type { ServerDeps } from '../deps';
import { isEpicDlc } from '../providers/epic';
import { syncEpicWithCode } from '../providers/epic-account';
import { fetchSteamOwnedGames, fetchSteamProfiles } from '../providers/steam';
import { readOwnSteamAccount } from '../providers/steam-access';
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
import {
	PASTE_KEY_ERROR,
	READ_FAILURE,
	resolveSession,
	sessionSchema,
	UNCONFIRMED_ERROR
} from './steam-sync';

const SIGN_IN_REQUIRED = 'Sign in to add an additional account.';
const STEAM_CALLBACK_PATH = '/api/secondary-accounts/steam/callback';
const requireSecondUser = requireUser(SIGN_IN_REQUIRED, 'second_sign_in');

const secondSessionSchema = sessionSchema.extend({
	/** The id of the second account being read again: the session must belong to it. */
	accountId: z.string().optional()
});

/** The games saved for a second account; null for a Steam account never read with its session. */
async function withGamesCount(deps: ServerDeps, userId: string, account: SecondaryAccount) {
	const gamesCount =
		account.store === 'epic'
			? (await getEpicOwnedListings(deps, { accountId: account.id })).filter((g) => !isEpicDlc(g))
					.length
			: ((await getSecondarySteamGames(deps, userId, account.accountId))?.games.length ?? null);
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
		const userId = c.get('userId');
		const accounts = await listSecondaryAccounts(deps, userId);
		return c.json({
			accounts: await Promise.all(accounts.map((a) => withGamesCount(deps, userId, a)))
		});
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
		'/steam',
		requireSecondUser,
		READ_FAILURE,
		zodJson(secondSessionSchema, PASTE_KEY_ERROR),
		async (c) => {
			const deps = c.var.deps;
			const userId = c.get('userId');
			const body = c.req.valid('json');
			const known = body.accountId
				? (await listSecondaryAccounts(deps, userId, 'steam')).find((a) => a.id === body.accountId)
				: undefined;
			if (body.accountId && !known) return c.json({ error: 'Not found', code: 'not_found' }, 404);
			const { token, steamId } = resolveSession(body, known?.accountId ?? null);
			await assertSecondaryAccountAvailable(deps, userId, 'steam', steamId);

			const read = await readOwnSteamAccount(deps, token, steamId);
			// GetFriendsList answers only to a valid session of its owner; GetOwnedGames can answer public libraries.
			if (read.friendSteamIds === null) return c.json(UNCONFIRMED_ERROR, 400);

			const [profile] = await fetchSteamProfiles(deps, [steamId]).catch(() => []);
			const { id } = await saveSecondaryAccount(
				deps,
				userId,
				'steam',
				steamId,
				profile?.name ?? null
			);
			await saveSecondarySteamGames(deps, id, read.games);
			return c.json({ id, gamesCount: read.games.length });
		}
	)
	.post('/steam/account', requireSecondUser, zodJson(sessionSchema, PASTE_KEY_ERROR), async (c) => {
		const deps = c.var.deps;
		const { steamId } = resolveSession(c.req.valid('json'), null);
		await assertSecondaryAccountAvailable(deps, c.get('userId'), 'steam', steamId);
		const [profile] = await fetchSteamProfiles(deps, [steamId]).catch(() => []);
		return c.json({
			steamId,
			name: profile?.name ?? steamId,
			avatar: profile?.avatar ?? null
		});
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
				account: await withGamesCount(deps, userId, account),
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
					// A private second account without saved games adds nothing; the friend still counts.
					const live = await fetchSteamOwnedGames(deps, account.accountId).catch(() => null);
					const games =
						live && !live.isPrivate
							? live.games.map((game) => ({ appId: game.appid, name: game.name }))
							: ((await getSecondarySteamGames(deps, targetId, account.accountId))?.games ?? []);
					for (const { appId, name } of games) {
						libraries[inFamily.has(account.accountId) ? 'steamFamily' : 'steam'].push({
							appId,
							name: name ?? `Steam App ${appId}`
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
