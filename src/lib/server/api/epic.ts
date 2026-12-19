import { Hono, type Context } from 'hono';
import { getCookie, setCookie } from 'hono/cookie';
import { z } from 'zod';
import { randomUUID } from 'node:crypto';
import type { GameCard } from '$lib/types';
import { hashIdFromString } from '$lib/domain/matching';
import {
	getCachedListings,
	getUserLibraryByProvider,
	replaceUserGamesByProvider
} from '../db/catalog';
import { DuplicateAccountLinkError } from '../db/external-accounts';
import { applyOwnerVisibility } from '../db/game-visibility';
import { deleteCache, setCache } from '../db/kv-cache';
import {
	assertEpicAccountAvailable,
	deleteEpicAccount,
	getEpicAccountSnapshot,
	saveEpicSnapshot,
	type EpicFriend
} from '../db/epic-accounts';
import {
	countPendingEpicPublicEnrichment,
	isEpicDlc,
	loadEpicGamesFromSnapshot,
	persistEpicBasicListings
} from '../providers/epic';
import {
	fetchEpicCatalogBulkForSync,
	fetchEpicFriends,
	fetchEpicLibraryRecords
} from '../providers/epic-account';
import {
	buildEpicLoginUrl,
	EpicAuthCodeError,
	exchangeEpicAuthCode,
	revokeEpicAccessToken,
	type EpicTokenResponse
} from '../providers/epic-auth';
import {
	EPIC_GUEST_MIGRATE_MAX_AGE_MS,
	EPIC_GUEST_SNAPSHOT_TTL,
	EPIC_SESSION_COOKIE,
	clearGuestEpicSnapshot,
	findQcoopUsersByAccount,
	ndjsonLibraryStream,
	readGuestEpicSnapshot,
	stripRequirementsRawText,
	type ApiEnv,
	type EpicGuestSnapshot
} from './shared';

const EPIC_LIBRARY_MAX_NEW = 35;

type ResolvedEpicCaller =
	| {
			kind: 'user';
			userId: string;
			accountId: string;
			displayName: string | null;
			friends: EpicFriend[];
			friendsSynced: boolean;
			lastSyncedAt: number | null;
	  }
	| {
			kind: 'guest';
			sessionId: string;
			accountId: string;
			displayName: string | null;
			storeGameIds: string[];
			friends: EpicFriend[];
			friendsSynced: boolean;
			lastSyncedAt: number;
	  };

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
	if (!sessionId) return null;
	const guest = await readGuestEpicSnapshot(deps, sessionId);
	if (!guest) return null;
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

const epicSyncSchema = z.object({
	authorizationCode: z
		.string()
		.trim()
		.regex(/^[a-f0-9]{16,64}$/i, 'Invalid Epic authorization code format')
});

