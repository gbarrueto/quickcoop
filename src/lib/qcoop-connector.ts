/**
 * Talks to QCoop Connector, the browser extension in `addon/`, through `window.postMessage`. Its
 * content script (`addon/content-app.js`) answers on this page's origin only.
 */

export const CONNECTOR_STORE_URL =
	'https://chromewebstore.google.com/detail/quickcoop-epic-connector/ibmloahikjidoineflnicphldfjaaljg';

/** What the installed extension announces: older versions only know Epic. */
export type ConnectorInfo = { version: string | null; features: string[] };

/** A Steam family as the extension reads it from Steam in the player's browser. */
export type ConnectorFamily = {
	familyGroupId: string;
	name: string | null;
	memberSteamIds: string[];
	apps: Array<{
		appId: number;
		name: string | null;
		ownerSteamIds: string[];
		excludeReason: number;
	}>;
};

export type ConnectorFailure = 'signed-out' | 'other-account' | 'no-family' | 'failed';

export type ConnectorReadResult =
	| { ok: true; family: ConnectorFamily }
	| { ok: false; reason: ConnectorFailure };

const DETECT_TIMEOUT_MS = 800;
/** Opening Steam's family page in a background tab and reading it takes a few seconds. */
const READ_TIMEOUT_MS = 60_000;

function isConnectorFamily(value: unknown): value is ConnectorFamily {
	const family = value as ConnectorFamily | null;
	return (
		!!family &&
		typeof family.familyGroupId === 'string' &&
		Array.isArray(family.memberSteamIds) &&
		Array.isArray(family.apps)
	);
}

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

/**
 * Asks the extension to read the Steam family of `steamId` with the Steam session open in this
 * browser. No Steam cookie or token reaches this page: only the family's members and games.
 */
export function readSteamFamilyWithConnector(steamId: string): Promise<ConnectorReadResult> {
	if (typeof window === 'undefined') return Promise.resolve({ ok: false, reason: 'failed' });
	const requestId = crypto.randomUUID();
	return new Promise((resolve) => {
		const timer = setTimeout(() => finish({ ok: false, reason: 'failed' }), READ_TIMEOUT_MS);
		function onMessage(event: MessageEvent) {
			if (event.source !== window || event.origin !== window.location.origin) return;
			const data = event.data as {
				type?: string;
				requestId?: string;
				result?: { ok?: boolean; reason?: unknown; family?: unknown };
			} | null;
			if (data?.type !== 'qcoop-steam-family-result' || data.requestId !== requestId) return;
			const result = data.result;
			if (result?.ok && isConnectorFamily(result.family)) {
				finish({ ok: true, family: result.family });
				return;
			}
			const reason = result?.reason;
			finish({
				ok: false,
				reason:
					reason === 'signed-out' || reason === 'other-account' || reason === 'no-family'
						? reason
						: 'failed'
			});
		}
		function finish(result: ConnectorReadResult) {
			clearTimeout(timer);
			window.removeEventListener('message', onMessage);
			resolve(result);
		}
		window.addEventListener('message', onMessage);
		window.postMessage(
			{ type: 'qcoop-steam-family-read', requestId, steamId },
			window.location.origin
		);
	});
}
