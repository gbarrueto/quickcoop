import { clearSteamReads, steamReader } from '$lib/steam-read-cache';
import { goto } from '$app/navigation';
import { tick } from 'svelte';
import { DEFAULT_PLAYER_SPECS, sanitizePlayerSpecs } from '$lib/domain/specs';
import type { SteamCurrency } from '$lib/domain/currency';
import { browser } from '$app/environment';
import type { InferResponseType } from 'hono/client';
import { api, unwrap, type PendingGuestConnections } from '$lib/api-client';
import { errorMessage, translateApiError } from '$lib/api-errors';
import { getAuthClient } from '$lib/auth-client';
import { clearLocalState, loadLocalState, saveLocalState } from '$lib/domain/local-state';
import { OptimisticTracker, type OptimisticOp, type ReadToken } from '$lib/domain/optimistic';
import * as m from '$lib/paraglide/messages.js';
import { libraryPersistence, queryClient, queryKeys } from '$lib/query-client.svelte';
import { persistenceOwner } from '$lib/query-persistence';
import type { AuthUser, ImportedGame, PlayerSystemSpecs } from '$lib/types';

export type GlobalDialog = 'auth' | 'epic' | 'import' | 'family' | 'steam-access' | 'specs';

type SessionOptimisticEntries = {
	currency: SteamCurrency | null;
	name: string;
	specs: PlayerSystemSpecs | null;
};

class SessionStore {
	user = $state<AuthUser | null>(null);
	steamId = $state<string | null>(null);
	epicAccountId = $state<string | null>(null);
	epicDisplayName = $state<string | null>(null);
	epicLastSyncedAt = $state<number | null>(null);
	epicNeedsResync = $state(false);
	hasGamePass = $state(false);
	importedGames = $state<ImportedGame[]>([]);
	playerSpecs = $state<PlayerSystemSpecs | null>(null);
	friendSpecs = $state<Record<string, PlayerSystemSpecs>>({});
	/** The currency the signed-in player sees Steam prices in, or null when not chosen. */
	preferredCurrency = $state<SteamCurrency | null>(null);
	/** Whether the server is configured to store uploaded profile images. */
	profileImageUploadAvailable = $state(false);
	preferredCurrencyError = $state<string | null>(null);
	displayNameError = $state<string | null>(null);
	specsError = $state<string | null>(null);
	localReady = $state(false);
	hydrated = $state(false);
	/** Whether the server answered who is signed in; false while it could not be reached. */
	serverAnswered = $state(false);
	/** The dialog currently shown from the root layout, or null when none is open. */
	activeDialog = $state<GlobalDialog | null>(null);

	/** The tab the account dialog opens on. */
	authTab = $state<'signin' | 'signup'>('signin');

	private hydratePromise: Promise<void> | null = null;
	private saveSpecsTimer: ReturnType<typeof setTimeout> | null = null;
	private logoutCleanups: Array<() => void> = [];
	private userChangeCleanups: Array<() => void> = [];
	private steamChangeCleanups: Array<() => void> = [];
	private pendingGuest: PendingGuestConnections | null = null;
	private activeOwner: string | null = null;
	private optimistic = new OptimisticTracker<SessionOptimisticEntries>();
	private confirmedCurrency: SteamCurrency | null = null;
	private confirmedDisplayName: string | null = null;
	private confirmedSpecs: PlayerSystemSpecs | null = null;

	constructor() {
		this.registerLogoutCleanup(() => {
			void libraryPersistence.clearAll('guest');
		});
		if (browser) {
			this.initLocal();
		}
	}

	private initLocal(): void {
		if (this.localReady) return;
		const local = loadLocalState();
		this.steamId = local.steamId;
		this.epicAccountId = local.epicAccountId;
		this.hasGamePass = local.hasGamePass;
		this.importedGames = local.importedGames;
		this.playerSpecs = local.playerSpecs;
		this.localReady = true;
	}

	get canBeginMatching(): boolean {
		return Boolean(
			this.steamId || this.epicAccountId || this.hasGamePass || this.importedGames.length > 0
		);
	}

	registerLogoutCleanup(fn: () => void): void {
		this.logoutCleanups.push(fn);
	}

	openAuth(tab: 'signin' | 'signup' = 'signin'): void {
		this.authTab = tab;
		this.activeDialog = 'auth';
	}

	/** Runs `fn` on sign-out, account deletion, or when the signed-in user changes. */
	registerUserChangeCleanup(fn: () => void): void {
		this.userChangeCleanups.push(fn);
	}

