<script lang="ts">
	import type { Snippet } from 'svelte';
	import ChevronDown from '@lucide/svelte/icons/chevron-down';

	let { title, children }: { title: string; children: Snippet } = $props();

	const id = $props.id();
	let open = $state(false);
</script>

<section class="flex flex-col">
	<h3>
		<button
			type="button"
			onclick={() => (open = !open)}
			aria-expanded={open}
			aria-controls={id}
			class="-mx-2 flex w-[calc(100%+1rem)] cursor-pointer items-center justify-between gap-3 rounded-xl px-2 py-2 text-left text-[15px] font-semibold transition-colors hover:bg-foreground/6"
		>
			{title}
			<ChevronDown
				class="h-5 w-5 shrink-0 text-foreground/70 transition-transform duration-200 motion-reduce:transition-none {open
					? 'rotate-180'
					: ''}"
				aria-hidden="true"
			/>
		</button>
	</h3>
	<div
		{id}
		inert={!open}
		class="grid transition-[grid-template-rows] duration-250 ease-out motion-reduce:transition-none {open
			? 'grid-rows-[1fr]'
			: 'grid-rows-[0fr]'}"
	>
		<!-- The negative margin leaves room for focus rings, which the clipping would cut. -->
		<div class="-mx-1 min-h-0 overflow-hidden px-1">
			<div class="flex flex-col gap-3 pt-2 pb-1">{@render children()}</div>
		</div>
	</div>
</section>
