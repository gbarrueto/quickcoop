import { Hono, type Context } from 'hono';
import { getCookie } from 'hono/cookie';
import { randomUUID } from 'node:crypto';
import type { GameCard } from '$lib/types';
import { hashIdFromString } from '$lib/domain/matching';
import { getCachedListings, getEpicOwnedListings, replaceEpicOwnedListings } from '../db/catalog';
import {
	assertExternalAccountAvailable,
	deleteExternalAccount,
	getEpicAccountSnapshot,
	mergeEpicSnapshot,
	saveEpicSnapshot,
	type EpicFriend
} from '../db/accounts';
import { applyOwnerVisibility } from '../db/game-visibility';
import { deleteCache, setCache } from '../db/kv-cache';
import { isEpicDlc } from '../providers/epic';
import { buildEpicLoginUrl, syncEpicWithCode } from '../providers/epic-account';
import {
	EPIC_GUEST_MIGRATE_MAX_AGE_MS,
	EPIC_GUEST_SNAPSHOT_TTL,
	EPIC_SESSION_COOKIE,
	clearGuestEpicSnapshot,
	epicCodeSchema,
	findQcoopUsersByAccount,
	onFailure,
	readGuestEpicSnapshot,
	respondEpicLibrary,
	safeErrorMessage,
	setHttpOnlyCookie,
	zodJson,
	type ApiEnv,
	type EpicGuestSnapshot
} from './shared';

type BaseEpicCaller = {
	accountId: string;
	displayName: string | null;
	friends: EpicFriend[];
	friendsSynced: boolean;
	lastSyncedAt: number | null;
};

type ResolvedEpicCaller =
	| (BaseEpicCaller & { kind: 'user'; userId: string })
	| (BaseEpicCaller & {
			kind: 'guest';
			sessionId: string;
			storeGameIds: string[];
			lastSyncedAt: number;
	  });

async function resolveCallerEpicSnapshot(c: Context<ApiEnv>): Promise<ResolvedEpicCaller | null> {
	const deps = c.var.deps;
	const userId = c.get('userId');
	if (userId) {
		const snapshot = await getEpicAccountSnapshot(deps, userId);
		if (!snapshot) return null;
		return {
			kind: 'user',
			userId,
			accountId: snapshot.accountId,
			displayName: snapshot.displayName,
			friends: snapshot.friends ?? [],
			friendsSynced: snapshot.friends !== null,
			lastSyncedAt: snapshot.lastSyncedAt
		};
	}

	const sessionId = getCookie(c, EPIC_SESSION_COOKIE);
	const guest = await readGuestEpicSnapshot(deps, sessionId);
	if (!sessionId || !guest) return null;
	return {
		kind: 'guest',
		sessionId,
		accountId: guest.accountId,
		displayName: guest.displayName,
		storeGameIds: guest.storeGameIds,
		friends: guest.friends,
		friendsSynced: guest.friendsSynced,
		lastSyncedAt: guest.syncedAt
	};
}