	/** Runs `fn` whenever the linked Steam account id changes. */
	registerSteamChangeCleanup(fn: () => void): void {
		this.steamChangeCleanups.push(fn);
	}

	private resetUserState(): void {
		if (this.saveSpecsTimer) {
			clearTimeout(this.saveSpecsTimer);
			this.saveSpecsTimer = null;
		}
		this.optimistic.reset();
		this.preferredCurrencyError = null;
		this.displayNameError = null;
		this.specsError = null;
		for (const cleanup of this.userChangeCleanups) {
			cleanup();
		}
	}

	hydrate(): Promise<void> {
		if (this.hydratePromise) {
			return this.hydratePromise;
		}
		this.hydratePromise = this.runHydrate().finally(() => {
			this.hydratePromise = null;
		});
		return this.hydratePromise;
	}

	private applyMe(
		me: InferResponseType<typeof api.me.$get, 200>,
		read: ReadToken<keyof SessionOptimisticEntries>
	): void {
		const prevUserId = this.user?.id ?? null;
		const nextUserId = me.user?.id ?? null;
		const prevSteamId = this.steamId;
		const nextOwner = persistenceOwner(nextUserId);
		const ownerChanged = this.activeOwner !== null && this.activeOwner !== nextOwner;
		const userChanged = prevUserId !== nextUserId;

		if (ownerChanged || (prevUserId !== null && userChanged)) {
			this.resetUserState();
			this.confirmedCurrency = null;
			this.confirmedDisplayName = null;
			this.confirmedSpecs = null;
		}

		if (!me.user) {
			this.user = null;
			this.confirmedDisplayName = null;
			this.confirmedCurrency = null;
			this.preferredCurrency = null;
			this.confirmedSpecs = null;
		} else {
			const fresh = ownerChanged || userChanged;
			if (fresh || this.optimistic.canApplyRead(read, 'name')) {
				this.user = me.user;
				this.confirmedDisplayName = me.user.name;
			} else {
				this.user = this.user ? { ...me.user, name: this.user.name } : me.user;
			}

			if (fresh || this.optimistic.canApplyRead(read, 'currency')) {
				this.confirmedCurrency = me.preferredCurrency;
				this.preferredCurrency = me.preferredCurrency;
			}

			const specs = sanitizePlayerSpecs(me.playerSpecs);
			if (fresh || this.optimistic.canApplyRead(read, 'specs')) {
				if (specs) {
					this.playerSpecs = specs;
				} else if (prevUserId !== null && userChanged) {
					this.playerSpecs = null;
				}
				this.confirmedSpecs = specs ?? this.playerSpecs;
			}
		}

		this.profileImageUploadAvailable = me.profileImageUploadAvailable;
		this.serverAnswered = true;
		// Server is the source of truth for Epic synced snapshots.
		this.epicAccountId = me.accounts.epicAccountId;
		this.epicDisplayName = me.accounts.epicDisplayName ?? null;
		this.epicLastSyncedAt = me.accounts.epicLastSyncedAt ?? null;
		this.epicNeedsResync = Boolean(me.accounts.epicNeedsResync);
		if (me.user) {
			this.steamId = me.accounts.steamId;
			if (prevSteamId !== this.steamId) {
				for (const cleanup of this.steamChangeCleanups) cleanup();
			}
		}

		saveLocalState({
			steamId: this.steamId,
			epicAccountId: this.epicAccountId,
			playerSpecs: this.playerSpecs
		});

		if (ownerChanged) {
			queryClient.clear();
		} else if (me.user && prevSteamId && prevSteamId !== this.steamId) {
			queryClient.removeQueries({ queryKey: queryKeys.steamLibrary(prevSteamId), exact: true });
		}

		this.activeOwner = nextOwner;
		void libraryPersistence.setOwner(nextOwner);
	}

	private async runHydrate(): Promise<void> {
		this.initLocal();
		const read = this.optimistic.beginRead();

		try {
			this.applyMe(await unwrap(api.me.$get()), read);
		} catch {
			// Offline or initial cold load — local state still works
		} finally {
			this.hydrated = true;
		}
	}

	setSteamId(id: string | null): void {
		const prev = this.steamId;
		this.steamId = id;
		saveLocalState({ steamId: id });
		if (prev !== id) {
			for (const cleanup of this.steamChangeCleanups) cleanup();
		}
		if (prev && prev !== id) {
			void libraryPersistence.clearScope('steam');
		}
		// After the flush, queries keyed by the old account are disabled and are not fetched again.
		void tick().then(() => queryClient.invalidateQueries({ queryKey: ['steam'] }));
	}

