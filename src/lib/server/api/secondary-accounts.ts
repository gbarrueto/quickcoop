import { Hono } from 'hono';
import { z } from 'zod';
import type { GameCard } from '$lib/types';
import { hashIdFromString } from '$lib/domain/matching';
import type { ServerDeps } from '../deps';
import { getCachedListings } from '../db/catalog';
import { getEpicAccountSnapshot } from '../db/epic-accounts';
import { getLinkedAccountId } from '../db/external-accounts';
import {
	SecondaryAccountError,
	deleteSecondaryAccount,
	getSecondaryAccountGames,
	listSecondaryAccounts,
	replaceSecondaryAccountGames,
	saveSecondaryAccount,
	type SecondaryAccount
} from '../db/secondary-accounts';
import {
	countPendingEpicPublicEnrichment,
	isEpicDlc,
	loadEpicGamesFromSnapshot,
	persistEpicBasicListings
} from '../providers/epic';
import { fetchEpicCatalogBulkForSync, fetchEpicLibraryRecords } from '../providers/epic-account';
import {
	EpicAuthCodeError,
	exchangeEpicAuthCode,
	revokeEpicAccessToken
} from '../providers/epic-auth';
import {
	buildSteamOpenIdUrl,
	fetchSteamFriends,
	fetchSteamOwnedGames,
	fetchSteamProfiles,
	verifySteamOpenIdCallback
} from '../providers/steam';
import {
	getPublicOrigin,
	ndjsonLibraryStream,
	popupCallbackHtml,
	stripRequirementsRawText,
	type ApiEnv
} from './shared';

/**
 * Second accounts: extra Steam and Epic accounts of a signed-in user that only add games to their
 * library. The main account per store keeps the friends and the sign-in; a second account is
 * proven by signing in with it once, and nothing else of it is read.
 */
export const secondaryAccounts = new Hono<ApiEnv>();

const SIGN_IN_REQUIRED = 'Sign in to add a second account.';
const STEAM_CALLBACK_PATH = '/api/secondary-accounts/steam/callback';
const EPIC_LIBRARY_MAX_NEW = 35;

type PublicSecondaryAccount = Omit<SecondaryAccount, 'provider'> & {
	store: SecondaryAccount['provider'];
	gamesCount: number | null;
};

async function toPublic(
	deps: ServerDeps,
	account: SecondaryAccount
): Promise<PublicSecondaryAccount> {
	const { provider, ...rest } = account;
	// Epic keeps the games it read; Steam's are read on every load and counted in the browser.
	const gamesCount =
		provider === 'epic'
			? (await getSecondaryAccountGames(deps, account.id)).filter((g) => !isEpicDlc(g)).length
			: null;
	return { ...rest, store: provider, gamesCount };
}

function problemStatus(err: SecondaryAccountError): 403 | 409 {
	return err.problem === 'limit' ? 403 : 409;
}

secondaryAccounts.get('/', async (c) => {
	const deps = c.var.deps;
	const userId = c.get('userId');
	if (!userId) return c.json({ error: SIGN_IN_REQUIRED }, 401);
	const accounts = await listSecondaryAccounts(deps, userId);
	return c.json({ accounts: await Promise.all(accounts.map((a) => toPublic(deps, a))) });
});

secondaryAccounts.delete('/:id', async (c) => {
	const userId = c.get('userId');
	if (!userId) return c.json({ error: SIGN_IN_REQUIRED }, 401);
	const removed = await deleteSecondaryAccount(c.var.deps, userId, c.req.param('id'));
	return removed ? c.json({ removed: true }) : c.json({ error: 'Not found' }, 404);
});

// ---------------------------------------------------------------------------
// Steam: the player signs in to Steam with the other account in a popup.
// ---------------------------------------------------------------------------

secondaryAccounts.get('/steam/login', (c) =>
	c.redirect(buildSteamOpenIdUrl(getPublicOrigin(c), STEAM_CALLBACK_PATH))
);