export const epic = new Hono<ApiEnv>()
	.get('/auth/login', (c) => c.redirect(buildEpicLoginUrl()))
	.post(
		'/sync',
		onFailure(500, 'epic_sync_failed', 'Failed to sync Epic Games account'),
		async (c, next) => {
			if (!(c.req.header('content-type') ?? '').toLowerCase().includes('application/json')) {
				return c.json({ error: 'Content-Type must be application/json' }, 415);
			}
			await next();
		},
		zodJson(epicCodeSchema, {
			error: 'Missing or invalid authorizationCode',
			code: 'epic_code_invalid'
		}),
		async (c) => {
			const deps = c.var.deps;
			const userId = c.get('userId');

			const result = await syncEpicWithCode(deps, c.req.valid('json').authorizationCode, {
				includeFriends: true,
				beforeRead: userId
					? async (accountId) => {
							await assertExternalAccountAvailable(deps, userId, 'epic', accountId);
						}
					: undefined,
				onFriendsError: (err) => {
					console.error(
						'[api/epic/sync] friends fetch failed (library preserved):',
						safeErrorMessage(err)
					);
				}
			});

			const syncedAt = Date.now();
			let displayName = result.displayName;
			let friendsCount = result.friendsResult.friends.length;

			if (userId) {
				const saved = await saveEpicSnapshot(deps, userId, {
					accountId: result.accountId,
					displayName,
					friends: result.friendsResult.friends,
					friendsSynced: result.friendsResult.ok,
					syncedAt
				});
				await replaceEpicOwnedListings(deps, { userId }, result.listingIds, {
					preserveExistingOnTruncated: result.truncated
				});
				await clearGuestEpicSnapshot(c);
				displayName = saved.displayName;
				friendsCount = saved.friends?.length ?? 0;
			} else {
				const prevSessionId = getCookie(c, EPIC_SESSION_COOKIE);
				const prevGuest = await readGuestEpicSnapshot(deps, prevSessionId);
				const merged = mergeEpicSnapshot(prevGuest, {
					accountId: result.accountId,
					displayName: result.displayName,
					friends: result.friendsResult.friends,
					friendsSynced: result.friendsResult.ok
				});
				const finalFriends = merged.friends ?? [];

				if (prevSessionId) await deleteCache(deps, `epic:snapshot:${prevSessionId}`);
				const sessionId = randomUUID();
				await setCache<EpicGuestSnapshot>(
					deps,
					`epic:snapshot:${sessionId}`,
					{
						accountId: result.accountId,
						displayName: merged.displayName,
						storeGameIds: result.storeGameIds,
						friends: finalFriends,
						friendsSynced: merged.friendsSynced,
						syncedAt
					},
					EPIC_GUEST_SNAPSHOT_TTL,
					{ skipL1: true }
				);
				setHttpOnlyCookie(c, EPIC_SESSION_COOKIE, sessionId, EPIC_GUEST_SNAPSHOT_TTL);
				friendsCount = finalFriends.length;
			}

			return c.json({
				success: true,
				accountId: result.accountId,
				displayName,
				gamesCount: result.gamesCount,
				friendsCount,
				friendsSynced: result.friendsResult.ok,
				lastSyncedAt: syncedAt
			});
		}
	)
	.post(
		'/auth/migrate',
		onFailure(500, 'epic_migrate_failed', 'Failed to migrate Epic Games snapshot'),
		async (c) => {
			const deps = c.var.deps;
			const userId = c.get('userId');
			const sessionId = getCookie(c, EPIC_SESSION_COOKIE);
			if (!userId || !sessionId) return c.json({ migrated: false });

			const stored = await readGuestEpicSnapshot(deps, sessionId);
			if (!stored) {
				await clearGuestEpicSnapshot(c);
				return c.json({ migrated: false });
			}
			if (Date.now() - stored.syncedAt > EPIC_GUEST_MIGRATE_MAX_AGE_MS) {
				await clearGuestEpicSnapshot(c);
				return c.json(
					{
						error:
							'Guest Epic sync is too old to link automatically. Please re-sync Epic on your account.',
						code: 'epic_guest_expired'
					},
					409
				);
			}

			await saveEpicSnapshot(deps, userId, {
				accountId: stored.accountId,
				displayName: stored.displayName,
				friends: stored.friends,
				friendsSynced: stored.friendsSynced,
				syncedAt: stored.syncedAt
			});
			const cached = await getCachedListings(deps, 'epic', stored.storeGameIds);
			const listingIds = stored.storeGameIds
				.map((id) => cached.get(id)?.listingId)
				.filter((id): id is string => Boolean(id));
			await replaceEpicOwnedListings(deps, { userId }, listingIds);
			await clearGuestEpicSnapshot(c);
			return c.json({
				migrated: true,
				accountId: stored.accountId,
				lastSyncedAt: stored.syncedAt
			});
		}
	)
	.post('/auth/disconnect', async (c) => {
		const userId = c.get('userId');
		if (userId) await deleteExternalAccount(c.var.deps, userId, 'epic');
		await clearGuestEpicSnapshot(c);
		return c.json({ success: true });
	})
	.get(
		'/library',
		onFailure(502, 'epic_library_failed', 'Failed to load Epic library'),
		async (c) => {
			const caller = await resolveCallerEpicSnapshot(c);
			if (!caller) {
				return c.json({
					accountId: null,
					synced: false,
					lastSyncedAt: null,
					gamesCount: 0,
					games: [] as GameCard[]
				});
			}
			const storeGameIds =
				caller.kind === 'guest'
					? caller.storeGameIds
					: (await getEpicOwnedListings(c.var.deps, { userId: caller.userId })).map(
							(row) => row.storeGameId
						);
			return respondEpicLibrary(c, {
				deps: c.var.deps,
				storeGameIds,
				ownerUserId: caller.kind === 'user' ? caller.userId : null,
				errorMessage: 'Failed to load Epic library',
				wrap: (games) => ({
					accountId: caller.accountId,
					synced: true,
					lastSyncedAt: caller.lastSyncedAt,
					gamesCount: games.length,
					games
				})
			});
		}
	)
	.get(
		'/friends',
		onFailure(502, 'epic_friends_failed', 'Failed to load Epic friends'),
		async (c) => {
			const caller = await resolveCallerEpicSnapshot(c);
			if (!caller) {
				return c.json({
					accountId: null,
					synced: false,
					friendsSynced: false,
					lastSyncedAt: null,
					friends: [] as Array<
						EpicFriend & {
							qcoopUserId: string | null;
							qcoopUsername: string | null;
							qcoopProfileImage: string | null;
						}
					>
				});
			}
			const qcoopByEpicId = await findQcoopUsersByAccount(
				c.var.deps,
				'epic',
				caller.friends.map((f) => f.accountId)
			);
			return c.json({
				accountId: caller.accountId,
				synced: true,
				friendsSynced: caller.friendsSynced,
				lastSyncedAt: caller.lastSyncedAt,
				friends: caller.friends.map((f) => ({
					...f,
					qcoopUserId: qcoopByEpicId.get(f.accountId)?.userId ?? null,
					qcoopUsername: qcoopByEpicId.get(f.accountId)?.username ?? null,
					qcoopProfileImage: qcoopByEpicId.get(f.accountId)?.profileImage ?? null
				}))
			});
		}
	)
	.get(
		'/friend-library/:userId',
		onFailure(502, 'epic_friend_library_failed', 'Failed to load friend Epic library'),
		async (c) => {
			const deps = c.var.deps;
			const friendUserId = c.req.param('userId')?.trim();
			if (!friendUserId) return c.json({ error: 'userId is required' }, 400);

			const caller = await resolveCallerEpicSnapshot(c);
			if (!caller) {
				return c.json(
					{
						error: 'Sync your Epic Games account first to compare Epic libraries.',
						code: 'epic_sync_first'
					},
					401
				);
			}
			const target = await getEpicAccountSnapshot(deps, friendUserId);
			if (!target) return c.json({ error: 'Forbidden', code: 'forbidden' }, 403);

			const isSelf = caller.kind === 'user' && caller.userId === friendUserId;
			if (!isSelf) {
				const callerListsTarget = caller.friends.some((f) => f.accountId === target.accountId);
				const targetListsCaller = (target.friends ?? []).some(
					(f) => f.accountId === caller.accountId
				);
				if (!callerListsTarget || !targetListsCaller) {
					return c.json(
						{
							error:
								'Mutual Epic friendship required. Both accounts must be synced on QuickCoop to share Epic libraries.',
							code: 'epic_mutual_required'
						},
						403
					);
				}
			}

			const rows = await getEpicOwnedListings(deps, { userId: friendUserId });
			const games = await applyOwnerVisibility(
				deps,
				friendUserId,
				rows
					.filter((row) => !isEpicDlc(row))
					.map((row) => ({ appId: hashIdFromString(row.storeGameId), name: row.title }))
			);
			return c.json({ userId: friendUserId, games });
		}
	);
