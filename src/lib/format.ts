import * as m from '$lib/paraglide/messages.js';
import { getLocale } from '$lib/paraglide/runtime.js';

/** Formats a Unix timestamp in milliseconds as a localized short date. */
export function formatShortDate(ms: number): string {
	return new Intl.DateTimeFormat(getLocale(), {
		day: 'numeric',
		month: 'short',
		year: 'numeric'
	}).format(ms);
}

/** Formats a Unix timestamp in milliseconds as a localized day and short month, with the year only when it is not the current one. */
export function formatDayMonth(ms: number): string {
	const sameYear = new Date(ms).getFullYear() === new Date().getFullYear();
	return new Intl.DateTimeFormat(getLocale(), {
		day: 'numeric',
		month: 'short',
		...(sameYear ? {} : { year: 'numeric' })
	}).format(ms);
}

/** Formats a Unix timestamp in milliseconds as a localized date with the time of day. */
export function formatDateTime(ms: number): string {
	return new Intl.DateTimeFormat(getLocale(), { dateStyle: 'medium', timeStyle: 'short' }).format(
		ms
	);
}

/** "1 game" or "N games". */
export function formatGameCount(count: number): string {
	return count === 1 ? m.access_games_one() : m.access_games_many({ count });
}

/** How many games a store read found and when, in the one format every store row uses. */
export function formatGamesUpdated(count: number, ms: number): string {
	return m.account_games_updated({ games: formatGameCount(count), time: formatDateTime(ms) });
}
