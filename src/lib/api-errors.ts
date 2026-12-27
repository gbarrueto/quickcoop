import * as m from '$lib/paraglide/messages.js';

export type ErrorParams = Record<string, string | number>;

const STATIC_ERROR_MESSAGES: Record<string, () => string> = {
	// Generic / transport
	forbidden: m.api_err_forbidden,
	not_found: m.api_err_not_found,
	sign_in_required: m.api_err_sign_in_required,
	TOO_MANY_REQUESTS: m.api_err_too_many_requests,

	// Better Auth
	INVALID_EMAIL_OR_PASSWORD: m.api_err_auth_invalid_credentials,
	USER_ALREADY_EXISTS: m.api_err_auth_email_exists,
	USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL: m.api_err_auth_email_exists,
	PASSWORD_TOO_SHORT: m.api_err_auth_password_too_short,
	PASSWORD_TOO_LONG: m.api_err_auth_password_too_long,
	INVALID_EMAIL: m.api_err_auth_invalid_email,
	INVALID_PASSWORD: m.api_err_auth_invalid_credentials,
	USER_NOT_FOUND: m.api_err_auth_user_not_found,

	// Account / preferences
	currency_sign_in: m.api_err_currency_sign_in,
	currency_invalid: m.api_err_currency_invalid,
	visibility_sign_in: m.api_err_visibility_sign_in,
	hide_game_name: m.api_err_hide_game_name,

	// Steam
	steam_openid_failed: m.api_err_steam_openid_failed,
	steam_sign_in_failed: m.api_err_steam_sign_in_failed,
	steam_link_again: m.api_err_steam_link_again,
	steam_already_linked: m.api_err_steam_already_linked,
	steam_connect_first: m.api_err_steam_connect_first,
	steam_not_friend: m.api_err_steam_not_friend,
	steam_library_failed: m.api_err_steam_library_failed,
	steam_friends_failed: m.api_err_steam_friends_failed,
	steam_reqs_not_found: m.api_err_steam_reqs_not_found,
	steam_reqs_failed: m.api_err_steam_reqs_failed,
	steam_search_failed: m.api_err_steam_search_failed,

	// Steam access
	access_sign_in: m.api_err_access_sign_in,
	access_connect_steam: m.api_err_access_connect_steam,
	access_other_account: m.api_err_access_other_account,
	access_use_account_page: m.api_err_access_use_account_page,
	access_paste_key: m.api_err_access_paste_key,
	access_invalid_session: m.api_err_access_invalid_session,
	access_unconfirmed: m.api_err_access_unconfirmed,
	steam_session_rejected: m.api_err_session_rejected,
	access_session_expired: m.api_err_session_expired,
	steam_token_no_games: m.api_err_token_no_games,
	access_read_failed: m.api_err_access_read_failed,

	// Steam family
	family_sign_in: m.api_err_family_sign_in,
	family_steam_required: m.api_err_family_steam_required,
	family_setup_first: m.api_err_family_setup_first,
	family_invalid_members: m.api_err_family_invalid_members,
	family_lookup_failed: m.api_err_family_lookup_failed,

	// Secondary accounts
	second_sign_in: m.api_err_second_sign_in,
	second_steam_unconfirmed: m.api_err_second_steam_unconfirmed,
	second_steam_add_failed: m.api_err_second_steam_add_failed,
	second_epic_add_failed: m.api_err_second_epic_add_failed,

	// Epic
	epic_code_invalid: m.api_err_epic_code_invalid,
	epic_code_rejected: m.api_err_epic_code_rejected,
	epic_sync_failed: m.api_err_epic_sync_failed,
	epic_guest_expired: m.api_err_epic_guest_expired,
	epic_migrate_failed: m.api_err_epic_migrate_failed,
	epic_library_failed: m.api_err_epic_library_failed,
	epic_friends_failed: m.api_err_epic_friends_failed,
	epic_sync_first: m.api_err_epic_sync_first,
	epic_mutual_required: m.api_err_epic_mutual_required,
	epic_friend_library_failed: m.api_err_epic_friend_library_failed,

	// Catalog & friend merging
	gamepass_failed: m.api_err_gamepass_failed,
	trending_failed: m.api_err_trending_failed,
	merge_self: m.api_err_merge_self,
	merge_different_users: m.api_err_merge_different_users,
	merge_already_linked: m.api_err_merge_already_linked
};

const MESSAGE_CATALOG = m as unknown as Record<string, (() => string) | undefined>;

const OPTIONAL_ERROR_MESSAGE_KEYS: Record<string, string> = {
	profile_image_sign_in: 'api_err_profile_image_sign_in',
	profile_image_upload_unavailable: 'api_err_profile_image_upload_unavailable',
	profile_image_missing: 'api_err_profile_image_missing',
	profile_image_too_large: 'api_err_profile_image_too_large',
	profile_image_invalid_type: 'api_err_profile_image_invalid_type',
	profile_image_animated: 'api_err_profile_image_animated',
	profile_image_too_large_dimensions: 'api_err_profile_image_too_large_dimensions',
	profile_image_invalid: 'api_err_profile_image_invalid',
	profile_image_upload_failed: 'api_err_profile_image_upload_failed',
	profile_image_steam_required: 'api_err_profile_image_steam_required',
	profile_image_steam_failed: 'api_err_profile_image_steam_failed'
};

/** Translates a structured API, auth, or domain error code into the active locale. */
export function translateErrorCode(code: string | undefined, params?: ErrorParams): string | null {
	if (!code) return null;

	const staticMessage = STATIC_ERROR_MESSAGES[code];
	if (staticMessage) return staticMessage();

	const optionalKey = OPTIONAL_ERROR_MESSAGE_KEYS[code];
	const optionalFn = optionalKey ? MESSAGE_CATALOG[optionalKey] : undefined;
	if (typeof optionalFn === 'function') return optionalFn();

	const store = typeof params?.store === 'string' && params.store ? params.store : null;
	const max = typeof params?.max === 'number' ? params.max : null;
	const paramMessages: Record<string, () => string | null> = {
		account_duplicate_other: () => (store ? m.api_err_account_duplicate_other({ store }) : null),
		account_duplicate_own_second: () =>
			store ? m.api_err_account_duplicate_own_second({ store }) : null,
		second_main_account: () => (store ? m.api_err_second_main_account({ store }) : null),
		second_taken: () => (store ? m.api_err_second_taken({ store }) : null),
		second_limit: () => (store && max !== null ? m.api_err_second_limit({ store, max }) : null),
		family_max_members: () => (max !== null ? m.api_err_family_max_members({ max }) : null)
	};
	return paramMessages[code]?.() ?? null;
}

/** Returns the localized message for `code`, or `fallback` when the code is missing or unknown. */
export function translateApiError(
	code: string | undefined,
	fallback: string,
	params?: ErrorParams
): string {
	return translateErrorCode(code, params) ?? fallback;
}

/** Returns `err.message` when non-empty, or `fallback`. */
export function errorMessage(err: unknown, fallback: string): string {
	return err instanceof Error && err.message ? err.message : fallback;
}
