<script lang="ts">
	import type { Icon as LucideIcon } from '@lucide/svelte';
	import type { HTMLButtonAttributes } from 'svelte/elements';

	let {
		label,
		icon: Icon,
		danger = false,
		...rest
	}: {
		/** Accessible name, also shown as the tooltip on hover and keyboard focus. */
		label: string;
		icon: typeof LucideIcon;
		/** Destructive action: neutral at rest, red on hover and focus. */
		danger?: boolean;
	} & Omit<HTMLButtonAttributes, 'aria-label' | 'children' | 'class' | 'type'> = $props();

	let dismissed = $state(false);
</script>

<!-- As wide as a Switch, so icons and switches in one column share a center line. -->
<span class="relative inline-flex w-10.5 shrink-0 justify-center">
	<button
		type="button"
		aria-label={label}
		class="peer pill-btn is-icon {danger ? 'is-danger' : ''}"
		onkeydown={(event) => {
			if (event.key === 'Escape') dismissed = true;
		}}
		onpointerleave={() => (dismissed = false)}
		onblur={() => (dismissed = false)}
		{...rest}
	>
		<Icon class="h-4.5 w-4.5" />
	</button>
	<!-- Right-aligned: these buttons sit at the end of a row, so a centered tip would leave the viewport on phones. -->
	<span
		aria-hidden="true"
		class="pointer-events-none absolute right-0 bottom-full z-10 mb-1.5 rounded-md bg-popover px-2.5 py-1.5 text-xs whitespace-nowrap text-popover-foreground opacity-0 shadow-panel transition-opacity duration-150 peer-hover:opacity-100 peer-hover:delay-300 peer-focus-visible:opacity-100 motion-reduce:transition-none {dismissed
			? 'invisible'
			: ''}"
	>
		{label}
	</span>
</span>
