import { Hono, type Context } from 'hono';
import { getCookie } from 'hono/cookie';
import { z } from 'zod';
import { getLinkedAccountId } from '../db/external-accounts';
import {
	applyVisibilityByAccount,
	getGameVisibility,
	ownerOfStoreAccount
} from '../db/game-visibility';
import { deleteSteamAccess, getSteamAccessSummary, saveSteamAccess } from '../db/steam-access';
import { deleteSteamFamily, getSteamFamily, saveSyncedSteamFamily } from '../db/steam-family';
import { describeSteamFriends, fetchSteamProfiles, forgetSteamFriendIds } from '../providers/steam';
import { steamLibraryCards, upsertSteamExternalAccount, withQcoopFriends } from './steam';
import {
	SteamTokenError,
	apiKeyFromPaste,
	readFriendLibraries,
	readOwnSteamAccount,
	steamIdFromWebToken,
	webTokenFromPaste,
	type SteamCredential
} from '../providers/steam-access';
import { fetchSteamFamilyWithToken } from '../providers/steam-family';
import { STEAM_PROOF_COOKIE, verifySteamProof, type ApiEnv } from './shared';
import { familyPayload } from './steam-family';

export const steamSync = new Hono<ApiEnv>();

const SIGN_IN_REQUIRED = 'Sign in to give QuickCoop access to your Steam account.';
const STEAM_REQUIRED = 'Connect your Steam account first.';
const KEY_NEEDS_STEAM =
	'A Web API key does not say which Steam account is yours. Connect Steam first, or use QCoop Connector or your session key.';
const OTHER_ACCOUNT =
	'That key is from another Steam account. Use the one you connected to QuickCoop.';
const STEAM_SIGN_IN_AGAIN = 'Sign in through Steam again to read your account.';
const SIGNED_IN = 'You are signed in. Give access to Steam from Account.';

async function requireSteamUser(
	c: Context<ApiEnv>
): Promise<{ userId: string; steamId: string } | Response> {
	const userId = c.get('userId');
	if (!userId) return c.json({ error: SIGN_IN_REQUIRED, code: 'access_sign_in' }, 401);
	const steamId = await getLinkedAccountId(c.var.deps, userId, 'steam');
	if (!steamId) return c.json({ error: STEAM_REQUIRED, code: 'access_connect_steam' }, 409);
	return { userId, steamId };
}

steamSync.get('/', async (c) => {
	const caller = await requireSteamUser(c);
	if (caller instanceof Response) return caller;
	const [access, [profile]] = await Promise.all([
		getSteamAccessSummary(c.var.deps, caller.userId),
		fetchSteamProfiles(c.var.deps, [caller.steamId]).catch(() => [])
	]);
	return c.json({
		access,
		profile: profile ? { name: profile.name, avatar: profile.avatar } : null
	});
});

const readSchema = z.union([
	z.object({ sessionKey: z.string().trim().min(20).max(4096) }),
	z.object({ apiKey: z.string().trim().min(1).max(64) })
]);

/**
 * The credential in the request body and the Steam account it reads. A session key names its own
 * account, which must be `knownSteamId` when there is one; a Web API key reads `knownSteamId`.
 */
async function credentialFromBody(
	c: Context<ApiEnv>,
	knownSteamId: string | null
): Promise<{ credential: SteamCredential; steamId: string } | Response> {
	const parsed = readSchema.safeParse(await c.req.json().catch(() => null));
	if (!parsed.success)
		return c.json({ error: 'Paste your Steam key to continue.', code: 'access_paste_key' }, 400);
	if ('sessionKey' in parsed.data) {
		const token = webTokenFromPaste(parsed.data.sessionKey);
		const tokenSteamId = token ? steamIdFromWebToken(token) : null;
		if (!token || !tokenSteamId) {
			return c.json(
				{
					error: 'That is not the steamLoginSecure value. Copy it again.',
					code: 'access_invalid_session'
				},
				400
			);
		}
		if (knownSteamId && tokenSteamId !== knownSteamId) {
			return c.json({ error: OTHER_ACCOUNT, code: 'access_other_account' }, 403);
		}
		return { credential: { kind: 'token', token }, steamId: tokenSteamId };
	}
	if (!knownSteamId) return c.json({ error: KEY_NEEDS_STEAM, code: 'access_key_needs_steam' }, 409);
	const key = apiKeyFromPaste(parsed.data.apiKey);
	if (!key)
		return c.json(
			{ error: 'That is not a Steam Web API key. Copy it again.', code: 'access_invalid_apikey' },
			400
		);
	return { credential: { kind: 'key', key }, steamId: knownSteamId };
}

/**
 * Reads the caller's own games and friend list with access they paste: the value of their
 * `steamLoginSecure` cookie, or a Steam Web API key of theirs. A session key also reads their
 * Steam family, and links its Steam account when the caller has none linked. The credential is
 * used for these requests only.
 */
