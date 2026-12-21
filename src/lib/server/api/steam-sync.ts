import { Hono } from 'hono';
import { z } from 'zod';
import {
	assertExternalAccountAvailable,
	getLinkedAccountId,
	saveExternalAccount
} from '../db/accounts';
import { applyVisibilityBySteamAccount, getSteamAccountVisibility } from '../db/game-visibility';
import { deleteSteamAccess, getSteamAccessSummary, saveSteamAccess } from '../db/steam-access';
import { deleteSteamFamily, getSteamFamily, writeSteamFamily } from '../db/steam-family';
import type { ServerDeps } from '../deps';
import { DomainError } from '../errors';
import { describeSteamFriends, fetchSteamProfiles, forgetSteamFriendIds } from '../providers/steam';
import {
	apiKeyFromPaste,
	fetchSteamFamilyWithToken,
	readFriendLibraries,
	readOwnSteamAccount,
	webTokenClaims,
	webTokenFromPaste,
	type SteamCredential
} from '../providers/steam-access';
import {
	onFailure,
	readSteamProof,
	requireLinkedSteam,
	requireUser,
	zodJson,
	type ApiEnv
} from './shared';
import { steamLibraryCards, withQcoopFriends } from './steam';
import { familyPayload } from './steam-family';

const SIGN_IN_REQUIRED = 'Sign in to give QuickCoop access to your Steam account.';
const requireAccessUser = requireUser(SIGN_IN_REQUIRED, 'access_sign_in');
const requireAccessSteam = requireLinkedSteam(
	SIGN_IN_REQUIRED,
	'access_sign_in',
	'Connect your Steam account first.',
	'access_connect_steam'
);

const sessionSchema = z.object({ sessionKey: z.string().trim().min(20).max(4096) });
const readSchema = z.union([sessionSchema, z.object({ apiKey: z.string().trim().min(1).max(64) })]);

function resolveCredential(
	body: z.infer<typeof readSchema>,
	knownSteamId: string | null
): { credential: SteamCredential; steamId: string } {
	if ('sessionKey' in body) {
		const token = webTokenFromPaste(body.sessionKey);
		const claims = token ? webTokenClaims(token) : null;
		if (!token || !claims) {
			throw new DomainError(
				400,
				'access_invalid_session',
				'That is not the steamLoginSecure value. Copy it again.'
			);
		}
		const tokenSteamId = claims.steamId;
		if (claims.expiresAt !== null && claims.expiresAt <= Date.now()) {
			throw new DomainError(
				400,
				'access_session_expired',
				'That Steam session has expired. Sign in to Steam, copy steamLoginSecure again and retry.'
			);
		}
		if (knownSteamId && tokenSteamId !== knownSteamId) {
			throw new DomainError(
				403,
				'access_other_account',
				'That key is from another Steam account. Use the one you connected to QuickCoop.'
			);
		}
		return { credential: { kind: 'token', token }, steamId: tokenSteamId };
	}
	if (!knownSteamId) {
		throw new DomainError(
			409,
			'access_key_needs_steam',
			'A Web API key does not say which Steam account is yours. Connect Steam first, or use QCoop Connector or your session key.'
		);
	}
	const key = apiKeyFromPaste(body.apiKey);
	if (!key) {
		throw new DomainError(
			400,
			'access_invalid_apikey',
			'That is not a Steam Web API key. Copy it again.'
		);
	}
	return { credential: { kind: 'key', key }, steamId: knownSteamId };
}

async function visibleFriendLibraries(
	deps: ServerDeps,
	credential: SteamCredential,
	friendSteamIds: string[]
): Promise<
	Array<{ steamId: string; games: Array<{ appId: number; name: string; playtimeMinutes: number }> }>