secondaryAccounts.get('/steam/callback', async (c) => {
	const deps = c.var.deps;
	const origin = getPublicOrigin(c);
	const reply = (payload: Record<string, unknown>) => c.html(popupCallbackHtml(origin, payload));
	const userId = c.get('userId');
	if (!userId) return reply({ type: 'steam-second-error', error: SIGN_IN_REQUIRED });

	try {
		const steamId = await verifySteamOpenIdCallback(
			deps,
			new URL(c.req.url).searchParams,
			`${origin}${STEAM_CALLBACK_PATH}`
		);
		if (!steamId) {
			return reply({ type: 'steam-second-error', error: 'Steam could not confirm the sign-in.' });
		}
		const [profile] = await fetchSteamProfiles(deps, [steamId]);
		const account = await saveSecondaryAccount(
			deps,
			userId,
			'steam',
			steamId,
			profile?.name ?? null
		);
		return reply({ type: 'steam-second-success', accountId: account.accountId });
	} catch (err) {
		if (err instanceof SecondaryAccountError) {
			return reply({ type: 'steam-second-error', error: err.message });
		}
		console.error('[api/secondary-accounts/steam/callback] failed:', err);
		return reply({ type: 'steam-second-error', error: 'Could not add the Steam account.' });
	}
});

// ---------------------------------------------------------------------------
// Epic: the same one-time code as the main account. Only the library is read, and the Epic
// session is revoked before anything is saved.
// ---------------------------------------------------------------------------

const epicCodeSchema = z.object({
	authorizationCode: z
		.string()
		.trim()
		.regex(/^[a-f0-9]{16,64}$/i, 'Invalid Epic authorization code format')
});

secondaryAccounts.post('/epic', async (c) => {
	const deps = c.var.deps;
	const userId = c.get('userId');
	if (!userId) return c.json({ error: SIGN_IN_REQUIRED }, 401);

	const parsed = epicCodeSchema.safeParse(await c.req.json().catch(() => null));
	if (!parsed.success) return c.json({ error: 'Missing or invalid authorizationCode' }, 400);

	try {
		const tokens = await exchangeEpicAuthCode(deps, parsed.data.authorizationCode);
		let library: Awaited<ReturnType<typeof fetchEpicLibraryRecords>>;
		let bulk: Awaited<ReturnType<typeof fetchEpicCatalogBulkForSync>>;
		try {
			library = await fetchEpicLibraryRecords(deps, tokens.access_token);
			bulk = await fetchEpicCatalogBulkForSync(deps, tokens.access_token, library.records);
		} finally {
			await revokeEpicAccessToken(deps, tokens.access_token);
		}

		// Check before saving any game, so a refused account leaves nothing behind.
		const account = await saveSecondaryAccount(
			deps,
			userId,
			'epic',
			tokens.account_id,
			tokens.displayName ?? null
		);
		const { listingIds, gamesCount } = await persistEpicBasicListings(deps, library.records, bulk);
		// A cut-short read keeps what the account had, rather than dropping games Epic didn't list.
		const previous = library.truncated
			? (await getSecondaryAccountGames(deps, account.id)).map((g) => g.storeGameId)
			: [];
		const kept =
			previous.length > 0
				? [...(await getCachedListings(deps, 'epic', previous)).values()].map((l) => l.listingId)
				: [];
		await replaceSecondaryAccountGames(deps, account.id, [...kept, ...listingIds]);

		return c.json({ account: await toPublic(deps, account), gamesCount });
	} catch (err) {
		if (err instanceof SecondaryAccountError) {
			return c.json({ error: err.message }, problemStatus(err));
		}
		if (err instanceof EpicAuthCodeError) return c.json({ error: err.message }, 400);
		console.error(
			'[api/secondary-accounts/epic] failed:',
			err instanceof Error ? `${err.name}: ${err.message}` : 'unknown error'
		);
		return c.json({ error: 'Could not add the Epic Games account.' }, 500);
	}
});

