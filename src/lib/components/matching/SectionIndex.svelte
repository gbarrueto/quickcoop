<script lang="ts" module>
	export type IndexedSection = { id: string; label: string };
</script>

<script lang="ts">
	import * as m from '$lib/paraglide/messages.js';

	let {
		sections,
		active,
		orientation,
		onselect
	}: {
		sections: IndexedSection[];
		/** The id of the section on screen. */
		active: string | null;
		orientation: 'vertical' | 'horizontal';
		onselect: (id: string) => void;
	} = $props();

	let vertical = $derived(orientation === 'vertical');
</script>

<nav aria-label={m.matching_index_aria()}>
	<ul
		class="flex {vertical
			? 'flex-col opacity-85 transition-opacity duration-200 focus-within:opacity-100 hover:opacity-100 motion-reduce:transition-none'
			: 'gap-4 overflow-x-auto'}"
	>
		{#each sections as section (section.id)}
			{@const current = section.id === active}
			<li class="shrink-0">
				<button
					type="button"
					aria-current={current ? 'location' : undefined}
					onclick={() => onselect(section.id)}
					class="cursor-pointer text-left text-xs leading-tight transition-colors hover:text-foreground {vertical
						? 'flex w-full items-center gap-2 py-2 [text-shadow:0_0_2px_rgb(0_0_0/0.8),0_1px_6px_rgb(0_0_0/0.9)]'
						: 'border-b-2 py-2'} {current
						? 'border-secondary font-semibold text-foreground'
						: `border-transparent ${vertical ? 'text-foreground' : 'text-foreground/70'}`}"
				>
					{#if vertical}
						<!-- A fixed slot, so the label keeps its place while the mark grows. -->
						<span aria-hidden="true" class="flex w-4 shrink-0">
							<span
								class="h-0.5 rounded-full shadow-sm shadow-black transition-[width,background-color] duration-200 motion-reduce:transition-none {current
									? 'w-4 bg-secondary'
									: 'w-2 bg-foreground'}"
							></span>
						</span>
					{/if}
					{section.label}
				</button>
			</li>
		{/each}
	</ul>
</nav>
