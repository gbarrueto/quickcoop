<script lang="ts">
	const HOVER_DELAY_MS = 300;
	const GAP_PX = 6;

	/** The text; an open tooltip is placed again when it changes. */
	let { text }: { text: string } = $props();

	let tip: HTMLSpanElement | undefined;
	let timer: ReturnType<typeof setTimeout> | undefined;
	let anchorEl: HTMLElement | undefined;

	/** Shows it next to `anchor`, after a short wait. */
	export function showSoon(anchor: HTMLElement) {
		clearTimeout(timer);
		timer = setTimeout(() => show(anchor), HOVER_DELAY_MS);
	}

	export function show(anchor: HTMLElement) {
		clearTimeout(timer);
		if (!anchor.isConnected || !tip) return;
		anchorEl = anchor;
		tip.showPopover();
		const target = anchor.getBoundingClientRect();
		const box = tip.getBoundingClientRect();
		// Aligned with the anchor edge nearer the middle of the viewport, so the tip grows inward
		// from an element at the start or the end of a row; flipped below when the top of the
		// viewport has no room, and kept inside it horizontally.
		const top =
			target.top - box.height - GAP_PX >= 0
				? target.top - box.height - GAP_PX
				: target.bottom + GAP_PX;
		const aligned = target.left < innerWidth / 2 ? target.left : target.right - box.width;
		const left = Math.max(GAP_PX, Math.min(aligned, innerWidth - box.width - GAP_PX));
		tip.style.top = `${top}px`;
		tip.style.left = `${left}px`;
		tip.dataset.shown = '';
	}

	export function hide() {
		clearTimeout(timer);
		// On unmount, bind:this has already cleared the element.
		if (!tip) return;
		delete tip.dataset.shown;
		if (tip.matches(':popover-open')) tip.hidePopover();
	}

	$effect(() => hide);

	$effect(() => {
		void text;
		if (anchorEl && tip?.matches(':popover-open')) show(anchorEl);
	});
</script>

<span
	bind:this={tip}
	popover="manual"
	aria-hidden="true"
	class="pointer-events-none fixed inset-auto m-0 rounded-md border-0 bg-popover px-2.5 py-1.5 text-xs whitespace-nowrap text-popover-foreground opacity-0 shadow-panel transition-opacity duration-150 data-shown:opacity-100 motion-reduce:transition-none"
>
	{text}
</span>