	private clearEpicState(): void {
		this.epicAccountId = null;
		this.epicDisplayName = null;
		this.epicLastSyncedAt = null;
		this.epicNeedsResync = false;
	}

	/** Forgets the guest's store accounts locally and reloads the session from the server. */
	private async resetGuestAndHydrate(): Promise<void> {
		saveLocalState({ steamId: null, epicAccountId: null });
		void queryClient.invalidateQueries({ queryKey: ['steam'] });
		void queryClient.invalidateQueries({ queryKey: ['epic'] });
		await this.hydrate();
	}

	setEpicSync(info: {
		accountId: string;
		displayName: string | null;
		lastSyncedAt: number;
		friendsSynced?: boolean;
	}): void {
		this.epicAccountId = info.accountId;
		this.epicDisplayName = info.displayName;
		this.epicLastSyncedAt = info.lastSyncedAt;
		this.epicNeedsResync = info.friendsSynced === false;
		saveLocalState({ epicAccountId: info.accountId });
		void queryClient.invalidateQueries({ queryKey: ['epic'] });
	}

	toggleGamePass(): void {
		this.hasGamePass = !this.hasGamePass;
		saveLocalState({ hasGamePass: this.hasGamePass });
		if (!this.hasGamePass) {
			void libraryPersistence.clearScope('gamepass');
		}
	}

	setImportedGames(games: ImportedGame[]): void {
		this.importedGames = games;
		saveLocalState({ importedGames: games });
	}

	getSpecs(participantId: string): PlayerSystemSpecs {
		if (participantId === 'self') return this.playerSpecs ?? DEFAULT_PLAYER_SPECS;
		return this.friendSpecs[participantId] ?? DEFAULT_PLAYER_SPECS;
	}

	setSpecs(participantId: string, specs: PlayerSystemSpecs): void {
		const cleanSpecs = sanitizePlayerSpecs(specs);
		if (!cleanSpecs) return;
		if (participantId === 'self') this.setPlayerSpecs(cleanSpecs);
		else this.friendSpecs[participantId] = cleanSpecs;
	}

	/** Saves the player's specs optimistically; rolls back and sets `specsError` if persistence fails. */
	setPlayerSpecs(specs: PlayerSystemSpecs): void {
		const snapshot = { ...specs };
		this.playerSpecs = snapshot;
		this.specsError = null;
		saveLocalState({ playerSpecs: snapshot });
		if (this.saveSpecsTimer) {
			clearTimeout(this.saveSpecsTimer);
			this.saveSpecsTimer = null;
		}
		const userId = this.user?.id;
		if (!userId) return;

		const op = this.optimistic.begin('specs', snapshot);
		this.saveSpecsTimer = setTimeout(() => {
			this.saveSpecsTimer = null;
			if (this.user?.id !== userId) return;
			void this.savePlayerSpecs(userId, op);
		}, 400);
	}

	private async savePlayerSpecs(
		userId: string,
		op: OptimisticOp<'specs', PlayerSystemSpecs | null>
	): Promise<void> {
		try {
			const res = await this.optimistic.send(op, () =>
				unwrap(
					api.me.specs.$patch(
						{},
						{
							init: {
								headers: { 'Content-Type': 'application/json' },
								body: JSON.stringify(op.value)
							}
						}
					)
				)
			);
			// The endpoint returns 200 `{ saved: false }` when the session expired.
			if (!res.saved) throw new Error(m.store_err_save_setting());
			if (this.user?.id !== userId) return;
			const outcome = this.optimistic.commit(op, op.value);
			if (!outcome.applied) return;
			this.confirmedSpecs = outcome.value;
			if (outcome.settled) {
				this.playerSpecs = this.confirmedSpecs;
				saveLocalState({ playerSpecs: this.confirmedSpecs });
			}
		} catch (err: unknown) {
			if (this.user?.id !== userId) return;
			if (!this.optimistic.rollback(op)) return;
			this.playerSpecs = this.confirmedSpecs;
			saveLocalState({ playerSpecs: this.confirmedSpecs });
			this.specsError = errorMessage(err, m.store_err_save_setting());
		}
	}

