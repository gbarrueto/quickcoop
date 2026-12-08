import { createAuthClient } from 'better-auth/svelte';
import { anonymousClient } from 'better-auth/client/plugins';

type AuthClient = ReturnType<typeof createAuthClient>;

let client: AuthClient | null = null;

/**
 * Lazily initializes Better Auth on the client only.
 * Calling `createAuthClient()` at module top-level triggers an eager
 * `fetch('/api/auth/get-session')` during SvelteKit SSR.
 */
export function getAuthClient(): AuthClient {
	if (!client) {
		client = createAuthClient({
			plugins: [anonymousClient()]
		});
	}
	return client;
}
