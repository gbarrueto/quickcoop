import type { Context } from 'hono';
import { getCookie } from 'hono/cookie';
import type { ServerDeps } from '../deps';
import { getEpicAccountSnapshot } from '../db/epic-accounts';
import { getLinkedAccountId } from '../db/external-accounts';
import { listSecondaryAccounts } from '../db/secondary-accounts';
import { getSteamFamily } from '../db/steam-family';
import { fetchSteamFriendIds } from '../providers/steam';
import {
	STEAM_PROOF_COOKIE,
	findQcoopUsersByAccount,
	verifySteamProof,
	type ApiEnv
} from './shared';

/**
 * Who may see which Steam accounts. QuickCoop reads Steam with one server key, and Steam answers
 * that key with every library its owner could see, "friends only" ones included. So the server,
 * not Steam, decides who gets an account's games: its owner, the owner's Steam friends, and the
 * friends of a QuickCoop user who added it to their account.
 */

/**
 * The Steam accounts the caller has proven are theirs: the one signed in with Steam in this
 * browser and, when signed in to QuickCoop, the linked main account.
 */
export async function viewerSteamIds(c: Context<ApiEnv>): Promise<string[]> {
	const ids = new Set<string>();
	const proven = verifySteamProof(getCookie(c, STEAM_PROOF_COOKIE));
	if (proven) ids.add(proven);
	const userId = c.get('userId');
	if (userId) {
		const linked = await getLinkedAccountId(c.var.deps, userId, 'steam');
		if (linked) ids.add(linked);
	}
	return [...ids];
}

/** True when the two QuickCoop users are friends on Steam, or friends on Epic both ways. */
export async function areQcoopFriends(
	deps: ServerDeps,
	userId: string,
	otherId: string
): Promise<boolean> {
	const [ownSteam, otherSteam] = await Promise.all([
		getLinkedAccountId(deps, userId, 'steam'),
		getLinkedAccountId(deps, otherId, 'steam')
	]);
	if (ownSteam && otherSteam) {
		const friends = await fetchSteamFriendIds(deps, ownSteam).catch(() => new Set<string>());
		if (friends.has(otherSteam)) return true;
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

/**
 * True when the caller may see the games of `steamId`: it is one of their accounts (main,
 * additional or a member of their own Steam family), a Steam friend of their account, or the main
 * account of a QuickCoop user they are friends with.
 *
 * A friend's additional accounts and family members are not covered here: they are only read
 * through that friend (`/api/secondary-accounts/of/:userId`, `/api/steam/family/of/:userId`).
 */
export async function canSeeSteamLibrary(c: Context<ApiEnv>, steamId: string): Promise<boolean> {
	const deps = c.var.deps;
	const viewer = await viewerSteamIds(c);
	if (viewer.includes(steamId)) return true;

	const userId = c.get('userId');
	if (userId) {
		const [secondary, family] = await Promise.all([
			listSecondaryAccounts(deps, userId),
			getSteamFamily(deps, userId)
		]);
		if (secondary.some((a) => a.provider === 'steam' && a.accountId === steamId)) return true;
		if (family?.memberSteamIds.includes(steamId)) return true;
	}

	for (const own of viewer) {
		const friends = await fetchSteamFriendIds(deps, own).catch(() => new Set<string>());
		if (friends.has(steamId)) return true;
	}

	if (userId) {
		const owner = (await findQcoopUsersByAccount(deps, 'steam', [steamId])).get(steamId);
		if (owner && owner.userId !== userId && (await areQcoopFriends(deps, userId, owner.userId))) {
			return true;
		}
	}
	return false;
}
