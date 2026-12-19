import { getContext, setContext } from 'svelte';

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

/** Opens a guide beside the dialog that holds the caller. */
export interface GuidePanel {
	/** `from` gets the focus back when the guide closes. */
	show(topic: SteamGuideTopic, from?: HTMLElement): void;
}

const PANEL = Symbol('guide-panel');
const NAVIGATOR = Symbol('guide-navigator');

export function setGuidePanel(panel: GuidePanel): void {
	setContext(PANEL, panel);
}

/** The panel of the dialog around the caller, or undefined outside a dialog. */
export function getGuidePanel(): GuidePanel | undefined {
	return getContext<GuidePanel | undefined>(PANEL);
}

/** Switches the guide shown in place, for links from one guide to another. */
export type GuideNavigator = (topic: SteamGuideTopic) => void;

export function setGuideNavigator(navigate: GuideNavigator): void {
	setContext(NAVIGATOR, navigate);
}

/** Undefined on a guide page, where a link to another guide is a plain link. */
export function getGuideNavigator(): GuideNavigator | undefined {
	return getContext<GuideNavigator | undefined>(NAVIGATOR);
}
