import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { getLinkedAccountId } from '../db/external-accounts';
import { deleteSteamAccess, getSteamAccessSummary, saveSteamAccess } from '../db/steam-access';
import { deleteSteamFamily, getSteamFamily, saveSyncedSteamFamily } from '../db/steam-family';
import { fetchSteamProfiles, forgetSteamFriendIds } from '../providers/steam';
import {
	SteamTokenError,
	apiKeyFromPaste,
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
 * Steam family. The credential is used for these requests only.
 */
steamSync.post('/', async (c) => {
	const deps = c.var.deps;
	const caller = await requireSteamUser(c);
	if (caller instanceof Response) return caller;
	const parsed = readSchema.safeParse(await c.req.json().catch(() => null));
	if (!parsed.success) return c.json({ error: 'Paste your Steam key to continue.' }, 400);

	let credential: SteamCredential;
	if ('sessionKey' in parsed.data) {
		const token = webTokenFromPaste(parsed.data.sessionKey);
		const tokenSteamId = token ? steamIdFromWebToken(token) : null;
		if (!token || !tokenSteamId) {
			return c.json({ error: 'That is not the steamLoginSecure value. Copy it again.' }, 400);
		}
		if (tokenSteamId !== caller.steamId) return c.json({ error: OTHER_ACCOUNT }, 403);
		credential = { kind: 'token', token };
	} else {
		const key = apiKeyFromPaste(parsed.data.apiKey);
		if (!key) return c.json({ error: 'That is not a Steam Web API key. Copy it again.' }, 400);
		credential = { kind: 'key', key };
	}

	try {
		const [read, familySync] = await Promise.all([
			readOwnSteamAccount(deps, credential, caller.steamId),
			credential.kind === 'token'
				? fetchSteamFamilyWithToken(deps, credential.token).catch((err: unknown) => {
						if (err instanceof SteamTokenError) throw err;
						return undefined;
					})
				: Promise.resolve(undefined)
		]);
		await saveSteamAccess(deps, caller.userId, caller.steamId, read);
		forgetSteamFriendIds(deps, caller.steamId);

		if (familySync) {
			await saveSyncedSteamFamily(deps, caller.userId, caller.steamId, familySync);
		} else if (familySync === null) {
			// Steam says the caller left their family; a family set up by hand stays.
			const current = await getSteamFamily(deps, caller.userId);
			if (current?.source === 'steam_sync') await deleteSteamFamily(deps, caller.userId);
		}
		const family = await getSteamFamily(deps, caller.userId);

		return c.json({
			access: await getSteamAccessSummary(deps, caller.userId),
			familyRead: familySync === undefined ? 'unavailable' : familySync ? 'found' : 'none',
			family: family ? await familyPayload(deps, family, caller.steamId) : null
		});
	} catch (err) {
		if (err instanceof SteamTokenError) return c.json({ error: err.message }, 400);
		// Messages from the Steam readers never contain the credential.
		console.error('[api/steam/access] failed:', err instanceof Error ? err.message : 'unknown');
		return c.json({ error: 'Could not read your Steam account. Try again later.' }, 502);
	}
});

steamSync.delete('/', async (c) => {
	const userId = c.get('userId');
	if (!userId) return c.json({ error: SIGN_IN_REQUIRED }, 401);
	const steamId = await getLinkedAccountId(c.var.deps, userId, 'steam');
	await deleteSteamAccess(c.var.deps, userId);
	if (steamId) forgetSteamFriendIds(c.var.deps, steamId);
	return c.json({ success: true });
});