	/** Saves the preferred currency optimistically; rolls back and sets `preferredCurrencyError` on failure. */
	async setPreferredCurrency(currency: SteamCurrency | null): Promise<boolean> {
		const userId = this.user?.id;
		if (!userId) return false;
		this.preferredCurrencyError = null;
		if (currency === this.preferredCurrency && !this.optimistic.hasPending('currency')) {
			return true;
		}
		const op = this.optimistic.begin('currency', currency);
		this.preferredCurrency = currency;
		try {
			const saved = await this.optimistic.send(op, () =>
				unwrap(api.me['preferred-currency'].$put({ json: { preferredCurrency: currency } }))
			);
			if (this.user?.id !== userId) return false;
			const outcome = this.optimistic.commit(op, saved.preferredCurrency);
			if (outcome.applied) {
				this.confirmedCurrency = outcome.value;
				if (outcome.settled) this.preferredCurrency = this.confirmedCurrency;
			}
			return true;
		} catch (err: unknown) {
			if (this.user?.id !== userId) return false;
			if (!this.optimistic.rollback(op)) return false;
			this.preferredCurrency = this.confirmedCurrency;
			this.preferredCurrencyError = errorMessage(err, m.account_currency_error());
			return false;
		}
	}

	/** Saves the display name optimistically; rolls back and sets `displayNameError` on failure. */
	async updateDisplayName(name: string): Promise<boolean> {
		const user = this.user;
		const trimmed = name.trim();
		if (!user || !trimmed) return false;
		this.displayNameError = null;
		if (trimmed === user.name && !this.optimistic.hasPending('name')) {
			return true;
		}
		const userId = user.id;
		const op = this.optimistic.begin('name', trimmed);
		this.user = { ...user, name: trimmed };
		try {
			const { error } = await this.optimistic.send(op, () =>
				getAuthClient().updateUser({ name: trimmed })
			);
			if (error) {
				throw new Error(
					translateApiError(error.code, error.message ?? m.account_name_save_error())
				);
			}
			if (this.user?.id !== userId) return false;
			const outcome = this.optimistic.commit(op, trimmed);
			if (outcome.applied) {
				this.confirmedDisplayName = outcome.value;
				if (outcome.settled && this.user) {
					this.user = { ...this.user, name: this.confirmedDisplayName };
				}
			}
			return true;
		} catch (err: unknown) {
			if (this.user?.id !== userId) return false;
			if (!this.optimistic.rollback(op)) return false;
			if (this.user && this.confirmedDisplayName !== null) {
				this.user = { ...this.user, name: this.confirmedDisplayName };
			}
			this.displayNameError = errorMessage(err, m.account_name_save_error());
			return false;
		}
	}

	/** Uploads a new profile image and updates `user` on success. */
	async uploadProfileImage(file: File): Promise<void> {
		const userId = this.user?.id;
		const formData = new FormData();
		formData.set('file', file);
		const saved = await unwrap(api.me['profile-image'].$post({}, { init: { body: formData } }));
		if (this.user && this.user.id === userId) {
			this.user = {
				...this.user,
				profileImage: saved.profileImage,
				profileImageSource: saved.profileImageSource
			};
		}
	}

	/** Uses the linked Steam account's avatar as the profile image and updates `user` on success. */
	async useSteamProfileImage(): Promise<void> {
		const userId = this.user?.id;
		const saved = await unwrap(api.me['profile-image'].steam.$put());
		if (this.user && this.user.id === userId) {
			this.user = {
				...this.user,
				profileImage: saved.profileImage,
				profileImageSource: saved.profileImageSource
			};
		}
	}

	/** Clears the profile image back to initials and updates `user` on success. */
	async removeProfileImage(): Promise<void> {
		const userId = this.user?.id;
		const saved = await unwrap(api.me['profile-image'].$delete());
		if (this.user && this.user.id === userId) {
			this.user = {
				...this.user,
				profileImage: saved.profileImage,
				profileImageSource: saved.profileImageSource
			};
		}
	}

	async disconnectSteam(): Promise<void> {
		const prevSteamId = this.steamId;
		const reader = steamReader(this.user?.id ?? null, prevSteamId);
		try {
			await unwrap(api.steam.disconnect.$post());
			if (this.user?.profileImageSource === 'steam') {
				this.user = { ...this.user, profileImage: null, profileImageSource: null };
			}
		} finally {
			if (reader) await clearSteamReads(reader);
			this.setSteamId(null);
			await libraryPersistence.clearScope('steam');
			// Removing a query still on screen would fetch it again, so its view lets go of it first.
			await tick();
			queryClient.removeQueries({ queryKey: ['me', 'steam-access'] });
			if (prevSteamId) {
				queryClient.removeQueries({ queryKey: queryKeys.steamLibrary(prevSteamId), exact: true });
			}
		}
	}

