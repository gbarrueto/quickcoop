import type { Component } from 'svelte';
import * as m from '$lib/paraglide/messages.js';
import ConnectorGuide from './ConnectorGuide.svelte';
import PrivacyGuide from './PrivacyGuide.svelte';
import SessionKeyGuide from './SessionKeyGuide.svelte';
import type { SteamGuideTopic } from './steam-guide-topics';
import WebApiKeyGuide from './WebApiKeyGuide.svelte';

export interface SteamGuide {
	title: () => string;
	/** One sentence for the list of guides. */
	summary: () => string;
	body: Component<{ level: 'h2' | 'h3' }>;
}

export const STEAM_GUIDES: Record<SteamGuideTopic, SteamGuide> = {
	privacy: {
		title: m.help_guide_privacy_title,
		summary: m.help_guide_privacy_summary,
		body: PrivacyGuide
	},
	'qcoop-connector': {
		title: m.help_guide_connector_title,
		summary: m.help_guide_connector_summary,
		body: ConnectorGuide
	},
	'session-key': {
		title: m.help_guide_session_title,
		summary: m.help_guide_session_summary,
		body: SessionKeyGuide
	},
	'web-api-key': {
		title: m.help_guide_apikey_title,
		summary: m.help_guide_apikey_summary,
		body: WebApiKeyGuide
	}
};
