import { untrack } from 'svelte';
import { SvelteSet } from 'svelte/reactivity';
import { coverImageUrl, coverSrcset } from '$lib/domain/covers';

/** Cover URLs that failed once; shared so remounted cards don't request them again. */
export const brokenCovers = new SvelteSet<string>();
/** Image addresses already loaded once; shared so remounted cards show them at once. */
export const loadedCovers = new SvelteSet<string>();

export type CoverSize = {
	/** Width in CSS pixels to request from CDNs that can resize. */
	width: number;
	sizes?: string;
};

/** The attributes of the `<img>` for a cover; equal ones reuse the same download. */
export function coverImage(url: string, { width, sizes }: CoverSize) {
	const srcset = coverSrcset(url, width);
	return {
		src: coverImageUrl(url, width),
		srcset,
		sizes: srcset ? (sizes ?? `${width}px`) : undefined
	};
}

const MAX_PARALLEL = 6;

/** Downloads covers before their cards exist, a few at a time and at low priority. */
export class CoverPreloader {
	#waiting: string[] = [];
	#loading = new Set<string>();
	#size: CoverSize;

	constructor(size: CoverSize) {
		this.#size = size;
	}

	/** Downloads these covers, nearest first, in place of any that had not started yet. */
	request(urls: string[]): void {
		this.#waiting = urls;
		untrack(() => this.#next());
	}

	#next(): void {
		while (this.#loading.size < MAX_PARALLEL) {
			const url = this.#waiting.shift();
			if (url === undefined) return;
			const { src, srcset, sizes } = coverImage(url, this.#size);
			if (loadedCovers.has(src) || brokenCovers.has(url) || this.#loading.has(src)) continue;
			this.#loading.add(src);
			const finish = (outcome: SvelteSet<string>, key: string) => () => {
				outcome.add(key);
				this.#loading.delete(src);
				this.#next();
			};
			const image = new Image();
			image.addEventListener('load', finish(loadedCovers, src));
			image.addEventListener('error', finish(brokenCovers, url));
			image.fetchPriority = 'low';
			if (sizes) image.sizes = sizes;
			if (srcset) image.srcset = srcset;
			image.src = src;
		}
	}
}
