import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { getLinkedAccountId } from '../db/external-accounts';
import { applyVisibilityByAccount } from '../db/game-visibility';
import { deleteSteamAccess, getSteamAccessSummary, saveSteamAccess } from '../db/steam-access';
import { deleteSteamFamily, getSteamFamily, saveSyncedSteamFamily } from '../db/steam-family';
import { fetchSteamProfiles, forgetSteamFriendIds } from '../providers/steam';
import { upsertSteamExternalAccount } from './steam';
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
import type { ApiEnv } from './shared';
import { familyPayload } from './steam-family';

export const steamSync = new Hono<ApiEnv>();

const SIGN_IN_REQUIRED = 'Sign in to give QuickCoop access to your Steam account.';
const STEAM_REQUIRED = 'Connect your Steam account first.';
const KEY_NEEDS_STEAM =
	'A Web API key does not say which Steam account is yours. Connect Steam first, or use QCoop Connector or your session key.';
const OTHER_ACCOUNT = 'That key is from another Steam account. Use the one linked to QuickCoop.';

async function requireSteamUser(
	c: Context<ApiEnv>
): Promise<{ userId: string; steamId: string } | Response> {
	const userId = c.get('userId');
	if (!userId) return c.json({ error: SIGN_IN_REQUIRED }, 401);
	const steamId = await getLinkedAccountId(c.var.deps, userId, 'steam');
	if (!steamId) return c.json({ error: STEAM_REQUIRED }, 409);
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
 * Reads the caller's own games and friend list with access they paste: the value of their
 * `steamLoginSecure` cookie, or a Steam Web API key of theirs. A session key also reads their
 * Steam family, and links its Steam account when the caller has none linked. The credential is
 * used for these requests only.
 */
steamSync.post('/', async (c) => {
	const deps = c.var.deps;
	const userId = c.get('userId');
	if (!userId) return c.json({ error: SIGN_IN_REQUIRED }, 401);
	const linkedSteamId = await getLinkedAccountId(deps, userId, 'steam');
	const parsed = readSchema.safeParse(await c.req.json().catch(() => null));
	if (!parsed.success) return c.json({ error: 'Paste your Steam key to continue.' }, 400);

	let credential: SteamCredential;
	let steamId: string;
	if ('sessionKey' in parsed.data) {
		const token = webTokenFromPaste(parsed.data.sessionKey);
		const tokenSteamId = token ? steamIdFromWebToken(token) : null;
		if (!token || !tokenSteamId) {
			return c.json({ error: 'That is not the steamLoginSecure value. Copy it again.' }, 400);
		}
		if (linkedSteamId && tokenSteamId !== linkedSteamId) {
			return c.json({ error: OTHER_ACCOUNT }, 403);
		}
		credential = { kind: 'token', token };
		steamId = tokenSteamId;
	} else {
		if (!linkedSteamId) return c.json({ error: KEY_NEEDS_STEAM }, 409);
		const key = apiKeyFromPaste(parsed.data.apiKey);
		if (!key) return c.json({ error: 'That is not a Steam Web API key. Copy it again.' }, 400);
		credential = { kind: 'key', key };
		steamId = linkedSteamId;
	}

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
				return c.json({ error: 'Steam could not confirm this key is yours. Try again.' }, 400);
			}
			const linked = await upsertSteamExternalAccount(deps, userId, steamId);
			if (!linked.ok) return c.json({ error: linked.error }, 409);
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
		if (err instanceof SteamTokenError) return c.json({ error: err.message }, 400);
		// Messages from the Steam readers never contain the credential.
		console.error('[api/steam/access] failed:', err instanceof Error ? err.message : 'unknown');
		return c.json({ error: 'Could not read your Steam account. Try again later.' }, 502);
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
	if (!userId) return c.json({ error: SIGN_IN_REQUIRED }, 401);
	const steamId = await getLinkedAccountId(c.var.deps, userId, 'steam');
	await deleteSteamAccess(c.var.deps, userId);
	if (steamId) forgetSteamFriendIds(c.var.deps, steamId);
	return c.json({ success: true });
});
