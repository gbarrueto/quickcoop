export const CONNECTOR_STORE_URL =
	'https://chromewebstore.google.com/detail/qcoop-connector/ibmloahikjidoineflnicphldfjaaljg';

/** The extension features the app can ask for. */
export const CONNECTOR_FEATURES = ['epic', 'steam-access'] as const;
export type ConnectorFeature = (typeof CONNECTOR_FEATURES)[number];

/** What the installed extension announces: older versions only know Epic. */
export type ConnectorInfo = { version: string | null; features: string[] };

export type ConnectorSessionFailure = 'signed-out' | 'other-account' | 'failed';

type ConnectorSessionResult =
	| { ok: true; sessionKey: string }
	| { ok: false; reason: ConnectorSessionFailure };

const DETECT_TIMEOUT_MS = 800;
const SESSION_TIMEOUT_MS = 10_000;

function requestExtension<T>(
	payload: Record<string, unknown>,
	parse: (data: Record<string, unknown>) => T | undefined,
	timeoutMs: number,
	fallback: T
): Promise<T> {
	if (typeof window === 'undefined') return Promise.resolve(fallback);
	return new Promise((resolve) => {
		const finish = (value: T) => {
			clearTimeout(timer);
			window.removeEventListener('message', onMessage);
			resolve(value);
		};
		const timer = setTimeout(() => finish(fallback), timeoutMs);
		const onMessage = (event: MessageEvent) => {
			if (event.source !== window || event.origin !== window.location.origin) return;
			if (!event.data || typeof event.data !== 'object') return;
			const parsed = parse(event.data as Record<string, unknown>);
			if (parsed !== undefined) finish(parsed);
		};
		window.addEventListener('message', onMessage);
		window.postMessage(payload, window.location.origin);
	});
}

/** The installed extension, or null when it does not answer in time. */
export function detectConnector(): Promise<ConnectorInfo | null> {
	return requestExtension<ConnectorInfo | null>(
		{ type: 'epic-ext-ping' },
		(data) => {
			if (data.type !== 'epic-ext-ready') return undefined;
			return {
				version: typeof data.version === 'string' ? data.version : null,
				features: Array.isArray(data.features)
					? data.features.filter((f): f is string => typeof f === 'string')
					: ['epic']
			};
		},
		DETECT_TIMEOUT_MS,
		null
	);
}

/**
 * Asks the extension for the Steam session of `steamId` open in this browser, or for whichever
 * account is signed in when `steamId` is null.
 */
export function readSteamSessionWithConnector(
	steamId: string | null
): Promise<ConnectorSessionResult> {
	if (typeof window === 'undefined') return Promise.resolve({ ok: false, reason: 'failed' });
	const requestId = crypto.randomUUID();
	return requestExtension<ConnectorSessionResult>(
		{ type: 'qcoop-steam-session-read', requestId, steamId },
		(data) => {
			if (data.type !== 'qcoop-steam-session-result' || data.requestId !== requestId) {
				return undefined;
			}
			const result = data.result as
				| { ok?: boolean; reason?: unknown; sessionKey?: unknown }
				| undefined;
			if (result?.ok && typeof result.sessionKey === 'string' && result.sessionKey) {
				return { ok: true, sessionKey: result.sessionKey };
			}
			const reason = result?.reason;
			return {
				ok: false,
				reason: reason === 'signed-out' || reason === 'other-account' ? reason : 'failed'
			};
		},
		SESSION_TIMEOUT_MS,
		{ ok: false, reason: 'failed' }
	);
}
