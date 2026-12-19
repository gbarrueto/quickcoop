import type { Context } from 'hono';
import type { ServerDeps } from '../deps';
import { getEpicAccountSnapshot, getLinkedAccountId } from '../db/external-accounts';
import { listSecondaryAccounts } from '../db/secondary-accounts';
import { getSteamFamily } from '../db/steam-family';
import { fetchSteamFriendIds } from '../providers/steam';
import { findQcoopUsersByAccount, readSteamProof, type ApiEnv } from './shared';

/** Steam accounts the caller proved are theirs (browser proof and linked main account). */
export async function viewerSteamIds(c: Context<ApiEnv>): Promise<string[]> {
	const ids = new Set<string>();
	const proven = readSteamProof(c);
	if (proven) ids.add(proven);
	const userId = c.get('userId');
	if (userId) {
		const linked = await getLinkedAccountId(c.var.deps, userId, 'steam');
		if (linked) ids.add(linked);
	}
	return [...ids];
}

/** True when `steamId` is a Steam friend of any account in `own`. Checks both sides for private lists. */
async function areSteamFriends(deps: ServerDeps, own: string[], steamId: string): Promise<boolean> {
	const listOf = (id: string) => fetchSteamFriendIds(deps, id).catch(() => new Set<string>());
	for (const id of own) {
		if ((await listOf(id)).has(steamId)) return true;
	}
	const theirs = await listOf(steamId);
	return own.some((id) => theirs.has(id));
}

/** True when the two QuickCoop users are Steam friends or mutual Epic friends. */
export async function areQcoopFriends(
	deps: ServerDeps,
	userId: string,
	otherId: string
): Promise<boolean> {
	const [ownSteam, otherSteam] = await Promise.all([
		getLinkedAccountId(deps, userId, 'steam'),
		getLinkedAccountId(deps, otherId, 'steam')
	]);
	if (ownSteam && otherSteam && (await areSteamFriends(deps, [ownSteam], otherSteam))) return true;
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

/** True when the caller is allowed to view `steamId`'s library. */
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

	if (viewer.length > 0 && (await areSteamFriends(deps, viewer, steamId))) return true;

	if (userId) {
		const owner = (await findQcoopUsersByAccount(deps, 'steam', [steamId])).get(steamId);
		if (owner && owner.userId !== userId && (await areQcoopFriends(deps, userId, owner.userId))) {
			return true;
		}
	}
	return false;
}
