/**
 * Talks to QCoop Connector, the browser extension in `addon/`, through `window.postMessage`. Its
 * content script (`addon/content-app.js`) answers on this page's origin only.
 */

export const CONNECTOR_STORE_URL =
	'https://chromewebstore.google.com/detail/quickcoop-epic-connector/ibmloahikjidoineflnicphldfjaaljg';

/** What the installed extension announces: older versions only know Epic. */
export type ConnectorInfo = { version: string | null; features: string[] };

const DETECT_TIMEOUT_MS = 800;
const SESSION_TIMEOUT_MS = 10_000;

/** The installed extension, or null when it does not answer in time. */
export function detectConnector(timeoutMs = DETECT_TIMEOUT_MS): Promise<ConnectorInfo | null> {
	if (typeof window === 'undefined') return Promise.resolve(null);
	return new Promise((resolve) => {
		const timer = setTimeout(() => finish(null), timeoutMs);
		function onMessage(event: MessageEvent) {
			if (event.source !== window || event.origin !== window.location.origin) return;
			const data = event.data as { type?: string; version?: unknown; features?: unknown } | null;
			if (data?.type !== 'epic-ext-ready') return;
			finish({
				version: typeof data.version === 'string' ? data.version : null,
				features: Array.isArray(data.features)
					? data.features.filter((f): f is string => typeof f === 'string')
					: ['epic']
			});
		}
		function finish(info: ConnectorInfo | null) {
			clearTimeout(timer);
			window.removeEventListener('message', onMessage);
			resolve(info);
		}
		window.addEventListener('message', onMessage);
		window.postMessage({ type: 'epic-ext-ping' }, window.location.origin);
	});
}

export type ConnectorSessionFailure = 'signed-out' | 'other-account' | 'failed';

export type ConnectorSessionResult =
	| { ok: true; sessionKey: string }
	| { ok: false; reason: ConnectorSessionFailure };

/**
 * Asks the extension for the Steam session of `steamId` open in this browser, or for whichever
 * account is signed in when `steamId` is null, for one read of the account through QuickCoop.
 */
export function readSteamSessionWithConnector(
	steamId: string | null
): Promise<ConnectorSessionResult> {
	if (typeof window === 'undefined') return Promise.resolve({ ok: false, reason: 'failed' });
	const requestId = crypto.randomUUID();
	return new Promise((resolve) => {
		const timer = setTimeout(() => finish({ ok: false, reason: 'failed' }), SESSION_TIMEOUT_MS);
		function onMessage(event: MessageEvent) {
			if (event.source !== window || event.origin !== window.location.origin) return;
			const data = event.data as {
				type?: string;
				requestId?: string;
				result?: { ok?: boolean; reason?: unknown; sessionKey?: unknown };
			} | null;
			if (data?.type !== 'qcoop-steam-session-result' || data.requestId !== requestId) return;
			const result = data.result;
			if (result?.ok && typeof result.sessionKey === 'string' && result.sessionKey) {
				finish({ ok: true, sessionKey: result.sessionKey });
				return;
			}
			const reason = result?.reason;
			finish({
				ok: false,
				reason: reason === 'signed-out' || reason === 'other-account' ? reason : 'failed'
			});
		}
		function finish(result: ConnectorSessionResult) {
			clearTimeout(timer);
			window.removeEventListener('message', onMessage);
			resolve(result);
		}
		window.addEventListener('message', onMessage);
		window.postMessage(
			{ type: 'qcoop-steam-session-read', requestId, steamId },
			window.location.origin
		);
	});
}
