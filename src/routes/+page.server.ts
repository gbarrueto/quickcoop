import type { PageServerLoad } from './$types';
import { fetchTrendingMultiplayer } from '$lib/server/providers/steam';

export const load: PageServerLoad = async () => {
	try {
		const trending = await fetchTrendingMultiplayer();
		return { trending };
	} catch {
		return { trending: null };
	}
};
