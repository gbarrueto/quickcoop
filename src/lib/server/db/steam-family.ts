import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import type { ServerDeps } from '../deps';
import { safeParse } from './catalog';
import { chunk } from './chunk';
import { steamFamilyApps, steamFamilyGroups, steamFamilyMembers } from './schema';

const STEAM_FAMILY_MAX_MEMBERS = 6;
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
	return rows.map((row) => {
		const parsed = safeParse<unknown>(row.ownerSteamIdsJson, []);
		return {
			appId: row.appId,
			name: row.name,
			ownerSteamIds: Array.isArray(parsed)
				? parsed.filter((id): id is string => typeof id === 'string')
				: [],
			shareable: row.shareable
		};
	});
}

async function writeSteamFamily(
	deps: ServerDeps,
	userId: string,
	ownSteamId: string,
	opts: {
		source: 'manual' | 'steam_sync';
		otherSteamIds: string[];
		steamFamilyGroupId: string | null;
		name: string | null;
		apps?: SharedFamilyApp[];
	}
): Promise<SteamFamilyRecord> {
	await deps.ready();
	const db = deps.db;
	const now = Date.now();
	const existing = await db
		.select({ id: steamFamilyGroups.id, enabled: steamFamilyGroups.enabled })
		.from(steamFamilyGroups)
		.where(eq(steamFamilyGroups.ownerUserId, userId))
		.get();
	const groupId = existing?.id ?? randomUUID();
	const memberIds = [ownSteamId, ...new Set(opts.otherSteamIds.filter((id) => id !== ownSteamId))];
	const syncedAt = opts.source === 'steam_sync' ? now : null;
	const fields = {
		source: opts.source,
		steamFamilyGroupId: opts.steamFamilyGroupId,
		name: opts.name,
		syncedAt,
		updatedAt: now
	};
	const appRows = (opts.apps ?? []).map((app) => ({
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
		source: opts.source,
		enabled: existing?.enabled ?? true,
		memberSteamIds: memberIds,
		name: opts.name,
		syncedAt
	};
}

/** Saves the members the user picked by hand, replacing any earlier group. */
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
	return writeSteamFamily(deps, userId, ownSteamId, {
		source: 'manual',
		otherSteamIds: others,
		steamFamilyGroupId: null,
		name: null
	});
}

/** Saves the family as Steam reported it, replacing any earlier group, members, and shared apps. */
export async function saveSyncedSteamFamily(
	deps: ServerDeps,
	userId: string,
	ownSteamId: string,
	sync: SteamFamilySync
): Promise<SteamFamilyRecord> {
	return writeSteamFamily(deps, userId, ownSteamId, {
		source: 'steam_sync',
		otherSteamIds: sync.memberSteamIds,
		steamFamilyGroupId: sync.steamFamilyGroupId,
		name: sync.name,
		apps: sync.apps
	});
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
