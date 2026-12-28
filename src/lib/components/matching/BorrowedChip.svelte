<script lang="ts">
	import House from '~icons/ph/house-fill';
	import Tooltip from '$lib/components/Tooltip.svelte';
	import * as m from '$lib/paraglide/messages.js';

	/** Players who have the game on loan from their Steam family, from an unknown owner. */
	let { names }: { names: string[] } = $props();

	let label = $derived(m.matching_borrowed_by({ names: names.join(', ') }));
	let tooltip: Tooltip | undefined;
</script>

<span
	role="img"
	aria-label={label}
	class="absolute bottom-1.5 left-2 inline-flex max-w-[60%] items-center gap-1 rounded-md bg-black/80 px-1.5 py-0.5 text-[11px] font-semibold text-amber-200"
	onpointerenter={(event) => event.pointerType === 'mouse' && tooltip?.showSoon(event.currentTarget)}
	onpointerleave={() => tooltip?.hide()}
	onpointerdown={() => tooltip?.hide()}
>
	<House class="h-3 w-3 shrink-0" />
	<span class="truncate">{names.join(', ')}</span>
</span>
<Tooltip bind:this={tooltip} text={label} />
