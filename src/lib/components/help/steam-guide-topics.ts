import * as m from '$lib/paraglide/messages.js';

export const STEAM_GUIDE_TOPICS = [
	'privacy',
	'qcoop-connector',
	'session-key',
	'web-api-key'
] as const;

export type SteamGuideTopic = (typeof STEAM_GUIDE_TOPICS)[number];

export function isSteamGuideTopic(value: string): value is SteamGuideTopic {
	return (STEAM_GUIDE_TOPICS as readonly string[]).includes(value);
}

export function steamGuidePath(topic: SteamGuideTopic): string {
	return `/help/steam/${topic}`;
}

interface SteamGuideMeta {
	title: () => string;
	summary: () => string;
}

export const STEAM_GUIDES: Record<SteamGuideTopic, SteamGuideMeta> = {
	privacy: {
		title: m.help_guide_privacy_title,
		summary: m.help_guide_privacy_summary
	},
	'qcoop-connector': {
		title: m.help_guide_connector_title,
		summary: m.help_guide_connector_summary
	},
	'session-key': {
		title: m.help_guide_session_title,
		summary: m.help_guide_session_summary
	},
	'web-api-key': {
		title: m.help_guide_apikey_title,
		summary: m.help_guide_apikey_summary
	}
};
