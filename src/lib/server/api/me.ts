import { Hono } from 'hono';
import { getCookie } from 'hono/cookie';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { parseSteamCurrency, type SteamCurrency } from '$lib/domain/currency';
import { gameMatchKey } from '$lib/domain/matching';
import { sanitizePlayerSpecs } from '$lib/domain/specs';
import type { AuthUser, PlayerSystemSpecs, ProfileImageSource } from '$lib/types';
import { getLinkedAccountId } from '../db/accounts';
import { safeParse } from '../db/catalog';
import { externalAccounts, hiddenGames, user as userTable } from '../db/schema';
import type { ServerDeps } from '../deps';
import {
	parseProfileImageSource,
	readProfileImageUpload,
	removeUserProfileImage,
	setSteamProfileImage,
	uploadUserProfileImage
} from '../profile-image';
import { fetchSteamProfiles } from '../providers/steam';
import {
	EPIC_GUEST_MIGRATE_MAX_AGE_MS,
	EPIC_SESSION_COOKIE,
	STEAM_PROOF_LINK_MAX_AGE_SECONDS,
	onFailure,
	readGuestEpicSnapshot,
	readSteamProof,
	requireUser,
	zodJson,
	type ApiEnv
} from './shared';

const requireVisibilityUser = requireUser(
	'Sign in to choose which of your games count.',
	'visibility_sign_in'
);

const requireProfileImageUser = requireUser(
	'Sign in to change your profile image.',
	'profile_image_sign_in'
);

const currencyBodySchema = z.object({
	preferredCurrency: z
		.union([z.string(), z.null()])
		.refine((v) => v === null || parseSteamCurrency(v) !== null)
		.transform((v): SteamCurrency | null => (v === null ? null : parseSteamCurrency(v)))
});

const hiddenGameBodySchema = z
	.object({ name: z.string().trim().min(1).max(300) })
	.refine((data) => Boolean(gameMatchKey(data)));

function visibilityQueries(deps: ServerDeps, userId: string) {
	return [
		deps.db
			.select({ showAdult: userTable.showAdultGames })
			.from(userTable)
			.where(eq(userTable.id, userId)),
		deps.db
			.select({
				matchKey: hiddenGames.matchKey,
				name: hiddenGames.name,
				createdAt: hiddenGames.createdAt
			})
			.from(hiddenGames)
			.where(eq(hiddenGames.userId, userId))
	] as const;
}

function formatGameVisibility(
	userRows: Array<{ showAdult: boolean }>,
	hiddenRows: Array<{ matchKey: string; name: string; createdAt: number }>
) {
	return {
		showAdultGames: userRows[0]?.showAdult ?? false,
		hiddenGames: hiddenRows
			.map((row) => ({ matchKey: row.matchKey, name: row.name, hiddenAt: row.createdAt }))
			.toSorted((a, b) => a.name.localeCompare(b.name))
	};
}

