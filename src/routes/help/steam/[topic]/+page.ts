import { error } from '@sveltejs/kit';
import { isSteamGuideTopic, STEAM_GUIDE_TOPICS } from '$lib/components/help/steam-guide-topics';
import type { EntryGenerator, PageLoad } from './$types';

export const prerender = true;

export const entries: EntryGenerator = () => STEAM_GUIDE_TOPICS.map((topic) => ({ topic }));

export const load: PageLoad = ({ params }) => {
	if (!isSteamGuideTopic(params.topic)) error(404, 'Guide not found');
	return { topic: params.topic };
};
