import { isAccountStore, type AccountStore } from '../platforms';
import type { FriendLibrarySnapshot, FriendProfile, IdentityRef } from '../types';
import {
	canMergeProfiles,
	friendSecondLibraries,
	identityKey,
	isFriendExcluded,
	isIdentityReadable,
	isLocalIdentity,
	mergeLibrarySnapshots,
	mergeProfileIdentities,
	profileOwner,
	type FriendStatus,
	type SecondLibraries
} from './matching';
import type { MatchPlayer, SteamFamily } from './steam-family';

export function getProfileDisplayName(profile: Pick<FriendProfile, 'identities'>): string {
	return profile.identities[0]?.displayName || 'Unknown player';
}

export function getInitials(name: string): string {
	const parts = name.trim().split(/\s+/).filter(Boolean);
	if (parts.length === 0) return '?';
	if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
	return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
}

function pickDeterministicAvatar(
	identities: IdentityRef[],
	read: (id: IdentityRef) => string | null | undefined
): string | null {
	let bestKey: string | null = null;
	let bestUrl: string | null = null;
	for (const id of identities) {
		const url = read(id)?.trim();
		if (!url) continue;
		const key = `${id.platform}:${id.accountId.trim().toLowerCase()}`;
		if (bestKey === null || key < bestKey || (key === bestKey && url < bestUrl!)) {
			bestKey = key;
			bestUrl = url;
		}
	}
	return bestUrl;
}

export function getProfileAvatar(profile: Pick<FriendProfile, 'identities'>): string | null {
	return (
		pickDeterministicAvatar(profile.identities, (id) => id.qcoopProfileImage) ??
		pickDeterministicAvatar(profile.identities, (id) => id.avatar)
	);
}

/** Distinct account stores linked to this friend, in first-seen order. */
export function getProfilePlatforms(profile: Pick<FriendProfile, 'identities'>): AccountStore[] {
	const seen = new Set<AccountStore>();
	for (const id of profile.identities) {
		if (isAccountStore(id.platform)) seen.add(id.platform);
	}
	return [...seen];
}

/** A friend made of one store account. */
export function singleAccountProfile(identity: IdentityRef): FriendProfile {
	return {
		profileId: `${identity.platform}:${identity.accountId}`,
		identities: [identity],
		selected: false
	};
}

type LinkResult =
	| { ok: true; friends: FriendProfile[]; merged: FriendProfile; linked: number }
	| { ok: false; code?: string };

/** Links the accounts of the source friends to the target friend, so they count as one player. */
export function linkFriendProfiles(
	friends: FriendProfile[],
	targetProfileId: string,
	sourceProfileIds: string[]
): LinkResult {
	let target = friends.find((f) => f.profileId === targetProfileId);
	if (!target) return { ok: false };

	const linkedIds = new Set<string>();
	for (const sourceId of sourceProfileIds) {
		const source = friends.find((f) => f.profileId === sourceId);
		if (!source) continue;
		const check = canMergeProfiles(source, target);
		if (!check.ok) return { ok: false, code: check.code };
		target = {
			// A QuickCoop friend keeps its id so its accounts stay recognizable.
			profileId:
				profileOwner(source) && !profileOwner(target) ? source.profileId : target.profileId,
			identities: mergeProfileIdentities(source, target),
			selected: source.selected || target.selected
		};
		linkedIds.add(sourceId);
	}
	if (linkedIds.size === 0) return { ok: false };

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
	kind?: 'private' | 'unlinked';
	message?: string;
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
		if (status === 'private' || status === 'unlinked') {
			notices.push({ profileId: profile.profileId, name, kind: status });
		}
		const seenErrors = new Set<string>();
		for (const id of profile.identities) {
			const error = errors[identityKey(id)];
			if (error && !seenErrors.has(error)) {
				seenErrors.add(error);
				notices.push({ profileId: profile.profileId, name, message: error });
			}
		}
	}
	return notices;
}

/**
 * The loaded libraries of a friend's store accounts and second accounts, for counting how they
 * own the shared games. `inFamily` marks Steam accounts whose copies belong to `family`.
 */
export function friendLibraries(
	profile: FriendProfile,
	libraries: Record<string, FriendLibrarySnapshot>,
	secondLibraries: SecondLibraries = {},
	family?: SteamFamily
): Array<{ source: AccountStore; library: FriendLibrarySnapshot; inFamily: boolean }> {
	const sources: ReturnType<typeof friendLibraries> = [];
	for (const identity of profile.identities) {
		const library = libraries[identityKey(identity)];
		if (library && isAccountStore(identity.platform) && isIdentityReadable(identity, libraries)) {
			const inFamily =
				identity.platform === 'steam' &&
				Boolean(family?.memberSteamIds.includes(identity.accountId));
			sources.push({ source: identity.platform, library, inFamily });
		}
	}
	return [...sources, ...friendSecondLibraries(profile, secondLibraries)];
}

/** A selected friend as a party member for matching, or null when no library of theirs can be read. */
export function friendMatchPlayer(
	profile: FriendProfile,
	libraries: Record<string, FriendLibrarySnapshot>,
	secondLibraries: SecondLibraries = {},
	family?: SteamFamily,
	borrowed?: FriendLibrarySnapshot
): MatchPlayer | null {
	if (isFriendExcluded(profile, libraries, secondLibraries)) return null;
	const entries = friendLibraries(profile, libraries, secondLibraries, family);
	return {
		library: mergeLibrarySnapshots(entries.map((entry) => entry.library)),
		outsideFamily: mergeLibrarySnapshots(
			entries.filter((entry) => !entry.inFamily).map((entry) => entry.library)
		),
		family,
		borrowed
	};
}
