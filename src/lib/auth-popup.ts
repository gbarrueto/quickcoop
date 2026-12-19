import { translateApiError, type ErrorParams } from '$lib/api-errors';
import * as m from '$lib/paraglide/messages.js';

/** Same-origin channel a sign-in popup also answers on, for when it lost the link to its opener. */
export const AUTH_POPUP_CHANNEL = 'qcoop-auth-popup';

/**
 * Calls `onMessage` with each answer of a sign-in popup, from the opener link or the channel.
 * The popup sends both, so the handler must ignore an answer it already handled.
 * Returns the cleanup.
 */
export function listenForPopupAnswers(onMessage: (data: unknown) => void): () => void {
	const onWindowMessage = (event: MessageEvent) => {
		if (event.origin === window.location.origin) onMessage(event.data);
	};
	window.addEventListener('message', onWindowMessage);
	const channel =
		typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(AUTH_POPUP_CHANNEL);
	channel?.addEventListener('message', (event: MessageEvent) => onMessage(event.data));
	return () => {
		window.removeEventListener('message', onWindowMessage);
		channel?.close();
	};
}

export type AuthPopup = {
	/** Stop watching the window without closing it. */
	stop(): void;
	/** Stop watching and close the window if it is still open. */
	close(): void;
};

/**
 * Open a sign-in window and call `onClosed` once if the user closes it.
 * Returns null when the browser blocks the window.
 */
export function openAuthPopup(url: string, name: string, onClosed: () => void): AuthPopup | null {
	const popup = window.open(url, name, 'width=560,height=680');
	if (!popup) return null;

	let timer: ReturnType<typeof setInterval> | null = setInterval(() => {
		if (!popup.closed) return;
		stop();
		onClosed();
	}, 400);

	function stop() {
		if (timer) clearInterval(timer);
		timer = null;
	}

	return {
		stop,
		close() {
			stop();
			if (!popup.closed) popup.close();
		}
	};
}

export type PopupMessage = {
	type?: string;
	error?: string;
	code?: string;
	params?: ErrorParams;
	[key: string]: unknown;
};

export type AuthPopupResult<T> = { ok: true; value: T } | { ok: false; error: string | null };

export type RunningAuthPopup<T> = {
	done: Promise<AuthPopupResult<T>>;
	/** Stop waiting; with `closePopup`, also close the window. */
	cancel(closePopup?: boolean): void;
};

/**
 * Opens an auth popup, accepts the first matching answer from opener or BroadcastChannel,
 * and cleans up on answer, close, or `cancel()`.
 */
export function runAuthPopup<T>(
	url: string,
	name: string,
	parse: (msg: PopupMessage) => { ok: true; value: T } | { ok: false; fallback: string } | null
): RunningAuthPopup<T> {
	let settled = false;
	let stopListening: (() => void) | null = null;
	let popup: AuthPopup | null = null;
	let resolveDone!: (result: AuthPopupResult<T>) => void;

	const finish = (result: AuthPopupResult<T>, closePopup = false) => {
		if (settled) return;
		settled = true;
		stopListening?.();
		if (closePopup) popup?.close();
		else popup?.stop();
		resolveDone(result);
	};

	const done = new Promise<AuthPopupResult<T>>((resolve) => {
		resolveDone = resolve;
		stopListening = listenForPopupAnswers((data) => {
			if (!data || typeof data !== 'object') return;
			const msg = data as PopupMessage;
			const parsed = parse(msg);
			if (!parsed) return;
			if (parsed.ok) {
				finish({ ok: true, value: parsed.value }, true);
			} else {
				finish(
					{
						ok: false,
						error: translateApiError(msg.code, msg.error || parsed.fallback, msg.params)
					},
					true
				);
			}
		});
		popup = openAuthPopup(url, name, () => finish({ ok: false, error: null }));
		if (!popup) finish({ ok: false, error: m.steam_popup_blocked() });
	});

	return {
		done,
		cancel: (closePopup = false) => finish({ ok: false, error: null }, closePopup)
	};
}
