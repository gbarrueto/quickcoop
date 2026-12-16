import { untrack } from 'svelte';
import {
	apiClient,
	type SteamAccessCredential,
	type SteamAccessReadResponse,
	type SteamAccessSummary
} from '$lib/api-client';
import { readSteamSessionWithConnector, type ConnectorSessionFailure } from '$lib/qcoop-connector';
import { familyStore } from '$lib/stores/family.svelte';
import { libraryStore } from '$lib/stores/library.svelte';
import { sessionStore } from '$lib/stores/session.svelte';

const CONNECTOR_FAILURES: Record<ConnectorSessionFailure, string> = {
	'signed-out': 'Sign in to the Steam store in this browser, then try again.',
	'other-account':
		'This browser is signed in to another Steam account. Sign in with the one linked to QuickCoop.',
	failed: 'QCoop Connector could not read your Steam session. Try again.'
};

/**
 * The signed-in player's last read of their own Steam account, and the reads they start.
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

	private loadedFor: string | null = null;
	/** Bumped to drop answers that a sign-out or a newer load replaced. */
	private seq = 0;

	constructor() {
		sessionStore.registerLogoutCleanup(() => this.reset());
	}

	reset(): void {
		this.seq += 1;
		this.access = null;
		this.profile = null;
		this.loading = false;
		this.reading = false;
		this.error = null;
		this.lastFamilyRead = null;
		this.loadedFor = null;
	}

	/** Only signed-in players with Steam can give access. */
	private ownerKey = $derived(
		sessionStore.user && sessionStore.steamId
			? `${sessionStore.user.id}:${sessionStore.steamId}`
			: null
	);

	canGiveAccess = $derived(this.ownerKey !== null);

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

	/** Reads the own games, friends and, with a session key, the Steam family. */
	async read(credential: SteamAccessCredential): Promise<boolean> {
		return this.run(async () => {
			const res = await apiClient.readSteamAccess(credential);
			this.access = res.access;
			this.lastFamilyRead = res.familyRead;
			if (res.familyRead !== 'unavailable') familyStore.applyOwn(res.family);
			await libraryStore.loadAll(true);
		}, 'Could not read your Steam account.');
	}

	/** Reads the account with the Steam session QCoop Connector finds in this browser. */
	async readWithConnector(): Promise<boolean> {
		const steamId = sessionStore.steamId;
		if (!steamId) return false;
		const session = await readSteamSessionWithConnector(steamId);
		if (!session.ok) {
			this.error = CONNECTOR_FAILURES[session.reason];
			return false;
		}
		return this.read({ sessionKey: session.sessionKey });
	}

	/** Forgets the saved games and friends; Steam itself is not changed. */
	async remove(): Promise<boolean> {
		return this.run(async () => {
			await apiClient.deleteSteamAccess();
			this.access = null;
			this.lastFamilyRead = null;
			await libraryStore.loadAll(true);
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

function messageOf(err: unknown, fallback: string): string {
	return err instanceof Error && err.message ? err.message : fallback;
}

export const steamAccessStore = new SteamAccessStore();
