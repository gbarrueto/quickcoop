import { getLocale } from '$lib/paraglide/runtime.js';

/** Formats a Unix timestamp in milliseconds as a localized short date. */
export function formatShortDate(ms: number, withYear = true): string {
	return new Intl.DateTimeFormat(getLocale(), {
		day: 'numeric',
		month: 'short',
		...(withYear ? { year: 'numeric' } : {})
	}).format(ms);
}