> {
	const read = await readFriendLibraries(deps, credential, friendSteamIds);
	const visible = await applyVisibilityBySteamAccount(
		deps,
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

const READ_FAILURE = onFailure(
	502,
	'access_read_failed',
	'Could not read your Steam account. Try again later.'
);
const PASTE_KEY_ERROR = { error: 'Paste your Steam key to continue.', code: 'access_paste_key' };

export const steamSync = new Hono<ApiEnv>()
	.get('/', requireAccessSteam, async (c) => {
		const [access, [profile]] = await Promise.all([
			getSteamAccessSummary(c.var.deps, c.get('userId')),
			fetchSteamProfiles(c.var.deps, [c.get('steamId')]).catch(() => [])
		]);
		return c.json({
			access,
			profile: profile ? { name: profile.name, avatar: profile.avatar } : null
		});
	})
	.post('/', requireAccessUser, READ_FAILURE, zodJson(readSchema, PASTE_KEY_ERROR), async (c) => {
		const deps = c.var.deps;
		const userId = c.get('userId');
		const linkedSteamId = await getLinkedAccountId(deps, userId, 'steam');
		const { credential, steamId } = resolveCredential(c.req.valid('json'), linkedSteamId);

		const [read, familySync] = await Promise.all([
			readOwnSteamAccount(deps, credential, steamId),
			credential.kind === 'token'
				? fetchSteamFamilyWithToken(deps, credential.token).catch((err: unknown) => {
						if (err instanceof DomainError) throw err;
						return undefined;
					})
				: Promise.resolve(undefined)
		]);
		if (!linkedSteamId) {
			// GetFriendsList answers only to a valid session of its owner; GetOwnedGames can answer public libraries.
			if (read.friendSteamIds === null) {
				return c.json(
					{
						error: 'Steam could not confirm this key is yours. Try again.',
						code: 'access_unconfirmed'
					},
					400
				);
			}
			await saveExternalAccount(deps, userId, 'steam', steamId);
		}
		await saveSteamAccess(
			deps,
			userId,
			steamId,
			read,
			credential.kind === 'token' ? 'session' : 'apiKey'
		);
		forgetSteamFriendIds(deps, steamId);
		const friendLibraries = read.friendSteamIds
			? await visibleFriendLibraries(deps, credential, read.friendSteamIds)
			: null;

		if (familySync) {
			await writeSteamFamily(deps, userId, steamId, { source: 'steam_sync', sync: familySync });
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
			familyRead: (familySync === undefined ? 'unavailable' : familySync ? 'found' : 'none') as
				| 'found'
				| 'none'
				| 'unavailable',
			family: family ? await familyPayload(deps, family, steamId, userId) : null,
			friendLibraries
		});
	})
	.post('/account', requireAccessUser, zodJson(sessionSchema, PASTE_KEY_ERROR), async (c) => {
		const deps = c.var.deps;
		const userId = c.get('userId');
		const { steamId } = resolveCredential(
			c.req.valid('json'),
			await getLinkedAccountId(deps, userId, 'steam')
		);
		await assertExternalAccountAvailable(deps, userId, 'steam', steamId);
		const [profile] = await fetchSteamProfiles(deps, [steamId]).catch(() => []);
		return c.json({
			steamId,
			name: profile?.name ?? steamId,
			avatar: profile?.avatar ?? null
		});
	})
	.post('/browser', READ_FAILURE, zodJson(readSchema, PASTE_KEY_ERROR), async (c) => {
		if (c.get('userId')) {
			return c.json(
				{
					error: 'You are signed in. Give access to Steam from Account.',
					code: 'access_use_account_page'
				},
				409
			);
		}
		const provenSteamId = readSteamProof(c);
		if (!provenSteamId) {
			return c.json(
				{
					error: 'Sign in through Steam again to read your account.',
					code: 'access_sign_in_again'
				},
				401
			);
		}
		const deps = c.var.deps;
		const { credential, steamId } = resolveCredential(c.req.valid('json'), provenSteamId);

		const read = await readOwnSteamAccount(deps, credential, steamId);
		const visibility = await getSteamAccountVisibility(deps, steamId);
		const [games, friends, friendLibraries] = await Promise.all([
			steamLibraryCards(deps, read.games, visibility),
			read.friendSteamIds
				? describeSteamFriends(deps, read.friendSteamIds).then((list) =>
						withQcoopFriends(deps, list)
					)
				: Promise.resolve(null),
			read.friendSteamIds
				? visibleFriendLibraries(deps, credential, read.friendSteamIds)
				: Promise.resolve(null)
		]);
		return c.json({ steamId, games, friends, friendLibraries });
	})
	.delete('/', requireAccessUser, async (c) => {
		const userId = c.get('userId');
		const steamId = await getLinkedAccountId(c.var.deps, userId, 'steam');
		await deleteSteamAccess(c.var.deps, userId);
		if (steamId) forgetSteamFriendIds(c.var.deps, steamId);
		return c.json({ success: true });
	});
