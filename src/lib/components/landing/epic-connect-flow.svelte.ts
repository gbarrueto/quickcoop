import { apiClient } from '$lib/api-client';
import { openAuthPopup, type AuthPopup } from '$lib/auth-popup';
import { sessionStore } from '$lib/stores/session.svelte';

/** Sends an Epic authorization code to QuickCoop and returns what to tell the player. */
type SubmitCode = (authorizationCode: string) => Promise<string>;

/** Syncs the player's main Epic account. */
const syncMainAccount: SubmitCode = async (code) => {
	const res = await apiClient.epicSync(code);
	sessionStore.setEpicSync({
		accountId: res.accountId,
		displayName: res.displayName,
		lastSyncedAt: res.lastSyncedAt,
		friendsSynced: res.friendsSynced
	});
	return res.friendsSynced
		? `Synced ${res.gamesCount} games and ${res.friendsCount} friends.`
		: `Synced ${res.gamesCount} games. Epic friends could not be fetched right now — you can re-sync later.`;
};

/**
 * State of an Epic sign-in dialog: the login popup, the browser extension that captures the
 * authorization code, the manual code fallback and the server sync. By default it syncs the main
 * Epic account; a second account passes its own `submit` and is never shown as connected.
 *
 * Every async step carries a sequence number; a step whose number is no longer current (the
 * dialog was reset or closed meanwhile) does not write its result.
 */
export class EpicConnectFlow {
	/** The QCoop extension answered the ping and will hand the code over by `postMessage`. */
	extensionAvailable = $state(false);
	isWaiting = $state(false);
	isSyncingServer = $state(false);
	resyncing = $state(false);
	popupClosed = $state(false);
	manualFallback = $state(false);
	retryNotice = $state<string | null>(null);
	syncNotice = $state<string | null>(null);
	authCode = $state('');
	error = $state<string | null>(null);
	disconnecting = $state(false);

	#popup: AuthPopup | null = null;
	#codeReceived = false;
	#flowSeq = 0;
	readonly #isOpen: () => boolean;
	readonly #submit: SubmitCode;
	readonly #connected: () => boolean;

	constructor(
		isOpen: () => boolean,
		options: { submit?: SubmitCode; connected?: () => boolean } = {}
	) {
		this.#isOpen = isOpen;
		this.#submit = options.submit ?? syncMainAccount;
		this.#connected = options.connected ?? (() => Boolean(sessionStore.epicAccountId));
	}

	/** True while the user is connecting or re-syncing; false shows the synced account. */
	get inSyncFlow(): boolean {
		return !this.#connected() || this.resyncing;
	}

	get showCodeInput(): boolean {
		return (
			this.inSyncFlow && ((this.popupClosed && !this.extensionAvailable) || this.manualFallback)
		);
	}

	reset = () => {
		this.#flowSeq += 1;
		this.error = null;
		this.retryNotice = null;
		this.syncNotice = null;
		this.isWaiting = false;
		this.isSyncingServer = false;
		this.resyncing = false;
		this.popupClosed = false;
		this.manualFallback = false;
		this.authCode = '';
		this.#codeReceived = false;
		this.#popup?.close();
	};

	submitAuthCode = async (rawCode: string) => {
		const trimmed = rawCode.trim();
		if (!trimmed) {
			this.error = 'Authorization code cannot be empty.';
			return;
		}

		const reqSeq = ++this.#flowSeq;
		this.error = null;
		this.retryNotice = null;
		this.syncNotice = null;
		this.isWaiting = true;
		this.isSyncingServer = true;
		try {
			const notice = await this.#submit(trimmed);
			if (reqSeq === this.#flowSeq) {
				this.resyncing = false;
				this.popupClosed = false;
				this.manualFallback = false;
				this.authCode = '';
				this.syncNotice = notice;
			}
		} catch (err) {
			if (!this.#isOpen() || reqSeq !== this.#flowSeq) return;
			this.error = err instanceof Error ? err.message : 'Epic sync failed.';
		} finally {
			if (reqSeq === this.#flowSeq) {
				this.isWaiting = false;
				this.isSyncingServer = false;
			}
		}
	};

	startPopupAuth = () => {
		this.error = null;
		this.retryNotice = null;
		this.syncNotice = null;
		this.isWaiting = true;
		this.isSyncingServer = false;
		this.popupClosed = false;
		this.manualFallback = false;
		this.#codeReceived = false;

		this.#popup?.stop();
		this.#popup = openAuthPopup('/api/epic/auth/login', 'epic-oauth-popup', () => {
			if (this.#codeReceived) return;
			this.isWaiting = false;
			if (this.extensionAvailable) {
				this.popupClosed = false;
				this.retryNotice =
					'The popup closed before the code was captured. Try again or enter the authorization code manually.';
			} else {
				this.popupClosed = true;
			}
		});
		if (!this.#popup) {
			this.isWaiting = false;
			this.error = 'Popup blocked. Please allow popups and try again.';
		}
	};

	startResync = () => {
		this.resyncing = true;
		this.startPopupAuth();
	};

	useManualCode = () => {
		this.retryNotice = null;
		this.manualFallback = true;
	};

	disconnect = async () => {
		this.error = null;
		this.disconnecting = true;
		try {
			await sessionStore.disconnectEpic();
			this.reset();
		} catch (err) {
			this.error = err instanceof Error ? err.message : 'Failed to remove Epic data.';
		} finally {
			this.disconnecting = false;
		}
	};

	#handleMessage = (event: MessageEvent) => {
		if (event.origin !== window.location.origin) return;
		const data = event.data as { type?: string; code?: string } | null;
		if (!data || typeof data !== 'object') return;

		if (data.type === 'epic-ext-ready') {
			this.extensionAvailable = true;
			return;
		}

		if (data.type === 'epic-auth-code' && data.code) {
			if (!this.#isOpen() || !this.isWaiting || this.#codeReceived) return;
			this.#codeReceived = true;
			this.#popup?.close();
			this.popupClosed = false;
			void this.submitAuthCode(data.code);
		}
	};

	/** Listens for the extension and pings it; returns the cleanup for `onMount`. */
	listen(): () => void {
		window.addEventListener('message', this.#handleMessage);
		window.postMessage({ type: 'epic-ext-ping' }, window.location.origin);
		return () => {
			window.removeEventListener('message', this.#handleMessage);
			this.#popup?.stop();
		};
	}
}