export const me = new Hono<ApiEnv>()
	.get('/', async (c) => {
		const deps = c.var.deps;
		const currentUser = c.get('user');
		const accounts = {
			steamId: null as string | null,
			epicAccountId: null as string | null,
			epicDisplayName: null as string | null,
			epicLastSyncedAt: null as number | null,
			epicNeedsResync: false
		};
		let playerSpecs: PlayerSystemSpecs | null = null;
		let preferredCurrency: SteamCurrency | null = null;
		let profileImage: string | null = null;
		let profileImageSource: ProfileImageSource | null = null;

		const guestSessionId = getCookie(c, EPIC_SESSION_COOKIE);
		const [accountData, guestEpic] = await Promise.all([
			currentUser
				? (async () => {
						await deps.ready();
						return deps.db.batch([
							deps.db
								.select()
								.from(externalAccounts)
								.where(eq(externalAccounts.userId, currentUser.id)),
							deps.db.select().from(userTable).where(eq(userTable.id, currentUser.id))
						]);
					})()
				: null,
			readGuestEpicSnapshot(deps, guestSessionId)
		]);

		if (accountData) {
			const [extRows, [userRow]] = accountData;
			for (const row of extRows) {
				if (row.provider === 'steam') accounts.steamId = row.providerAccountId;
				if (row.provider === 'epic') {
					accounts.epicAccountId = row.providerAccountId;
					accounts.epicDisplayName = row.displayName ?? null;
					accounts.epicLastSyncedAt = row.lastSyncedAt ?? null;
					accounts.epicNeedsResync = row.friendsJson === null;
				}
			}
			preferredCurrency = parseSteamCurrency(userRow?.preferredCurrency);
			playerSpecs = safeParse<PlayerSystemSpecs | null>(userRow?.playerSpecsJson, null);
			profileImage = userRow?.profileImageUrl ?? null;
			profileImageSource = parseProfileImageSource(userRow?.profileImageSource);
		}

		const linkedSteamId = accounts.steamId;
		const linkedEpicId = accounts.epicAccountId;
		const proofSteamId = readSteamProof(c, STEAM_PROOF_LINK_MAX_AGE_SECONDS);

		if (!currentUser && guestEpic) {
			accounts.epicAccountId = guestEpic.accountId;
			accounts.epicDisplayName = guestEpic.displayName;
			accounts.epicLastSyncedAt = guestEpic.syncedAt;
			accounts.epicNeedsResync = !guestEpic.friendsSynced;
		}

		const guestEpicFresh =
			guestEpic && Date.now() - guestEpic.syncedAt <= EPIC_GUEST_MIGRATE_MAX_AGE_MS
				? guestEpic
				: null;

		const userPayload: AuthUser | null = currentUser
			? {
					...currentUser,
					profileImage,
					profileImageSource
				}
			: null;

		return c.json({
			user: userPayload,
			accounts,
			playerSpecs,
			preferredCurrency,
			profileImageUploadAvailable: Boolean(deps.imageStore),
			pendingGuest: {
				steamId: !linkedSteamId ? proofSteamId : null,
				epic:
					!linkedEpicId && guestEpicFresh
						? { accountId: guestEpicFresh.accountId, displayName: guestEpicFresh.displayName }
						: null
			}
		});
	})
	.patch('/specs', async (c) => {
		const userId = c.get('userId');
		if (!userId) return c.json({ saved: false }, 200);

		const specs = sanitizePlayerSpecs(await c.req.json().catch(() => null));
		if (!specs) return c.json({ error: 'Invalid specs payload' }, 400);

		const deps = c.var.deps;
		await deps.ready();
		await deps.db
			.update(userTable)
			.set({ playerSpecsJson: JSON.stringify(specs), updatedAt: new Date() })
			.where(eq(userTable.id, userId));
		return c.json({ saved: true });
	})
	.put(
		'/preferred-currency',
		requireUser('Sign in to choose a currency.', 'currency_sign_in'),
		zodJson(currencyBodySchema, {
			error: 'Choose a currency from the list.',
			code: 'currency_invalid'
		}),
		async (c) => {
			const { preferredCurrency } = c.req.valid('json');
			const deps = c.var.deps;
			await deps.ready();
			await deps.db
				.update(userTable)
				.set({ preferredCurrency, updatedAt: new Date() })
				.where(eq(userTable.id, c.get('userId')));
			return c.json({ preferredCurrency });
		}
	)
	.get('/game-visibility', requireVisibilityUser, async (c) => {
		const deps = c.var.deps;
		await deps.ready();
		const [userRows, hiddenRows] = await deps.db.batch(visibilityQueries(deps, c.get('userId')));
		return c.json(formatGameVisibility(userRows, hiddenRows));
	})
	.patch(
		'/game-visibility',
		requireVisibilityUser,
		zodJson(z.object({ showAdultGames: z.boolean() }), {
			error: 'showAdultGames must be true or false'
		}),
		async (c) => {
			const deps = c.var.deps;
			const userId = c.get('userId');
			await deps.ready();
			const [, userRows, hiddenRows] = await deps.db.batch([
				deps.db
					.update(userTable)
					.set({ showAdultGames: c.req.valid('json').showAdultGames })
					.where(eq(userTable.id, userId)),
				...visibilityQueries(deps, userId)
			]);
			return c.json(formatGameVisibility(userRows, hiddenRows));
		}
	)
	.post(
		'/hidden-games',
		requireVisibilityUser,
		zodJson(hiddenGameBodySchema, { error: 'Name the game to hide.', code: 'hide_game_name' }),
		async (c) => {
			const deps = c.var.deps;
			const userId = c.get('userId');
			const name = c.req.valid('json').name.trim();
			await deps.ready();
			const [, userRows, hiddenRows] = await deps.db.batch([
				deps.db
					.insert(hiddenGames)
					.values({ userId, matchKey: gameMatchKey({ name }), name, createdAt: Date.now() })
					.onConflictDoNothing(),
				...visibilityQueries(deps, userId)
			]);
			return c.json(formatGameVisibility(userRows, hiddenRows));
		}
	)
	.delete('/hidden-games/:matchKey', requireVisibilityUser, async (c) => {
		const deps = c.var.deps;
		const userId = c.get('userId');
		await deps.ready();
		const [, userRows, hiddenRows] = await deps.db.batch([
			deps.db
				.delete(hiddenGames)
				.where(
					and(eq(hiddenGames.userId, userId), eq(hiddenGames.matchKey, c.req.param('matchKey')))
				),
			...visibilityQueries(deps, userId)
		]);
		return c.json(formatGameVisibility(userRows, hiddenRows));
	})
	.post(
		'/profile-image',
		requireProfileImageUser,
		onFailure(502, 'profile_image_upload_failed', 'Could not save the profile image. Try again.'),
		async (c) => {
			const deps = c.var.deps;
			if (!deps.imageStore) {
				return c.json(
					{
						error: 'Image uploads are not available right now.',
						code: 'profile_image_upload_unavailable'
					},
					503
				);
			}
			const rawBytes = await readProfileImageUpload(c.req.raw);
			return c.json(await uploadUserProfileImage(deps, c.get('userId'), rawBytes));
		}
	)
	.put(
		'/profile-image/steam',
		requireProfileImageUser,
		onFailure(502, 'profile_image_steam_failed', 'Could not read your Steam avatar. Try again.'),
		async (c) => {
			const deps = c.var.deps;
			const userId = c.get('userId');
			const steamId = await getLinkedAccountId(deps, userId, 'steam');
			if (!steamId) {
				return c.json(
					{ error: 'Connect your Steam account first.', code: 'profile_image_steam_required' },
					409
				);
			}
			const [profile] = await fetchSteamProfiles(deps, [steamId]);
			if (!profile?.avatar) {
				return c.json(
					{
						error: 'Could not read your Steam avatar. Try again.',
						code: 'profile_image_steam_failed'
					},
					502
				);
			}
			return c.json(await setSteamProfileImage(deps, userId, profile.avatar));
		}
	)
	.delete(
		'/profile-image',
		requireProfileImageUser,
		onFailure(502, 'profile_image_upload_failed', 'Could not save the profile image. Try again.'),
		async (c) => {
			return c.json(await removeUserProfileImage(c.var.deps, c.get('userId')));
		}
	);