steamSync.post('/', async (c) => {
	const deps = c.var.deps;
	const userId = c.get('userId');
	if (!userId) return c.json({ error: SIGN_IN_REQUIRED, code: 'access_sign_in' }, 401);
	const linkedSteamId = await getLinkedAccountId(deps, userId, 'steam');
	const pasted = await credentialFromBody(c, linkedSteamId);
	if (pasted instanceof Response) return pasted;
	const { credential, steamId } = pasted;

	try {
		const [read, familySync] = await Promise.all([
			readOwnSteamAccount(deps, credential, steamId),
			credential.kind === 'token'
				? fetchSteamFamilyWithToken(deps, credential.token).catch((err: unknown) => {
						if (err instanceof SteamTokenError) throw err;
						return undefined;
					})
				: Promise.resolve(undefined)
		]);
		if (!linkedSteamId) {
			// GetFriendsList answers only to a valid session of its owner, so its answer proves
			// the key belongs to that account; GetOwnedGames may answer a public library anyway.
			if (read.friendSteamIds === null) {
				return c.json(
					{
						error: 'Steam could not confirm this key is yours. Try again.',
						code: 'access_unconfirmed'
					},
					400
				);
			}
			const linked = await upsertSteamExternalAccount(deps, userId, steamId);
			if (!linked.ok) {
				return c.json({ error: linked.error, code: linked.code, params: linked.params }, 409);
			}
		}
		await saveSteamAccess(deps, userId, steamId, read);
		forgetSteamFriendIds(deps, steamId);
		const friendLibraries = read.friendSteamIds
			? await visibleFriendLibraries(c, credential, read.friendSteamIds)
			: null;

		if (familySync) {
			await saveSyncedSteamFamily(deps, userId, steamId, familySync);
		} else if (familySync === null) {
			// Steam says the caller left their family; a family set up by hand stays.
			const current = await getSteamFamily(deps, userId);
			if (current?.source === 'steam_sync') await deleteSteamFamily(deps, userId);
		}
		const family = await getSteamFamily(deps, userId);

		return c.json({
			steamId,
			linked: !linkedSteamId,
			access: await getSteamAccessSummary(deps, userId),
			familyRead: familySync === undefined ? 'unavailable' : familySync ? 'found' : 'none',
			family: family ? await familyPayload(deps, family, steamId, userId) : null,
			friendLibraries
		});
	} catch (err) {
		if (err instanceof SteamTokenError) {
			return c.json({ error: err.message, code: err.code }, 400);
		}
		// Messages from the Steam readers never contain the credential.
		console.error('[api/steam/access] failed:', err instanceof Error ? err.message : 'unknown');
		return c.json(
			{
				error: 'Could not read your Steam account. Try again later.',
				code: 'access_read_failed'
			},
			502
		);
	}
});

/**
 * Reads the caller's own games and friends with access they paste, for a player without a
 * QuickCoop account: the browser keeps the answer. The account read is the one the caller signed
 * in to through Steam. Nothing is saved and the credential is used for these requests only.
 */
steamSync.post('/browser', async (c) => {
	const deps = c.var.deps;
	if (c.get('userId')) return c.json({ error: SIGNED_IN, code: 'access_use_account_page' }, 409);
	const provenSteamId = verifySteamProof(getCookie(c, STEAM_PROOF_COOKIE));
	if (!provenSteamId) {
		return c.json({ error: STEAM_SIGN_IN_AGAIN, code: 'access_sign_in_again' }, 401);
	}
	const pasted = await credentialFromBody(c, provenSteamId);
	if (pasted instanceof Response) return pasted;
	const { credential, steamId } = pasted;

	try {
		const read = await readOwnSteamAccount(deps, credential, steamId);
		const visibility = await ownerOfStoreAccount(deps, 'steam', steamId).then((owner) =>
			getGameVisibility(deps, owner)
		);
		const [games, friends, friendLibraries] = await Promise.all([
			steamLibraryCards(
				deps,
				read.games.map((g) => ({
					appid: g.appId,
					name: g.name ?? undefined,
					playtime_forever: g.playtimeMinutes
				})),
				visibility
			),
			read.friendSteamIds
				? describeSteamFriends(deps, read.friendSteamIds).then((list) =>
						withQcoopFriends(deps, list)
					)
				: Promise.resolve(null),
			read.friendSteamIds
				? visibleFriendLibraries(c, credential, read.friendSteamIds)
				: Promise.resolve(null)
		]);
		return c.json({ steamId, games, friends, friendLibraries });
	} catch (err) {
		if (err instanceof SteamTokenError) {
			return c.json({ error: err.message, code: err.code }, 400);
		}
		// Messages from the Steam readers never contain the credential.
		console.error(
			'[api/steam/access/browser] failed:',
			err instanceof Error ? err.message : 'unknown'
		);
		return c.json(
			{
				error: 'Could not read your Steam account. Try again later.',
				code: 'access_read_failed'
			},
			502
		);
	}
});

/**
 * The friends' games read with the caller's access, each without what its owner hid or, unless
 * they show them, games with sexual content. The server does not keep them.
 */
async function visibleFriendLibraries(
	c: Context<ApiEnv>,
	credential: SteamCredential,
	friendSteamIds: string[]
): Promise<
	Array<{ steamId: string; games: Array<{ appId: number; name: string; playtimeMinutes: number }> }>
> {
	const deps = c.var.deps;
	const read = await readFriendLibraries(deps, credential, friendSteamIds);
	const visible = await applyVisibilityByAccount(
		deps,
		'steam',
		new Map(
			read.map((friend) => [
				friend.steamId,
				friend.games.map((game) => ({ ...game, name: game.name ?? '' }))
			])
		)
	);
	return [...visible]
		.filter(([, games]) => games.length > 0)
		.map(([steamId, games]) => ({ steamId, games }));
}

steamSync.delete('/', async (c) => {
	const userId = c.get('userId');
	if (!userId) return c.json({ error: SIGN_IN_REQUIRED, code: 'access_sign_in' }, 401);
	const steamId = await getLinkedAccountId(c.var.deps, userId, 'steam');
	await deleteSteamAccess(c.var.deps, userId);
	if (steamId) forgetSteamFriendIds(c.var.deps, steamId);
	return c.json({ success: true });
});
