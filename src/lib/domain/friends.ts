import { isAccountStore, type AccountStore } from '../platforms';
import type { FriendLibrarySnapshot, FriendProfile, IdentityRef } from '../types';
import {
	canMergeProfiles,
	friendSecondLibraries,
	identityKey,
	isLocalIdentity,
	mergeProfileIdentities,
	profileOwner,
	type FriendStatus,
	type SecondLibraries
} from './matching';

export function getProfileDisplayName(profile: Pick<FriendProfile, 'identities'>): string {
	return profile.identities[0]?.displayName || 'Unknown player';
}

export function getInitials(name: string): string {
	const parts = name.trim().split(/\s+/).filter(Boolean);
	if (parts.length === 0) return '?';
	if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
	return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
}

export function getProfileAvatar(profile: Pick<FriendProfile, 'identities'>): string | null {
	for (const id of profile.identities) {
		if (id.avatar) return id.avatar;
	}
	return null;
}

/** A friend made of one store account, as the friend lists of Steam and Epic return them. */
export function singleAccountProfile(identity: IdentityRef): FriendProfile {
	return {
		profileId: `${identity.platform}:${identity.accountId}`,
		identities: [identity],
		selected: false
	};
}

/**
 * Keeps the party picked so far when the friend list is rebuilt: a friend stays selected
 * if it was, or if one of its accounts belonged to a selected friend.
 */
export function keepSelection(previous: FriendProfile[], next: FriendProfile[]): FriendProfile[] {
	const profiles = new Set<string>();
	const accounts = new Set<string>();
	for (const friend of previous) {
		if (!friend.selected) continue;
		profiles.add(friend.profileId);
		for (const id of friend.identities) accounts.add(identityKey(id));
	}
	return next.map((profile) => ({
		...profile,
		selected:
			profiles.has(profile.profileId) ||
			profile.identities.some((id) => accounts.has(identityKey(id)))
	}));
}

export type LinkResult =
	| { ok: true; friends: FriendProfile[]; merged: FriendProfile; linked: number }
	| { ok: false; reason: string | null; code?: string };

/** Links the accounts of the source friends to the target friend, so they count as one player. */
export function linkFriendProfiles(
	friends: FriendProfile[],
	targetProfileId: string,
	sourceProfileIds: string[]
): LinkResult {
	let target = friends.find((f) => f.profileId === targetProfileId);
	if (!target) return { ok: false, reason: null };

	const linkedIds = new Set<string>();
	for (const sourceId of sourceProfileIds) {
		const source = friends.find((f) => f.profileId === sourceId);
		if (!source) continue;
		const check = canMergeProfiles(source, target);
		if (!check.ok) return { ok: false, reason: check.reason, code: check.code };
		target = {
			// A QuickCoop friend keeps its id so its accounts stay recognizable.
			profileId:
				profileOwner(source) && !profileOwner(target) ? source.profileId : target.profileId,
			identities: mergeProfileIdentities(source, target),
			selected: source.selected || target.selected
		};
		linkedIds.add(sourceId);
	}
	if (linkedIds.size === 0) return { ok: false, reason: null };

	const merged = target;
	const next: FriendProfile[] = [];
	for (const profile of friends) {
		if (profile.profileId === targetProfileId) next.push(merged);
		else if (!linkedIds.has(profile.profileId)) next.push(profile);
	}
	return { ok: true, friends: next, merged, linked: linkedIds.size };
}

/** Splits one account the player linked by hand back into its own friend. */
export function unlinkFriendAccount(
	friends: FriendProfile[],
	profileId: string,
	accountKey: string
): { friends: FriendProfile[]; kept: FriendProfile; account: IdentityRef } | null {
	const target = friends.find((f) => f.profileId === profileId);
	const account = target?.identities.find((id) => identityKey(id) === accountKey);
	if (!target || !account || target.identities.length <= 1) return null;
	if (!isLocalIdentity(target, account)) return null;

	const split = singleAccountProfile(account);
	const remaining = target.identities.filter((id) => identityKey(id) !== accountKey);
	const kept: FriendProfile = {
		...target,
		// The split account takes its own id back, so the friend left behind needs another one.
		profileId:
			target.profileId === split.profileId
				? singleAccountProfile(remaining[0]).profileId
				: target.profileId,
		identities: remaining
	};
	return {
		friends: friends.flatMap((profile) =>
			profile.profileId === profileId ? [kept, split] : [profile]
		),
		kept,
		account
	};
}

export type FriendNotice = {
	profileId: string;
	name: string;
	message: string;
	kind?: 'private' | 'unlinked';
	/** Steam hides this friend's games from QuickCoop; the player's own access may still read them. */
	privateSteam?: boolean;
};

/** One line per party member whose games can't be compared, plus any load error per account. */
export function buildFriendNotices(
	selected: FriendProfile[],
	statuses: Map<string, FriendStatus>,
	errors: Record<string, string>
): FriendNotice[] {
	const notices: FriendNotice[] = [];
	for (const profile of selected) {
		const name = getProfileDisplayName(profile);
		const status = statuses.get(profile.profileId);
		if (status === 'private') {
			notices.push({
				profileId: profile.profileId,
				name,
				kind: 'private',
				message: 'Private Steam profile. Its games are hidden.',
				privateSteam: true
			});
		} else if (status === 'unlinked') {
			notices.push({
				profileId: profile.profileId,
				name,
				kind: 'unlinked',
				message: 'Not on QuickCoop. Their Epic games show once they sign up and connect Epic.'
			});
		}
		for (const id of profile.identities) {
			const error = errors[identityKey(id)];
			if (error) notices.push({ profileId: profile.profileId, name, message: error });
		}
	}
	return notices;
}

/**
 * The loaded libraries of a friend's store accounts and second accounts, for counting how they
 * own the shared games.
 */
export function friendLibraries(
	profile: FriendProfile,
	libraries: Record<string, FriendLibrarySnapshot>,
	secondLibraries: SecondLibraries = {}
): Array<{ source: AccountStore; library: FriendLibrarySnapshot }> {
	const sources: Array<{ source: AccountStore; library: FriendLibrarySnapshot }> = [];
	for (const identity of profile.identities) {
		const library = libraries[identityKey(identity)];
		if (library && isAccountStore(identity.platform)) {
			sources.push({ source: identity.platform, library });
		}
	}
	return [...sources, ...friendSecondLibraries(profile, secondLibraries)];
}
