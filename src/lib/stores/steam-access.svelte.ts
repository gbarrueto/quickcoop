import { untrack } from 'svelte';
import {
	apiClient,
	type SteamAccessCredential,
	type SteamAccessReadResponse,
	type SteamAccessSummary
} from '$lib/api-client';
import {
	clearSteamReads,
	saveSteamRead,
	savedSteamRead,
	steamAccountReader,
	steamReader,
	type SavedSteamRead
} from '$lib/steam-read-cache';
import { readSteamSessionWithConnector, type ConnectorSessionFailure } from '$lib/qcoop-connector';
import { familyStore } from '$lib/stores/family.svelte';
import { friendsStore } from '$lib/stores/friends.svelte';
import { libraryStore } from '$lib/stores/library.svelte';
import { sessionStore } from '$lib/stores/session.svelte';

const CONNECTOR_FAILURES: Record<ConnectorSessionFailure, string> = {
	'signed-out': 'Sign in to the Steam store in this browser, then try again.',
	'other-account':
		'This browser is signed in to another Steam account. Sign in with the one you connected to QuickCoop.',
	failed: 'QCoop Connector could not read your Steam session. Try again.'
};

/**
 * The player's last read of their own Steam account, and the reads they start. A signed-in
 * player's read is kept by the server; without a QuickCoop account it stays in this browser.
 */
class SteamAccessStore {
	access = $state<SteamAccessSummary | null>(null);
	/** The linked Steam account's name and avatar, read from Steam on each load. */
	profile = $state<{ name: string; avatar: string | null } | null>(null);
	loading = $state(false);
	reading = $state(false);
	error = $state<string | null>(null);
	/** What the last read found about the Steam family, until the next read. */
	lastFamilyRead = $state<SteamAccessReadResponse['familyRead'] | null>(null);
	/** How many friends' games the last read saved in this browser, until the next read. */
	lastFriendsRead = $state<number | null>(null);

	private loadedFor: string | null = null;
	/** Bumped to drop answers that a sign-out or a newer load replaced. */
	private seq = 0;

	constructor() {
		sessionStore.registerLogoutCleanup(() => {
			this.reset();
			// What a read saved in this browser stays only while its reader is signed in.
			void clearSteamReads();
		});
	}

	reset(): void {
		this.seq += 1;
		this.access = null;
		this.profile = null;
		this.loading = false;
		this.reading = false;
		this.error = null;
		this.lastFamilyRead = null;
		this.lastFriendsRead = null;
		this.loadedFor = null;
	}

	/** Players with Steam have a saved read to load: on the server when signed in, else here. */
	private ownerKey = $derived(
		sessionStore.steamId
			? sessionStore.user
				? `${sessionStore.user.id}:${sessionStore.steamId}`
				: steamAccountReader(sessionStore.steamId)
			: null
	);

	/** Without a QuickCoop account, what a read finds stays in this browser only. */
	inBrowser = $derived(sessionStore.user === null);

	/**
	 * A signed-in player can give access, and without Steam linked the read links it. Without a
	 * QuickCoop account, the player needs Steam connected in this browser.
	 */
	canGiveAccess = $derived(sessionStore.user !== null || sessionStore.steamId !== null);

	/**
	 * Loads the saved read when the signed-in account changes. Call it inside a page's `$effect`;
	 * it reads what should make it run again.
	 */
	followSession(): void {
		const ownerKey = this.ownerKey;
		untrack(() => {
			if (ownerKey !== this.loadedFor) void this.load(ownerKey);
		});
	}

	private async load(ownerKey: string | null): Promise<void> {
		this.reset();
		this.loadedFor = ownerKey;
		if (!ownerKey) return;
		const seq = this.seq;
		this.loading = true;
		try {
			if (!sessionStore.user) {
				const steamId = sessionStore.steamId;
				const saved = steamId ? await savedSteamRead(steamAccountReader(steamId)) : null;
				if (seq === this.seq && steamId && saved) this.access = browserSummary(steamId, saved);
				return;
			}
			const { access, profile } = await apiClient.steamAccess();
			if (seq !== this.seq) return;
			this.access = access;
			this.profile = profile;
		} catch (err: unknown) {
			if (seq === this.seq) this.error = messageOf(err, 'Could not load your Steam access.');
		} finally {
			if (seq === this.seq) this.loading = false;
		}
	}

	private async loadProfile(): Promise<void> {
		const seq = this.seq;
		try {
			const { profile } = await apiClient.steamAccess();
			if (seq === this.seq) this.profile = profile;
		} catch {
			// The row falls back to "Connected" without a name.
		}
	}

