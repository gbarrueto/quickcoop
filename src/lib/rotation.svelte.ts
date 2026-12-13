import { untrack } from 'svelte';

/**
 * An index that advances every `intervalMs` through `count()` items and wraps around. Create it
 * during component setup: the timer lives as long as the component. Assign `index` to jump.
 */
export class Rotation {
	index = $state(0);

	constructor(count: () => number, intervalMs: number) {
		$effect(() => {
			const total = count();
			if (untrack(() => this.index) >= total) this.index = 0;
			if (total <= 1) return;

			const timer = setInterval(() => {
				this.index = (untrack(() => this.index) + 1) % total;
			}, intervalMs);
			return () => clearInterval(timer);
		});
	}
}