async function handleEpicSync(c: Context<ApiEnv>) {
	const deps = c.var.deps;
	const contentType = c.req.header('content-type') ?? '';
	if (!contentType.toLowerCase().includes('application/json')) {
		return c.json({ error: 'Content-Type must be application/json' }, 415);
	}

	const parsed = epicSyncSchema.safeParse(await c.req.json().catch(() => null));
	if (!parsed.success) {
		return c.json(
			{ error: 'Missing or invalid authorizationCode', code: 'epic_code_invalid' },
			400
		);
	}

	try {
		const tokens: EpicTokenResponse = await exchangeEpicAuthCode(
			deps,
			parsed.data.authorizationCode
		);
		const userId = c.get('userId');

		// Every read that needs the token happens here, before the revoke and any database write.
		let libraryResult: Awaited<ReturnType<typeof fetchEpicLibraryRecords>>;
		let friendsResult: { ok: true; friends: EpicFriend[] } | { ok: false; friends: EpicFriend[] };
		let prefetchedBulk: Awaited<ReturnType<typeof fetchEpicCatalogBulkForSync>>;

		try {
			if (userId) {
				await assertEpicAccountAvailable(deps, userId, tokens.account_id);
			}

			[libraryResult, friendsResult] = await Promise.all([
				fetchEpicLibraryRecords(deps, tokens.access_token),
				fetchEpicFriends(deps, tokens.access_token, tokens.account_id)
					.then((friends) => ({ ok: true as const, friends }))
					.catch((err) => {
						console.error(
							'[api/epic/sync] friends fetch failed (library preserved):',
							err instanceof Error ? err.message : 'unknown error'
						);
						return { ok: false as const, friends: [] as EpicFriend[] };
					})
			]);

			prefetchedBulk = await fetchEpicCatalogBulkForSync(
				deps,
				tokens.access_token,
				libraryResult.records
			);
		} finally {
			await revokeEpicAccessToken(deps, tokens.access_token);
		}

		const { storeGameIds, listingIds, gamesCount } = await persistEpicBasicListings(
			deps,
			libraryResult.records,
			prefetchedBulk
		);
		const syncedAt = Date.now();

		if (userId) {
			const saved = await saveEpicSnapshot(deps, userId, {
				accountId: tokens.account_id,
				displayName: tokens.displayName ?? null,
				friends: friendsResult.friends,
				friendsSynced: friendsResult.ok,
				syncedAt
			});
			await replaceUserGamesByProvider(
				deps,
				userId,
				'epic',
				listingIds.map((listingId) => ({ listingId })),
				{ preserveExistingOnTruncated: libraryResult.truncated }
			);
			await clearGuestEpicSnapshot(c);

			return c.json({
				success: true,
				accountId: saved.accountId,
				displayName: saved.displayName,
				gamesCount,
				friendsCount: saved.friends?.length ?? 0,
				friendsSynced: friendsResult.ok,
				lastSyncedAt: syncedAt
			});
		}

		// Guest visitor: preserve existing guest friends if friends fetch failed for same account
		const prevSessionId = getCookie(c, EPIC_SESSION_COOKIE);
		const prevGuest = await readGuestEpicSnapshot(deps, prevSessionId);
		const sameGuestAccount = prevGuest?.accountId === tokens.account_id;
		const finalFriends = friendsResult.ok
			? friendsResult.friends
			: sameGuestAccount
				? (prevGuest?.friends ?? [])
				: [];
		const finalFriendsSynced =
			friendsResult.ok || Boolean(sameGuestAccount && prevGuest?.friendsSynced);

		if (prevSessionId) {
			await deleteCache(deps, `epic:snapshot:${prevSessionId}`);
		}

		const sessionId = randomUUID();
		await setCache<EpicGuestSnapshot>(
			deps,
			`epic:snapshot:${sessionId}`,
			{
				accountId: tokens.account_id,
				displayName:
					tokens.displayName ?? (sameGuestAccount ? (prevGuest?.displayName ?? null) : null),
				storeGameIds,
				friends: finalFriends,
				friendsSynced: finalFriendsSynced,
				syncedAt
			},
			EPIC_GUEST_SNAPSHOT_TTL,
			{ skipL1: true }
		);

		setCookie(c, EPIC_SESSION_COOKIE, sessionId, {
			httpOnly: true,
			secure: process.env.NODE_ENV === 'production',
			sameSite: 'Lax',
			path: '/',
			maxAge: EPIC_GUEST_SNAPSHOT_TTL
		});

		return c.json({
			success: true,
			accountId: tokens.account_id,
			displayName: tokens.displayName ?? null,
			gamesCount,
			friendsCount: finalFriends.length,
			friendsSynced: friendsResult.ok,
			lastSyncedAt: syncedAt
		});
	} catch (err) {
		if (err instanceof EpicAuthCodeError) {
			return c.json({ error: err.message, code: 'epic_code_rejected' }, 400);
		}
		if (err instanceof DuplicateAccountLinkError) {
			return c.json({ error: err.message, code: err.code, params: err.params }, 409);
		}
		console.error(
			'[api/epic/sync] failed:',
			err instanceof Error ? `${err.name}: ${err.message}` : 'unknown error'
		);
		return c.json({ error: 'Failed to sync Epic Games account', code: 'epic_sync_failed' }, 500);
	}
}

export const epic = new Hono<ApiEnv>();

epic.get('/auth/login', (c) => c.redirect(buildEpicLoginUrl()));

epic.post('/sync', (c) => handleEpicSync(c));

epic.post('/auth/migrate', async (c) => {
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

	try {
		await saveEpicSnapshot(deps, userId, {
			accountId: stored.accountId,
			displayName: stored.displayName,
			friends: stored.friends,
			friendsSynced: stored.friendsSynced,
			syncedAt: stored.syncedAt
		});

		const cached =
			stored.storeGameIds.length > 0
				? await getCachedListings(deps, 'epic', stored.storeGameIds)
				: new Map();
		const listingIds = stored.storeGameIds
			.map((id) => cached.get(id)?.listingId)
			.filter((id): id is string => Boolean(id));
		await replaceUserGamesByProvider(
			deps,
			userId,
			'epic',
			listingIds.map((listingId) => ({ listingId }))
		);

		await clearGuestEpicSnapshot(c);
		return c.json({
			migrated: true,
			accountId: stored.accountId,
			lastSyncedAt: stored.syncedAt
		});
	} catch (err) {
		if (err instanceof DuplicateAccountLinkError) {
			return c.json({ error: err.message, code: err.code, params: err.params }, 409);
		}
		console.error(
			'[api/epic/migrate] failed:',
			err instanceof Error ? `${err.name}: ${err.message}` : 'unknown error'
		);
		return c.json(
			{ error: 'Failed to migrate Epic Games snapshot', code: 'epic_migrate_failed' },
			500
		);
	}
});

