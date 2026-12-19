import { getContext, setContext } from 'svelte';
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

export interface SteamGuideMeta {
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

/** Opens a guide beside the dialog that holds the caller. */
export interface GuidePanel {
	/** `from` gets the focus back when the guide closes. */
	show(topic: SteamGuideTopic, from?: HTMLElement): void;
}

const PANEL = Symbol('guide-panel');

export function setGuidePanel(panel: GuidePanel): void {
	setContext(PANEL, panel);
}

/** The panel of the dialog around the caller, or undefined outside a dialog. */
export function getGuidePanel(): GuidePanel | undefined {
	return getContext<GuidePanel | undefined>(PANEL);
}
