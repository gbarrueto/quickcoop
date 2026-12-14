import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import type { ServerDeps } from '../deps';
import { steamFamilyGroups, steamFamilyMembers } from './schema';

/** Steam Families holds up to six accounts, the user's own included. */
export const STEAM_FAMILY_MAX_MEMBERS = 6;

const STEAM_ID64 = /^7656119\d{10}$/;

export function isSteamId64(value: string): boolean {
	return STEAM_ID64.test(value);
}

export type SteamFamilyRecord = {
	id: string;
	source: 'manual' | 'steam_sync';
	enabled: boolean;
	/** SteamID64 of every member, the user's own account included. */
	memberSteamIds: string[];
};

export class SteamFamilyError extends Error {}

export async function getSteamFamily(
	deps: ServerDeps,
	userId: string
): Promise<SteamFamilyRecord | null> {
	await deps.ready();
	const group = await deps.db
		.select()
		.from(steamFamilyGroups)
		.where(eq(steamFamilyGroups.ownerUserId, userId))
		.get();
	if (!group) return null;

	const members = await deps.db
		.select({ steamId: steamFamilyMembers.steamId })
		.from(steamFamilyMembers)
		.where(eq(steamFamilyMembers.groupId, group.id))
		.orderBy(steamFamilyMembers.addedAt);

	return {
		id: group.id,
		source: group.source === 'steam_sync' ? 'steam_sync' : 'manual',
		enabled: group.enabled,
		memberSteamIds: members.map((m) => m.steamId)
	};
}

/**
 * Saves the members the user picked by hand, replacing any earlier group. The user's own Steam
 * account is always a member and counts toward Steam's limit of six.
 */
export async function saveManualSteamFamily(
	deps: ServerDeps,
	userId: string,
	ownSteamId: string,
	otherSteamIds: string[]
): Promise<SteamFamilyRecord> {
	const others = [...new Set(otherSteamIds)].filter((id) => id !== ownSteamId);
	if (others.some((id) => !isSteamId64(id))) {
		throw new SteamFamilyError('Every member needs a valid Steam account.');
	}
	if (others.length + 1 > STEAM_FAMILY_MAX_MEMBERS) {
		throw new SteamFamilyError(
			`A Steam family has at most ${STEAM_FAMILY_MAX_MEMBERS} members, you included.`
		);
	}

	await deps.ready();
	const now = Date.now();
	const existing = await deps.db
		.select({ id: steamFamilyGroups.id, enabled: steamFamilyGroups.enabled })
		.from(steamFamilyGroups)
		.where(eq(steamFamilyGroups.ownerUserId, userId))
		.get();
	const groupId = existing?.id ?? randomUUID();
	const memberIds = [ownSteamId, ...others];

	await deps.db.batch([
		existing
			? deps.db
					.update(steamFamilyGroups)
					.set({
						source: 'manual',
						steamFamilyGroupId: null,
						name: null,
						syncedAt: null,
						updatedAt: now
					})
					.where(eq(steamFamilyGroups.id, groupId))
			: deps.db.insert(steamFamilyGroups).values({
					id: groupId,
					ownerUserId: userId,
					source: 'manual',
					enabled: true,
					createdAt: now,
					updatedAt: now
				}),
		deps.db.delete(steamFamilyMembers).where(eq(steamFamilyMembers.groupId, groupId)),
		deps.db
			.insert(steamFamilyMembers)
			.values(memberIds.map((steamId, i) => ({ groupId, steamId, addedAt: now + i })))
	]);

	return {
		id: groupId,
		source: 'manual',
		enabled: existing?.enabled ?? true,
		memberSteamIds: memberIds
	};
}

export async function setSteamFamilyEnabled(
	deps: ServerDeps,
	userId: string,
	enabled: boolean
): Promise<boolean> {
	await deps.ready();
	const updated = await deps.db
		.update(steamFamilyGroups)
		.set({ enabled, updatedAt: Date.now() })
		.where(eq(steamFamilyGroups.ownerUserId, userId))
		.returning({ id: steamFamilyGroups.id });
	return updated.length > 0;
}

/** Removes the group and its members; foreign-key cascades are not relied on. */
export async function deleteSteamFamily(deps: ServerDeps, userId: string): Promise<void> {
	await deps.ready();
	const group = await deps.db
		.select({ id: steamFamilyGroups.id })
		.from(steamFamilyGroups)
		.where(eq(steamFamilyGroups.ownerUserId, userId))
		.get();
	if (!group) return;
	await deps.db.batch([
		deps.db.delete(steamFamilyMembers).where(eq(steamFamilyMembers.groupId, group.id)),
		deps.db.delete(steamFamilyGroups).where(eq(steamFamilyGroups.id, group.id))
	]);
}
