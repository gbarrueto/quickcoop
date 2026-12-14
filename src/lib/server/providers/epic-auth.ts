import type { ServerDeps } from '../deps';
const EPIC_TOKEN_URL =
	'https://account-public-service-prod03.ol.epicgames.com/account/api/oauth/token';

const EPIC_SESSION_KILL_BASE =
	'https://account-public-service-prod03.ol.epicgames.com/account/api/oauth/sessions/kill';

const DEFAULT_EPIC_CLIENT_ID = '34a02cf8f4414e29b15921876da36f9a';

const DEFAULT_EPIC_CLIENT_SECRET = 'daafbccc737745039dffe53d94fc76cf';

export const EPIC_USER_AGENT =
	'UELauncher/14.6.2-24614850+++Portal+Release-Live Windows/10.0.19041.1.256.64bit';

export const FETCH_TIMEOUT_MS = 10_000;

const REVOKE_TIMEOUT_MS = 5_000;

export class EpicAuthCodeError extends Error {
	constructor(
		message = 'Authorization code is invalid, expired, or already used. Please try again.'
	) {
		super(message);
		this.name = 'EpicAuthCodeError';
	}
}

export type EpicTokenResponse = {
	access_token: string;
	refresh_token?: string;
	expires_in?: number;
	expires_at?: string;
	account_id: string;
	displayName?: string;
};

function getEpicClientId(): string {
	return process.env.EPIC_CLIENT_ID?.trim() || DEFAULT_EPIC_CLIENT_ID;
}

/** Epic's sign-in page, which ends on a JSON page with the authorization code for our client. */
export function buildEpicLoginUrl(): string {
	const redirect = `https://www.epicgames.com/id/api/redirect?clientId=${getEpicClientId()}&responseType=code`;
	return `https://www.epicgames.com/id/login?redirect_uri=${encodeURIComponent(redirect)}`;
}

function getEpicBasicAuth(): string {
	const clientId = getEpicClientId();
	const clientSecret = process.env.EPIC_CLIENT_SECRET?.trim() || DEFAULT_EPIC_CLIENT_SECRET;
	return `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`;
}

export async function exchangeEpicAuthCode(
	deps: ServerDeps,
	code: string
): Promise<EpicTokenResponse> {
	const body = new URLSearchParams({
		grant_type: 'authorization_code',
		code: code.trim(),
		token_type: 'eg1'
	});

	const res = await deps.fetch(EPIC_TOKEN_URL, {
		method: 'POST',
		headers: {
			Authorization: getEpicBasicAuth(),
			'Content-Type': 'application/x-www-form-urlencoded',
			'User-Agent': EPIC_USER_AGENT
		},
		body: body.toString(),
		signal: AbortSignal.timeout(FETCH_TIMEOUT_MS)
	});

	if (!res.ok) {
		const text = await res.text().catch(() => '');
		console.error(`[epic] auth code exchange failed (${res.status}):`, text.slice(0, 500));
		if (res.status === 400 || res.status === 401) {
			throw new EpicAuthCodeError();
		}
		throw new Error(`Epic auth code exchange failed (${res.status})`);
	}

	return (await res.json()) as EpicTokenResponse;
}

/**
 * Actively kills the single transient Epic OAuth session token after sync
 * completes (without touching the user's own Epic Games Launcher sessions).
 * Never throws so revocation errors cannot mask sync results.
 */
export async function revokeEpicAccessToken(deps: ServerDeps, accessToken: string): Promise<void> {
	if (!accessToken) return;
	try {
		const res = await deps.fetch(`${EPIC_SESSION_KILL_BASE}/${encodeURIComponent(accessToken)}`, {
			method: 'DELETE',
			headers: {
				Authorization: `Bearer ${accessToken}`,
				'User-Agent': EPIC_USER_AGENT
			},
			signal: AbortSignal.timeout(REVOKE_TIMEOUT_MS)
		});
		if (!res.ok && res.status !== 204) {
			console.warn(`[epic] session kill returned status ${res.status}`);
		}
	} catch (err) {
		console.warn(
			'[epic] session kill failed:',
			err instanceof Error ? err.message : 'unknown error'
		);
	}
}
