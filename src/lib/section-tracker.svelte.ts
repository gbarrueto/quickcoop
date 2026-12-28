import { tick } from 'svelte';
import { prefersReducedMotion } from 'svelte/motion';

/** How far down the screen a section's top must rise to count as the one being read. */
const READING_LINE = 0.4;

const PLAYER_SCROLLS = ['wheel', 'touchmove', 'pointerdown', 'keydown'] as const;

/** Follows which section of the page is on screen, and scrolls to one. */
export class SectionTracker {
	#read = $state<string | null>(null);
	/** The section the player asked for, until they scroll on their own. */
	#chosen = $state<string | null>(null);
	#ids: string[] = [];

	get active(): string | null {
		return this.#chosen ?? this.#read;
	}

	/** Follows the elements with these ids. Returns the function that stops. */
	follow(ids: string[]): () => void {
		this.#ids = ids;
		if (this.#chosen && !ids.includes(this.#chosen)) this.#chosen = null;
		const update = () => this.#update();
		const release = () => this.release();
		window.addEventListener('scroll', update, { passive: true });
		for (const type of PLAYER_SCROLLS) window.addEventListener(type, release, { passive: true });
		// Content that loads, opens or is filtered moves the sections without a scroll.
		const resized = new ResizeObserver(update);
		resized.observe(document.body);
		update();
		return () => {
			resized.disconnect();
			window.removeEventListener('scroll', update);
			for (const type of PLAYER_SCROLLS) window.removeEventListener(type, release);
		};
	}

	/** Forgets the section the player asked for, so the one on screen is active. */
	release(): void {
		this.#chosen = null;
	}

	async goTo(id: string): Promise<void> {
		this.#chosen = id;
		// The section may have just been opened.
		await tick();
		document.getElementById(id)?.scrollIntoView({
			behavior: prefersReducedMotion.current ? 'auto' : 'smooth',
			block: 'start'
		});
	}

	#update(): void {
		const atEnd = scrollY + innerHeight >= document.documentElement.scrollHeight - 2;
		const line = atEnd ? innerHeight : innerHeight * READING_LINE;
		let read: string | null = this.#ids[0] ?? null;
		for (const id of this.#ids) {
			const top = document.getElementById(id)?.getBoundingClientRect().top;
			if (top !== undefined && top <= line) read = id;
		}
		this.#read = read;
	}
}
