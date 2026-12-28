<script lang="ts">
	import type { Snippet } from 'svelte';
	import ChevronDown from '@lucide/svelte/icons/chevron-down';
	import Fold from '$lib/components/Fold.svelte';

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
	<Fold {id} {open}>
		<div class="flex flex-col gap-3 pt-2 pb-1">{@render children()}</div>
	</Fold>
</section>
