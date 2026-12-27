<script lang="ts">
	import Copy from '@lucide/svelte/icons/copy';
	import Tooltip from '$lib/components/Tooltip.svelte';
	import * as m from '$lib/paraglide/messages.js';

	let {
		copies,
		needed
	}: {
		/** Family licenses for the game, and how many players need one at once. */
		copies: number;
		needed: number;
	} = $props();

	let label = $derived(m.matching_copies_of({ copies, needed }));
	let tooltip: Tooltip | undefined;
</script>

<span
	role="img"
	aria-label={label}
	class="absolute bottom-1.5 left-2 inline-flex items-center gap-1 rounded-md bg-black/80 px-1.5 py-0.5 text-[11px] font-semibold text-amber-200 tabular-nums"
	onpointerenter={(event) => event.pointerType === 'mouse' && tooltip?.showSoon(event.currentTarget)}
	onpointerleave={() => tooltip?.hide()}
	onpointerdown={() => tooltip?.hide()}
>
	<Copy class="h-3 w-3" />
	{copies} / {needed}
</span>
<Tooltip bind:this={tooltip} text={label} />
