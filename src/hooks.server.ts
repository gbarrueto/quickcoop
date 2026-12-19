import type { Handle } from '@sveltejs/kit';
import { building } from '$app/environment';
import { baseLocale } from '$lib/paraglide/runtime.js';
import { paraglideMiddleware } from '$lib/paraglide/server.js';

export const handle: Handle = ({ event, resolve }) => {
	if (event.url.pathname.startsWith('/api/')) {
		return resolve(event);
	}

	if (building) {
		return resolve(event, {
			transformPageChunk: ({ html }) => html.replace('%paraglide.lang%', baseLocale)
		});
	}

	return paraglideMiddleware(event.request, ({ request, locale }) => {
		event.request = request;
		return resolve(event, {
			transformPageChunk: ({ html }) => html.replace('%paraglide.lang%', locale)
		});
	});
};
