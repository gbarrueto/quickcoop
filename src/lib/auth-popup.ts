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
