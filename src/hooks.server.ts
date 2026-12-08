import type { Handle } from '@sveltejs/kit';
import { getAuth } from '$lib/server/auth';
import { ensureDbSchema } from '$lib/server/db/client';

export const handle: Handle = async ({ event, resolve }) => {
	event.locals.user = null;
	event.locals.session = null;

	// API routes resolve auth inside Hono; skip duplicate DB roundtrip here.
	// Also skip entirely when no Better Auth cookie is present.
	const cookieHeader = event.request.headers.get('cookie') ?? '';
	if (
		!event.url.pathname.startsWith('/api/') &&
		cookieHeader.includes('better-auth.session_token')
	) {
		try {
			await ensureDbSchema();
			const session = await getAuth().api.getSession({
				headers: event.request.headers
			});

			if (session) {
				event.locals.user = {
					id: session.user.id,
					email: session.user.email,
					name: session.user.name,
					isAnonymous: (session.user as { isAnonymous?: boolean }).isAnonymous ?? false
				};
				event.locals.session = {
					id: session.session.id,
					userId: session.session.userId,
					expiresAt: session.session.expiresAt
				};
			}
		} catch (error) {
			console.error('[hooks.server] failed to resolve auth session', error);
		}
	}

	return resolve(event);
};
