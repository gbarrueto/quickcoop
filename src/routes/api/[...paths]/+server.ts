import type { RequestHandler } from '@sveltejs/kit';
import { createApi } from '$lib/server/api';
import { createEnvServerDeps } from '$lib/server/deps';

let api: ReturnType<typeof createApi> | null = null;

export const fallback: RequestHandler = ({ request }) => {
	api ??= createApi(createEnvServerDeps());
	return api.fetch(request);
};
