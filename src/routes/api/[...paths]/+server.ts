import type { RequestHandler } from '@sveltejs/kit';
import { createApi } from '$lib/server/api';
import { createEnvServerDeps } from '$lib/server/deps';

let api: ReturnType<typeof createApi> | null = null;

const handle: RequestHandler = ({ request }) => {
	api ??= createApi(createEnvServerDeps());
	return api.fetch(request);
};

export const GET = handle;
export const POST = handle;
export const PUT = handle;
export const PATCH = handle;
export const DELETE = handle;
export const OPTIONS = handle;
