<script lang="ts">
	import Loader2 from '~icons/ph/circle-notch-bold';
	import type { Component } from 'svelte';
	import type { HTMLButtonAttributes, SvelteHTMLElements } from 'svelte/elements';
	import Tooltip from './Tooltip.svelte';

	let {
		label,
		icon: Icon,
		danger = false,
		selected = false,
		selectedColor,
		busy = false,
		href,
		count = 0,
		attention,
		...rest
	}: {
		/** Accessible name, also shown as the tooltip on hover and keyboard focus. */
		label: string;
		/** An icon, or the address of a store logo, painted in the text color. */
		icon: Component<SvelteHTMLElements['svg']> | string;
		/** Destructive action: neutral at rest, red on hover and focus. */
		danger?: boolean;
		/** Filled with the accent color, for an item that is part of the current choice. */
		selected?: boolean;
		/** Fills the selected button in place of the accent color. */
		selectedColor?: string;
		/** Shows a spinner in place of the icon. */
		busy?: boolean;
		/** Renders a link to this address instead of a button. */
		href?: string;
		/** Shown in a corner badge and added to the name when above zero, such as active filters. */
		count?: number;
		/** Marks the button with a caution dot and adds this to the name, such as a state to fix. */
		attention?: string;
	} & Omit<HTMLButtonAttributes, 'aria-label' | 'children' | 'class' | 'type'> = $props();

	let name = $derived(
		count > 0 ? `${label} (${count})` : attention ? `${label} (${attention})` : label
	);

	let button: HTMLElement | undefined;
	let tooltip: Tooltip | undefined;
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
		style:--selected-color={selectedColor}
		onpointerenter={(event: PointerEvent) => {
			if (event.pointerType === 'mouse' && button) tooltip?.showSoon(button);
		}}
		onpointerleave={() => tooltip?.hide()}
		onpointerdown={() => tooltip?.hide()}
		onfocus={(event: FocusEvent & { currentTarget: HTMLElement }) =>
			event.currentTarget.matches(':focus-visible') && tooltip?.show(event.currentTarget)}
		onblur={() => tooltip?.hide()}
		onkeydown={(event: KeyboardEvent) => event.key === 'Escape' && tooltip?.hide()}
		{...rest}
	>
		{#if busy}
			<Loader2 class="h-4.5 w-4.5 animate-spin motion-reduce:animate-none" />
		{:else if typeof Icon === 'string'}
			<span
				aria-hidden="true"
				class="h-4.5 w-4.5 bg-current"
				style="mask: url({Icon}) center / contain no-repeat"
			></span>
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
	<Tooltip bind:this={tooltip} text={name} />
</span>
