/**
 * Store covers come from CDNs that can resize on request. Epic and Microsoft send 1080p to 4K
 * artwork by default, far larger than a library card, so the card asks for its own width.
 * Steam headers are already 460 px wide and have no resize option, so they pass through.
 */
const EPIC_HOSTS = new Set(['cdn1.epicgames.com', 'cdn2.unrealengine.com']);
const MICROSOFT_HOSTS = new Set(['store-images.s-microsoft.com']);

/** The cover at `width` pixels wide when its CDN can resize it, otherwise the original URL. */
export function coverImageUrl(url: string, width: number): string {
	let parsed: URL;
	try {
		parsed = new URL(url);
	} catch {
		return url;
	}
	if (EPIC_HOSTS.has(parsed.host)) {
		parsed.searchParams.set('resize', '1');
		parsed.searchParams.set('w', String(width));
		parsed.searchParams.set('quality', 'medium');
		return parsed.toString();
	}
	if (MICROSOFT_HOSTS.has(parsed.host)) {
		parsed.searchParams.set('w', String(width));
		return parsed.toString();
	}
	return url;
}

/** A `srcset` with a 1x and a 2x width, or undefined when the CDN cannot resize the cover. */
export function coverSrcset(url: string, width: number): string | undefined {
	const small = coverImageUrl(url, width);
	if (small === url) return undefined;
	return `${small} ${width}w, ${coverImageUrl(url, width * 2)} ${width * 2}w`;
}
