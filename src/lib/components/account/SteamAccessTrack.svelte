<script lang="ts">
	import ChevronRight from '@lucide/svelte/icons/chevron-right';
	import * as m from '$lib/paraglide/messages.js';
	import AccessTrack, { node } from './AccessTrack.svelte';

	/** A rung of the access track: the level and what it adds. */
	type Rung = { label: string; adds: string[] };

	let {
		publicAdds,
		fullAdds,
		full,
		onfull
	}: {
		publicAdds: string[];
		fullAdds: string[];
		/** The account has full access. */
		full: boolean;
		/** The player asks how to get full access. */
		onfull: () => void;
	} = $props();

	let rungs = $derived<Rung[]>([
		{ label: m.access_track_public(), adds: publicAdds },
		{ label: m.access_track_full(), adds: fullAdds }
	]);
	let current = $derived(full ? 1 : 0);
</script>

{#snippet rungBody(rung: Rung, index: number)}
	{@const reached = index <= current}
	{@render node(reached, index === current)}
	<span class="text-[13px] leading-tight font-semibold {reached ? 'text-foreground' : 'text-muted-foreground'}">
		{rung.label}
	</span>
	<span class="flex flex-col gap-1">
		{#each rung.adds as add (add)}
			<span class="text-xs leading-snug {reached ? 'text-foreground/80' : 'text-muted-foreground/80'}">
				{add}
			</span>
		{/each}
	</span>
	{#if !reached}
		<span class="mt-auto pt-1 text-xs font-medium text-secondary group-hover:underline">
			{m.access_track_how()}<ChevronRight
				class="-mt-0.5 inline h-3.5 w-3.5"
				aria-hidden="true"
			/>
		</span>
	{/if}
{/snippet}

<section class="flex flex-col gap-3" aria-labelledby="steam-access-track">
	<h3 id="steam-access-track" class="sr-only">{m.access_track_heading()}</h3>
	<AccessTrack steps={rungs.length} current={current}>
	<ol class="grid grid-cols-2">
		{#each rungs as rung, index (rung.label)}
			<li
				class="flex"
				aria-current={index === current ? 'step' : undefined}
			>
				{#if index <= current}
					<div class="flex w-full flex-col items-center gap-2 px-1 text-center">
						{@render rungBody(rung, index)}
					</div>
				{:else}
					<button
						type="button"
						onclick={() => onfull()}
						class="group flex w-full flex-col items-center gap-2 rounded-xl px-1 pb-2 text-center transition-colors hover:bg-white/5 focus-visible:bg-white/5"
					>
						{@render rungBody(rung, index)}
					</button>
				{/if}
			</li>
		{/each}
	</ol>
	</AccessTrack>
</section>
