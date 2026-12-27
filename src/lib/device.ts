import { browser } from '$app/environment';

/**
 * A phone or tablet, where a browser has neither QCoop Connector nor developer tools. A narrow
 * window on a PC is not one. iPads present themselves as Macs, but no Mac has a touch screen.
 */
export const isHandheld =
	browser &&
	(/Android|iPhone|iPad|iPod/.test(navigator.userAgent) ||
		(navigator.userAgent.includes('Macintosh') && navigator.maxTouchPoints > 1));
