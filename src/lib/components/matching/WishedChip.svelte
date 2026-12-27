<script lang="ts">
	import Heart from '@lucide/svelte/icons/heart';
	import Tooltip from '$lib/components/Tooltip.svelte';
	import * as m from '$lib/paraglide/messages.js';

	/** The names of the players who want the game. */
	let { names }: { names: string[] } = $props();

	let list = $derived(names.join(', '));
	let tooltip: Tooltip | undefined;
</script>

<button
	type="button"
	aria-label={m.recs_wished_by({ names: list })}
	class="absolute bottom-1.5 left-2 inline-flex items-center gap-1 rounded-md bg-black/80 px-1.5 py-0.5 text-[11px] font-semibold text-foreground tabular-nums"
	onpointerenter={(event) => event.pointerType === 'mouse' && tooltip?.showSoon(event.currentTarget)}
	onpointerleave={(event) => event.pointerType === 'mouse' && tooltip?.hide()}
	onclick={(event) => tooltip?.show(event.currentTarget)}
	onblur={() => tooltip?.hide()}
>
	<Heart class="h-3 w-3 fill-current text-quaternary" aria-hidden="true" />
	{names.length}
</button>
<Tooltip bind:this={tooltip} text={list} />
