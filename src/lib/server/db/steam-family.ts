import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import type { ServerDeps } from '../deps';
import { steamFamilyApps, steamFamilyGroups, steamFamilyMembers } from './schema';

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
	/** Steam's name for the family; only for families read from Steam. */
	name: string | null;
	/** When the family was last read from Steam (epoch ms). */
	syncedAt: number | null;
};

/** A game in a family's shared library, as Steam reports it. */
export type SharedFamilyApp = {
	appId: number;
	name: string | null;
	ownerSteamIds: string[];
	shareable: boolean;
};

/** A family as read from Steam with the user's token. */
export type SteamFamilySync = {
	steamFamilyGroupId: string;
	name: string | null;
	memberSteamIds: string[];
	apps: SharedFamilyApp[];
};

/** Rows per insert, well under SQLite's limit on bound values. */
const INSERT_CHUNK = 200;

export class SteamFamilyError extends Error {
	readonly code: 'family_invalid_members' | 'family_max_members';
	readonly params?: { max: number };

	constructor(
		message: string,
		code: 'family_invalid_members' | 'family_max_members',
		params?: { max: number }
	) {
		super(message);
		this.name = 'SteamFamilyError';
		this.code = code;
		this.params = params;
	}
}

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
		memberSteamIds: members.map((m) => m.steamId),
		name: group.name,
		syncedAt: group.syncedAt
	};
}

/** The shared library saved for a family read from Steam; empty for families set up by hand. */
export async function getSteamFamilyApps(
	deps: ServerDeps,
	groupId: string
): Promise<SharedFamilyApp[]> {
	await deps.ready();
	const rows = await deps.db
		.select()
		.from(steamFamilyApps)
		.where(eq(steamFamilyApps.groupId, groupId));
	return rows.map((row) => ({
		appId: row.appId,
		name: row.name,
		ownerSteamIds: parseOwners(row.ownerSteamIdsJson),
		shareable: row.shareable
	}));
}

function parseOwners(json: string): string[] {
	try {
		const value: unknown = JSON.parse(json);
		return Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : [];
	} catch {
		return [];
	}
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
		throw new SteamFamilyError(
			'Every member needs a valid Steam account.',
			'family_invalid_members'
		);
	}
	if (others.length + 1 > STEAM_FAMILY_MAX_MEMBERS) {
		throw new SteamFamilyError(
			`A Steam family has at most ${STEAM_FAMILY_MAX_MEMBERS} members, you included.`,
			'family_max_members',
			{ max: STEAM_FAMILY_MAX_MEMBERS }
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
		deps.db.delete(steamFamilyApps).where(eq(steamFamilyApps.groupId, groupId)),
		deps.db.delete(steamFamilyMembers).where(eq(steamFamilyMembers.groupId, groupId)),
		deps.db
			.insert(steamFamilyMembers)
			.values(memberIds.map((steamId, i) => ({ groupId, steamId, addedAt: now + i })))
	]);

	return {
		id: groupId,
		source: 'manual',
		enabled: existing?.enabled ?? true,
		memberSteamIds: memberIds,
		name: null,
		syncedAt: null
	};
}

/**
 * Saves the family as Steam reported it, replacing any earlier group with its members and shared
 * library. The user's own account comes first.
 */
export async function saveSyncedSteamFamily(
	deps: ServerDeps,
	userId: string,
	ownSteamId: string,
	sync: SteamFamilySync
): Promise<SteamFamilyRecord> {
	await deps.ready();
	const now = Date.now();
	const existing = await deps.db
		.select({ id: steamFamilyGroups.id, enabled: steamFamilyGroups.enabled })
		.from(steamFamilyGroups)
		.where(eq(steamFamilyGroups.ownerUserId, userId))
		.get();
	const groupId = existing?.id ?? randomUUID();
	const memberIds = [ownSteamId, ...new Set(sync.memberSteamIds.filter((id) => id !== ownSteamId))];
	const fields = {
		source: 'steam_sync',
		steamFamilyGroupId: sync.steamFamilyGroupId,
		name: sync.name,
		syncedAt: now,
		updatedAt: now
	};

	const appRows = sync.apps.map((app) => ({
		groupId,
		appId: app.appId,
		name: app.name,
		ownerSteamIdsJson: JSON.stringify(app.ownerSteamIds),
		shareable: app.shareable
	}));
	const appInserts = [];
	for (let i = 0; i < appRows.length; i += INSERT_CHUNK) {
		appInserts.push(deps.db.insert(steamFamilyApps).values(appRows.slice(i, i + INSERT_CHUNK)));
	}

	await deps.db.batch([
		existing
			? deps.db.update(steamFamilyGroups).set(fields).where(eq(steamFamilyGroups.id, groupId))
			: deps.db.insert(steamFamilyGroups).values({
					id: groupId,
					ownerUserId: userId,
					enabled: true,
					createdAt: now,
					...fields
				}),
		deps.db.delete(steamFamilyApps).where(eq(steamFamilyApps.groupId, groupId)),
		deps.db.delete(steamFamilyMembers).where(eq(steamFamilyMembers.groupId, groupId)),
		deps.db
			.insert(steamFamilyMembers)
			.values(memberIds.map((steamId, i) => ({ groupId, steamId, addedAt: now + i }))),
		...appInserts
	]);

	return {
		id: groupId,
		source: 'steam_sync',
		enabled: existing?.enabled ?? true,
		memberSteamIds: memberIds,
		name: sync.name,
		syncedAt: now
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

/** Removes the group, its members and its library; foreign-key cascades are not relied on. */
export async function deleteSteamFamily(deps: ServerDeps, userId: string): Promise<void> {
	await deps.ready();
	const group = await deps.db
		.select({ id: steamFamilyGroups.id })
		.from(steamFamilyGroups)
		.where(eq(steamFamilyGroups.ownerUserId, userId))
		.get();
	if (!group) return;
	await deps.db.batch([
		deps.db.delete(steamFamilyApps).where(eq(steamFamilyApps.groupId, group.id)),
		deps.db.delete(steamFamilyMembers).where(eq(steamFamilyMembers.groupId, group.id)),
		deps.db.delete(steamFamilyGroups).where(eq(steamFamilyGroups.id, group.id))
	]);
}
