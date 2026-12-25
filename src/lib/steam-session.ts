import { ApiError, type SteamAccessCredential } from '$lib/api-client';
import { errorMessage } from '$lib/api-errors';
import * as m from '$lib/paraglide/messages.js';
import { readSteamSessionWithConnector, type ConnectorSessionFailure } from '$lib/qcoop-connector';

export const STEAM_STORE_URL = 'https://store.steampowered.com/';

/** Where a read takes the Steam session from: pasted by the player, or QCoop Connector. */
export type SteamReadInput = SteamAccessCredential | 'connector';

const CONNECTOR_FAILURES: Record<ConnectorSessionFailure, () => string> = {
	'signed-out': m.store_connector_signed_out,
	'other-account': m.store_connector_other_account,
	failed: m.store_connector_failed
};

/** Messages for read errors about the Steam session QCoop Connector found, by API error code. */
const CONNECTOR_READ_ERRORS: Record<string, () => string> = {
	steam_session_rejected: m.store_connector_session_rejected,
	access_session_expired: m.store_connector_session_expired,
	steam_token_no_games: m.store_connector_no_games,
	access_unconfirmed: m.store_connector_unconfirmed
};

/** The Steam account a session would link, shown to the player before it is linked. */
export type SteamAccountToConfirm = {
	steamId: string;
	name: string;
	avatar: string | null;
	credential: SteamAccessCredential;
};

/**
 * The session to read `steamId` with, or whichever account QCoop Connector finds signed in when
 * it is null.
 */
export async function steamCredential(
	input: SteamReadInput,
	steamId: string | null
): Promise<
	{ ok: true; credential: SteamAccessCredential } | { ok: false; reason: ConnectorSessionFailure }
> {
	if (input !== 'connector') return { ok: true, credential: input };
	const session = await readSteamSessionWithConnector(steamId);
	return session.ok ? { ok: true, credential: { sessionKey: session.sessionKey } } : session;
}

export function connectorFailureMessage(reason: ConnectorSessionFailure): string {
	return CONNECTOR_FAILURES[reason]();
}

/** The message for a failed read, worded for the session's source. */
export function steamReadErrorMessage(input: SteamReadInput, err: unknown): string {
	const connectorError =
		input === 'connector' && err instanceof ApiError && err.code
			? CONNECTOR_READ_ERRORS[err.code]
			: undefined;
	return connectorError?.() ?? errorMessage(err, m.store_err_access_read());
}
