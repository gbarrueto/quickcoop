import { randomUUID } from 'node:crypto';
import { and, eq, inArray } from 'drizzle-orm';
import type { ServerDeps } from '../deps';
import { DomainError } from '../errors';
import { isSteamId64 } from '../providers/utils';
import { safeParse } from './catalog';
import { chunk } from './chunk';
import { steamFamilyApps, steamFamilyGroups, steamFamilyMembers } from './schema';

const STEAM_FAMILY_MAX_MEMBERS = 6;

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
	name: string | null;
	memberSteamIds: string[];
	apps: SharedFamilyApp[];
};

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

/** The accounts among `steamIds` that some saved family lists together with `mainSteamId`. */
export async function sameFamilyAs(
	deps: ServerDeps,
	mainSteamId: string,
	steamIds: string[]
): Promise<Set<string>> {
	await deps.ready();
	const groupsOfMain = deps.db
		.select({ groupId: steamFamilyMembers.groupId })
		.from(steamFamilyMembers)
		.where(eq(steamFamilyMembers.steamId, mainSteamId));
	const rows = await deps.db
		.select({ steamId: steamFamilyMembers.steamId })
		.from(steamFamilyMembers)
		.where(
			and(
				inArray(steamFamilyMembers.steamId, steamIds),
				inArray(steamFamilyMembers.groupId, groupsOfMain)
			)
		);
	return new Set(rows.map((row) => row.steamId));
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
		ownerSteamIds: safeParse<string[]>(row.ownerSteamIdsJson, []),
		shareable: row.shareable
	}));
}

/** Saves a user's Steam family, replacing any earlier group, members, and shared apps. */
export async function writeSteamFamily(
	deps: ServerDeps,
	userId: string,
	ownSteamId: string,
	input:
		| { source: 'manual'; memberSteamIds: string[] }
		| { source: 'steam_sync'; sync: SteamFamilySync }
): Promise<SteamFamilyRecord> {
	let otherSteamIds: string[];
	let name: string | null;
	let apps: SharedFamilyApp[] = [];

	if (input.source === 'manual') {
		otherSteamIds = [...new Set(input.memberSteamIds)].filter((id) => id !== ownSteamId);
		if (otherSteamIds.some((id) => !isSteamId64(id))) {
			throw new DomainError(
				400,
				'family_invalid_members',
				'Every member needs a valid Steam account.'
			);
		}
		if (otherSteamIds.length + 1 > STEAM_FAMILY_MAX_MEMBERS) {
			throw new DomainError(
				400,
				'family_max_members',
				`A Steam family has at most ${STEAM_FAMILY_MAX_MEMBERS} members, you included.`,
				{ max: STEAM_FAMILY_MAX_MEMBERS }
			);
		}
		name = null;
	} else {
		otherSteamIds = input.sync.memberSteamIds;
		name = input.sync.name;
		apps = input.sync.apps;
	}

	await deps.ready();
	const db = deps.db;
	const now = Date.now();
	const existing = await db
		.select({ id: steamFamilyGroups.id, enabled: steamFamilyGroups.enabled })
		.from(steamFamilyGroups)
		.where(eq(steamFamilyGroups.ownerUserId, userId))
		.get();
	const groupId = existing?.id ?? randomUUID();
	const memberIds = [ownSteamId, ...new Set(otherSteamIds.filter((id) => id !== ownSteamId))];
	const syncedAt = input.source === 'steam_sync' ? now : null;
	const fields = {
		source: input.source,
		name,
		syncedAt,
		updatedAt: now
	};
	const appRows = apps.map((app) => ({
		groupId,
		appId: app.appId,
		name: app.name,
		ownerSteamIdsJson: JSON.stringify(app.ownerSteamIds),
		shareable: app.shareable
	}));

	await db.batch([
		existing
			? db.update(steamFamilyGroups).set(fields).where(eq(steamFamilyGroups.id, groupId))
			: db.insert(steamFamilyGroups).values({
					id: groupId,
					ownerUserId: userId,
					enabled: true,
					createdAt: now,
					...fields
				}),
		db.delete(steamFamilyApps).where(eq(steamFamilyApps.groupId, groupId)),
		db.delete(steamFamilyMembers).where(eq(steamFamilyMembers.groupId, groupId)),
		db
			.insert(steamFamilyMembers)
			.values(memberIds.map((steamId, i) => ({ groupId, steamId, addedAt: now + i }))),
		...chunk(appRows).map((batch) => db.insert(steamFamilyApps).values(batch))
	]);

	return {
		id: groupId,
		source: input.source,
		enabled: existing?.enabled ?? true,
		memberSteamIds: memberIds,
		name,
		syncedAt
	};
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