	/** Reads the own games, friends and, with a session key, the Steam family. */
	async read(credential: SteamAccessCredential): Promise<boolean> {
		if (!sessionStore.user) return this.readInBrowser(credential);
		return this.run(async () => {
			const res = await apiClient.readSteamAccess(credential);
			if (res.linked) {
				sessionStore.setSteamId(res.steamId);
				// The read belongs to the account just linked: followSession must not reload it.
				this.loadedFor = this.ownerKey;
				void this.loadProfile();
			}
			this.access = res.access;
			this.lastFamilyRead = res.familyRead;
			if (res.familyRead !== 'unavailable') familyStore.applyOwn(res.family);
			this.lastFriendsRead = await this.saveFriendsRead(res);
			// The read is saved: the libraries reload behind the confirmation.
			void libraryStore.loadAll(true);
			void friendsStore.reloadSteamLibraries();
		}, 'Could not read your Steam account.');
	}

	/**
	 * Keeps the friends' games of a read in this browser; a read without the friend list keeps the
	 * ones saved before. Null when this browser could not keep them.
	 */
	private async saveFriendsRead(res: SteamAccessReadResponse): Promise<number | null> {
		const reader = steamReader(sessionStore.user?.id ?? null, null);
		if (!reader || res.friendLibraries === null) return null;
		try {
			await saveSteamRead(reader, {
				games: null,
				friends: null,
				friendLibraries: res.friendLibraries
			});
			return res.friendLibraries.length;
		} catch {
			return null;
		}
	}

	/** Reads the own games and friends of a player without a QuickCoop account, for this browser. */
	private async readInBrowser(credential: SteamAccessCredential): Promise<boolean> {
		return this.run(async () => {
			const res = await apiClient.readSteamAccessInBrowser(credential);
			const readAt = Date.now();
			const read = {
				games: res.games,
				friends: res.friends,
				friendLibraries: res.friendLibraries ?? []
			};
			try {
				await saveSteamRead(steamAccountReader(res.steamId), read, readAt);
			} catch {
				throw new Error('This browser does not keep site data, so the read could not be saved.');
			}
			this.access = browserSummary(res.steamId, {
				readAt,
				games: read.games,
				friends: read.friends
			});
			this.lastFriendsRead = res.friendLibraries ? res.friendLibraries.length : null;
			void libraryStore.loadAll(true);
			void friendsStore.reloadSteamLibraries();
		}, 'Could not read your Steam account.');
	}

	/** Reads the account with the Steam session QCoop Connector finds in this browser. */
	async readWithConnector(): Promise<boolean> {
		const session = await readSteamSessionWithConnector(sessionStore.steamId);
		if (!session.ok) {
			this.error = CONNECTOR_FAILURES[session.reason];
			return false;
		}
		return this.read({ sessionKey: session.sessionKey });
	}

	/** Forgets the saved games and friends, here and in this browser; Steam itself is not changed. */
	async remove(): Promise<boolean> {
		return this.run(async () => {
			if (sessionStore.user) await apiClient.deleteSteamAccess();
			this.access = null;
			this.lastFamilyRead = null;
			this.lastFriendsRead = null;
			const reader = steamReader(sessionStore.user?.id ?? null, sessionStore.steamId);
			if (reader) await clearSteamReads(reader);
			await libraryStore.loadAll(true);
			void friendsStore.reloadSteamLibraries();
		}, 'Could not remove your saved Steam games.');
	}

	private async run(task: () => Promise<void>, fallback: string): Promise<boolean> {
		const seq = this.seq;
		this.reading = true;
		this.error = null;
		try {
			await task();
			return true;
		} catch (err: unknown) {
			if (seq === this.seq) this.error = messageOf(err, fallback);
			return false;
		} finally {
			if (seq === this.seq) this.reading = false;
		}
	}
}

/** The summary of a read saved in this browser, shaped like the one the server keeps. */
function browserSummary(
	steamId: string,
	saved: Pick<SavedSteamRead, 'readAt' | 'games' | 'friends'>
): SteamAccessSummary {
	return {
		steamId,
		gameCount: saved.games?.length ?? 0,
		friendCount: saved.friends ? saved.friends.length : null,
		syncedAt: saved.readAt
	};
}

function messageOf(err: unknown, fallback: string): string {
	return err instanceof Error && err.message ? err.message : fallback;
}

export const steamAccessStore = new SteamAccessStore();
