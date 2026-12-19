import type { Component } from 'svelte';
import ConnectorGuide from './ConnectorGuide.svelte';
import PrivacyGuide from './PrivacyGuide.svelte';
import SessionKeyGuide from './SessionKeyGuide.svelte';
import type { SteamGuideTopic } from './steam-guide-topics';
import WebApiKeyGuide from './WebApiKeyGuide.svelte';

export interface SteamGuide {
	title: string;
	/** One sentence for the list of guides. */
	summary: string;
	body: Component<{ level: 'h2' | 'h3' }>;
}

export const STEAM_GUIDES: Record<SteamGuideTopic, SteamGuide> = {
	privacy: {
		title: 'Steam privacy settings',
		summary: 'Make your Steam games and friends list visible to QuickCoop.',
		body: PrivacyGuide
	},
	'qcoop-connector': {
		title: 'QCoop Connector',
		summary: 'Install the browser extension that reads your Steam account with no key to copy.',
		body: ConnectorGuide
	},
	'session-key': {
		title: 'Steam session key',
		summary: 'Copy the steamLoginSecure value from your browser.',
		body: SessionKeyGuide
	},
	'web-api-key': {
		title: 'Steam Web API key',
		summary: 'Register a Web API key for your Steam account, and revoke it when you are done.',
		body: WebApiKeyGuide
	}
};
