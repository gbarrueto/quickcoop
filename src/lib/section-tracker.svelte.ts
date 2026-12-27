import { tick } from 'svelte';
import { prefersReducedMotion } from 'svelte/motion';

/** How far down the visible area a section's top must rise to count as the one being read. */
const READING_LINE = 0.35;

/** Follows which section of a scrolled element is on screen, and scrolls to one. */
export class SectionTracker {
	#read = $state<string | null>(null);
	/** The section the player asked for, until they scroll on their own. */
	#chosen = $state<string | null>(null);
	#scroller: HTMLElement | null = null;
	#ids: string[] = [];

	get active(): string | null {
		return this.#chosen ?? this.#read;
	}

	/** Follows the elements with these ids inside `scroller`. Returns the function that stops. */
	follow(scroller: HTMLElement, ids: string[]): () => void {
		this.#scroller = scroller;
		this.#ids = ids;
		if (this.#chosen && !ids.includes(this.#chosen)) this.#chosen = null;
		const update = () => this.#update();
		const release = () => this.release();
		scroller.addEventListener('scroll', update, { passive: true });
		for (const type of ['wheel', 'touchmove', 'pointerdown', 'keydown']) {
			scroller.addEventListener(type, release, { passive: true });
		}
		// Content that loads, opens or is filtered moves the sections without a scroll.
		const resized = new ResizeObserver(update);
		if (scroller.firstElementChild) resized.observe(scroller.firstElementChild);
		update();
		return () => {
			resized.disconnect();
			scroller.removeEventListener('scroll', update);
			for (const type of ['wheel', 'touchmove', 'pointerdown', 'keydown']) {
				scroller.removeEventListener(type, release);
			}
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
		const scroller = this.#scroller;
		if (!scroller) return;
		const box = scroller.getBoundingClientRect();
		const atEnd = scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 2;
		const line = atEnd ? box.bottom : box.top + box.height * READING_LINE;
		let read: string | null = this.#ids[0] ?? null;
		for (const id of this.#ids) {
			const top = document.getElementById(id)?.getBoundingClientRect().top;
			if (top !== undefined && top <= line) read = id;
		}
		this.#read = read;
	}
}
