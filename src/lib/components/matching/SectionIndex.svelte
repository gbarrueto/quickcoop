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
	<ul class="flex {vertical ? 'flex-col border-l-2 border-foreground/15' : 'gap-4 overflow-x-auto'}">
		{#each sections as section (section.id)}
			{@const current = section.id === active}
			<li class="shrink-0">
				<button
					type="button"
					aria-current={current ? 'location' : undefined}
					onclick={() => onselect(section.id)}
					class="cursor-pointer text-left text-xs leading-tight transition-colors hover:text-foreground {vertical
						? '-ml-0.5 w-full border-l-2 py-2 pl-2.5'
						: 'border-b-2 py-2'} {current
						? 'border-secondary font-semibold text-foreground'
						: 'border-transparent text-foreground/70'}"
				>
					{section.label}
				</button>
			</li>
		{/each}
	</ul>
</nav>