epic.post('/auth/disconnect', async (c) => {
	const deps = c.var.deps;
	const userId = c.get('userId');
	if (userId) {
		await deleteEpicAccount(deps, userId);
	}
	await clearGuestEpicSnapshot(c);
	return c.json({ success: true });
});

epic.get('/library', async (c) => {
	const deps = c.var.deps;
	const wantsStream = c.req.query('stream') === '1';

	try {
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
				: (await getUserLibraryByProvider(deps, caller.userId, 'epic')).map(
						(row) => row.storeGameId
					);

		const cachedMap = await getCachedListings(deps, 'epic', storeGameIds);
		const pendingCount = countPendingEpicPublicEnrichment(storeGameIds, cachedMap);

		const buildPayload = async () => {
			const games = await loadEpicGamesFromSnapshot(deps, storeGameIds, {
				maxEnrich: EPIC_LIBRARY_MAX_NEW,
				cachedMap
			});
			const leanGames = (
				await applyOwnerVisibility(deps, caller.kind === 'user' ? caller.userId : null, games)
			).map(stripRequirementsRawText);
			return {
				accountId: caller.accountId,
				synced: true,
				lastSyncedAt: caller.lastSyncedAt,
				gamesCount: leanGames.length,
				games: leanGames
			};
		};

		if (wantsStream && pendingCount > 0) {
			return ndjsonLibraryStream(
				{
					newGames: pendingCount,
					batchSize: Math.min(pendingCount, EPIC_LIBRARY_MAX_NEW)
				},
				buildPayload,
				'Failed to load Epic library',
				'epic_library_failed'
			);
		}

		return c.json(await buildPayload());
	} catch (err) {
		console.error('[api/epic/library] failed:', err);
		return c.json({ error: 'Failed to load Epic library', code: 'epic_library_failed' }, 502);
	}
});

epic.get('/friends', async (c) => {
	const deps = c.var.deps;
	try {
		const caller = await resolveCallerEpicSnapshot(c);
		if (!caller) {
			return c.json({
				accountId: null,
				synced: false,
				friendsSynced: false,
				lastSyncedAt: null,
				friends: [] as Array<
					EpicFriend & { qcoopUserId: string | null; qcoopUsername: string | null }
				>
			});
		}

		const friends = caller.friends;
		const qcoopByEpicId = await findQcoopUsersByAccount(
			deps,
			'epic',
			friends.map((f) => f.accountId)
		);

		return c.json({
			accountId: caller.accountId,
			synced: true,
			friendsSynced: caller.friendsSynced,
			lastSyncedAt: caller.lastSyncedAt,
			friends: friends.map((f) => ({
				...f,
				qcoopUserId: qcoopByEpicId.get(f.accountId)?.userId ?? null,
				qcoopUsername: qcoopByEpicId.get(f.accountId)?.username ?? null
			}))
		});
	} catch (err) {
		console.error('[api/epic/friends] failed:', err);
		return c.json({ error: 'Failed to load Epic friends', code: 'epic_friends_failed' }, 502);
	}
});

epic.get('/friend-library/:userId', async (c) => {
	const deps = c.var.deps;
	const friendUserId = c.req.param('userId')?.trim();
	if (!friendUserId) return c.json({ error: 'userId is required' }, 400);

	try {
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
		if (!target) {
			return c.json({ error: 'Forbidden', code: 'forbidden' }, 403);
		}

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

		const rows = await getUserLibraryByProvider(deps, friendUserId, 'epic');
		const games = await applyOwnerVisibility(
			deps,
			friendUserId,
			rows
				.filter((row) => !isEpicDlc(row))
				.map((row) => ({
					appId: hashIdFromString(row.storeGameId),
					name: row.title
				}))
		);

		return c.json({ userId: friendUserId, games });
	} catch (err) {
		console.error('[api/epic/friend-library] failed:', err);
		return c.json(
			{ error: 'Failed to load friend Epic library', code: 'epic_friend_library_failed' },
			502
		);
	}
});
