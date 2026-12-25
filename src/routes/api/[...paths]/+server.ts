import type { RequestHandler } from '@sveltejs/kit';
import { createApi } from '$lib/server/api';
import { createEnvServerDeps } from '$lib/server/deps';

let api: Promise<ReturnType<typeof createApi>> | null = null;

async function startApi() {
	// Vite replaces MODE when it builds, which leaves the simulated Steam out of production.
	if (import.meta.env.MODE === 'simulated') {
		const { sharedSimulatedDeps } = await import('$lib/server/simulated');
		return createApi(await sharedSimulatedDeps());
	}
	return createApi(createEnvServerDeps());
}

export const fallback: RequestHandler = async ({ request }) => {
	api ??= startApi();
	return (await api).fetch(request);
};
