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
