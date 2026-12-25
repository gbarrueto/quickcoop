<script lang="ts">
	import { Loader2, type Icon as LucideIcon } from '@lucide/svelte';
	import type { HTMLButtonAttributes } from 'svelte/elements';

	let {
		label,
		icon: Icon,
		danger = false,
		selected = false,
		busy = false,
		href,
		count = 0,
		attention,
		...rest
	}: {
		/** Accessible name, also shown as the tooltip on hover and keyboard focus. */
		label: string;
		icon: typeof LucideIcon;
		/** Destructive action: neutral at rest, red on hover and focus. */
		danger?: boolean;
		/** Filled with the accent color, for an item that is part of the current choice. */
		selected?: boolean;
		/** Shows a spinner in place of the icon. */
		busy?: boolean;
		/** Renders a link to this address instead of a button. */
		href?: string;
		/** Shown in a corner badge and added to the name when above zero, such as active filters. */
		count?: number;
		/** Marks the button with a caution dot and adds this to the name, such as a state to fix. */
		attention?: string;
	} & Omit<HTMLButtonAttributes, 'aria-label' | 'children' | 'class' | 'type'> = $props();

	const HOVER_DELAY_MS = 300;
	const GAP_PX = 6;

	let name = $derived(
		count > 0 ? `${label} (${count})` : attention ? `${label} (${attention})` : label
	);

	let button: HTMLElement | undefined;
	let tip: HTMLSpanElement | undefined;
	let timer: ReturnType<typeof setTimeout> | undefined;

	function show() {
		clearTimeout(timer);
		if (!button?.isConnected || !tip) return;
		tip.showPopover();
		const anchor = button.getBoundingClientRect();
		const box = tip.getBoundingClientRect();
		// Aligned with the button edge nearer the middle of the viewport, so the tip grows inward
		// from a button at the start or the end of a row; flipped below when the top of the
		// viewport has no room, and kept inside it horizontally.
		const top =
			anchor.top - box.height - GAP_PX >= 0
				? anchor.top - box.height - GAP_PX
				: anchor.bottom + GAP_PX;
		const aligned = anchor.left < innerWidth / 2 ? anchor.left : anchor.right - box.width;
		const left = Math.max(GAP_PX, Math.min(aligned, innerWidth - box.width - GAP_PX));
		tip.style.top = `${top}px`;
		tip.style.left = `${left}px`;
		tip.dataset.shown = '';
	}

	function hide() {
		clearTimeout(timer);
		// On unmount, bind:this has already cleared the element.
		if (!tip) return;
		delete tip.dataset.shown;
		if (tip.matches(':popover-open')) tip.hidePopover();
	}

	$effect(() => hide);

	// A new label changes the tip's width, so an open tip is placed again.
	$effect(() => {
		void name;
		if (tip?.matches(':popover-open')) show();
	});
</script>

<!-- As wide as a Switch, so icons and switches in one column share a center line. -->
<span class="inline-flex w-10.5 shrink-0 justify-center">
	<svelte:element
		this={href ? 'a' : 'button'}
		bind:this={button}
		{href}
		type={href ? undefined : 'button'}
		aria-label={name}
		class="pill-btn is-icon relative {danger ? 'is-danger' : ''} {selected ? 'is-selected' : ''}"
		onpointerenter={(event: PointerEvent) => {
			if (event.pointerType === 'mouse') timer = setTimeout(show, HOVER_DELAY_MS);
		}}
		onpointerleave={hide}
		onpointerdown={hide}
		onfocus={(event: FocusEvent & { currentTarget: HTMLElement }) =>
			event.currentTarget.matches(':focus-visible') && show()}
		onblur={hide}
		onkeydown={(event: KeyboardEvent) => event.key === 'Escape' && hide()}
		{...rest}
	>
		{#if busy}
			<Loader2 class="h-4.5 w-4.5 animate-spin motion-reduce:animate-none" />
		{:else}
			<Icon class="h-4.5 w-4.5" />
		{/if}
		{#if count > 0}
			<span
				aria-hidden="true"
				class="absolute -top-0.5 -right-0.5 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-secondary px-1 text-[10px] font-bold text-background ring-2 ring-card"
			>
				{count}
			</span>
		{:else if attention}
			<span
				aria-hidden="true"
				class="absolute top-0 right-0 h-2.5 w-2.5 rounded-full bg-[oklch(85%_0.12_80)] ring-2 ring-card"
			></span>
		{/if}
	</svelte:element>
	<span
		bind:this={tip}
		popover="manual"
		aria-hidden="true"
		class="pointer-events-none fixed inset-auto m-0 rounded-md border-0 bg-popover px-2.5 py-1.5 text-xs whitespace-nowrap text-popover-foreground opacity-0 shadow-panel transition-opacity duration-150 data-shown:opacity-100 motion-reduce:transition-none"
	>
		{name}
	</span>
</span>