/** The games of one of the caller's second Epic accounts, with store details. */
secondaryAccounts.get('/:id/library', async (c) => {
	const deps = c.var.deps;
	const userId = c.get('userId');
	if (!userId) return c.json({ error: SIGN_IN_REQUIRED }, 401);
	const account = (await listSecondaryAccounts(deps, userId, 'epic')).find(
		(a) => a.id === c.req.param('id')
	);
	if (!account) return c.json({ error: 'Not found' }, 404);

	try {
		const storeGameIds = (await getSecondaryAccountGames(deps, account.id)).map(
			(g) => g.storeGameId
		);
		const cachedMap = await getCachedListings(deps, 'epic', storeGameIds);
		const pendingCount = countPendingEpicPublicEnrichment(storeGameIds, cachedMap);
		const buildPayload = async () => {
			const games = await loadEpicGamesFromSnapshot(deps, storeGameIds, {
				maxEnrich: EPIC_LIBRARY_MAX_NEW,
				cachedMap
			});
			return { games: games.map(stripRequirementsRawText) };
		};
		if (c.req.query('stream') === '1' && pendingCount > 0) {
			return ndjsonLibraryStream(
				{ newGames: pendingCount, batchSize: Math.min(pendingCount, EPIC_LIBRARY_MAX_NEW) },
				buildPayload,
				'Failed to load the Epic library'
			);
		}
		return c.json(await buildPayload());
	} catch (err) {
		console.error('[api/secondary-accounts/library] failed:', err);
		return c.json({ error: 'Failed to load the Epic library' }, 502);
	}
});

// ---------------------------------------------------------------------------
// A friend's second accounts, so their games count when the friend is in the party.
// ---------------------------------------------------------------------------

/** True when the two users are friends on Steam, or friends on Epic both ways. */
async function areFriends(deps: ServerDeps, userId: string, otherId: string): Promise<boolean> {
	const [ownSteam, otherSteam] = await Promise.all([
		getLinkedAccountId(deps, userId, 'steam'),
		getLinkedAccountId(deps, otherId, 'steam')
	]);
	if (ownSteam && otherSteam) {
		const { friends } = await fetchSteamFriends(deps, ownSteam).catch(() => ({ friends: [] }));
		if (friends.some((f) => f.steamId === otherSteam)) return true;
	}
	const [ownEpic, otherEpic] = await Promise.all([
		getEpicAccountSnapshot(deps, userId),
		getEpicAccountSnapshot(deps, otherId)
	]);
	return Boolean(
		ownEpic &&
		otherEpic &&
		(ownEpic.friends ?? []).some((f) => f.accountId === otherEpic.accountId) &&
		(otherEpic.friends ?? []).some((f) => f.accountId === ownEpic.accountId)
	);
}

type LibraryEntry = Pick<GameCard, 'appId' | 'name'>;

secondaryAccounts.get('/of/:userId', async (c) => {
	const deps = c.var.deps;
	const userId = c.get('userId');
	if (!userId) return c.json({ error: SIGN_IN_REQUIRED }, 401);
	const targetId = c.req.param('userId');

	const accounts = await listSecondaryAccounts(deps, targetId);
	if (accounts.length === 0) return c.json({ steam: [], epic: [] });
	if (targetId !== userId && !(await areFriends(deps, userId, targetId))) {
		return c.json({ error: 'Forbidden' }, 403);
	}

	const libraries: Record<'steam' | 'epic', LibraryEntry[]> = { steam: [], epic: [] };
	await Promise.all(
		accounts.map(async (account) => {
			if (account.provider === 'steam') {
				// A second account that turned private adds nothing; the friend still counts.
				const owned = await fetchSteamOwnedGames(deps, account.accountId).catch(() => null);
				for (const game of owned?.games ?? []) {
					libraries.steam.push({ appId: game.appid, name: game.name ?? `Steam App ${game.appid}` });
				}
				return;
			}
			for (const row of await getSecondaryAccountGames(deps, account.id)) {
				if (isEpicDlc(row)) continue;
				libraries.epic.push({ appId: hashIdFromString(row.storeGameId), name: row.title });
			}
		})
	);
	return c.json(libraries);
});