	async disconnectEpic(): Promise<void> {
		const prevEpicId = this.epicAccountId;
		try {
			await unwrap(api.epic.auth.disconnect.$post());
		} finally {
			this.clearEpicState();
			saveLocalState({ epicAccountId: null });
			await libraryPersistence.clearScope('epic');
			await tick();
			if (prevEpicId) {
				queryClient.removeQueries({ queryKey: ['epic', 'library', prevEpicId], exact: true });
			}
			void queryClient.invalidateQueries({ queryKey: ['epic'] });
		}
	}

	private clearClientSession(): void {
		this.resetUserState();
		this.confirmedCurrency = null;
		this.confirmedDisplayName = null;
		this.confirmedSpecs = null;
		this.user = null;
		this.steamId = null;
		this.clearEpicState();
		this.hasGamePass = false;
		this.importedGames = [];
		this.playerSpecs = null;
		this.friendSpecs = {};
		this.preferredCurrency = null;
		this.pendingGuest = null;
		this.activeOwner = 'guest';
		clearLocalState();
		void clearSteamReads();
		for (const cleanup of this.logoutCleanups) {
			cleanup();
		}
		queryClient.clear();
	}

	async logout(): Promise<void> {
		await getAuthClient().signOut();
		await goto('/');
		this.clearClientSession();
	}

	async deleteAccount(password: string): Promise<void> {
		const { error } = await getAuthClient().deleteUser({ password });
		if (error) {
			throw new Error(translateApiError(error.code, error.message || m.account_delete_error()));
		}
		await unwrap(api.auth['discard-guest'].$post()).catch(() => {});
		await goto('/');
		this.clearClientSession();
	}

	async onAuthSuccess(): Promise<PendingGuestConnections | null> {
		const read = this.optimistic.beginRead();
		const me = await unwrap(api.me.$get());
		const rawPending = me.pendingGuest;
		const pendingSteam =
			rawPending?.steamId && rawPending.steamId !== me.accounts.steamId ? rawPending.steamId : null;
		const pendingEpic =
			rawPending?.epic && rawPending.epic.accountId !== me.accounts.epicAccountId
				? rawPending.epic
				: null;

		if (pendingSteam || pendingEpic) {
			if (this.user?.id !== me.user?.id) {
				this.resetUserState();
			}
			this.user = me.user;
			this.profileImageUploadAvailable = me.profileImageUploadAvailable;
			this.confirmedDisplayName = me.user?.name ?? null;
			this.confirmedCurrency = me.user ? me.preferredCurrency : null;
			this.preferredCurrency = this.confirmedCurrency;
			this.pendingGuest = { steamId: pendingSteam, epic: pendingEpic };
			void libraryPersistence.setOwner(null);
			return this.pendingGuest;
		}

		this.pendingGuest = null;
		this.initLocal();
		this.applyMe(me, read);
		this.hydrated = true;
		return null;
	}

	async confirmGuestLink(choices: {
		linkSteam: boolean;
		linkEpic: boolean;
	}): Promise<{ errors: string[] }> {
		const pending = this.pendingGuest;
		const errors: string[] = [];
		const link = (run: Promise<unknown>, fallback: string) =>
			run
				.then(() => {})
				.catch((err: unknown) => {
					errors.push(errorMessage(err, fallback));
				});

		const tasks: Array<Promise<void>> = [];
		if (choices.linkSteam && pending?.steamId) {
			tasks.push(
				link(
					unwrap(api.steam.link.$post({ json: { steamId: pending.steamId } })),
					m.store_err_link_steam()
				)
			);
		}
		if (choices.linkEpic && pending?.epic) {
			tasks.push(link(unwrap(api.epic.auth.migrate.$post()), m.store_err_link_epic()));
		}

		await Promise.all(tasks);

		if (errors.length === 0) {
			const hasUnselected =
				Boolean(pending?.steamId && !choices.linkSteam) ||
				Boolean(pending?.epic && !choices.linkEpic);
			if (hasUnselected) {
				await unwrap(api.auth['discard-guest'].$post()).catch(() => {});
			}
			this.pendingGuest = null;
		}

		await this.resetGuestAndHydrate();
		return { errors };
	}

	async skipGuestLink(): Promise<void> {
		this.steamId = null;
		this.clearEpicState();
		await this.confirmGuestLink({ linkSteam: false, linkEpic: false });
	}
}

export const sessionStore = new SessionStore();
