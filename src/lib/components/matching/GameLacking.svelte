<script lang="ts">
	import Tooltip from '$lib/components/Tooltip.svelte';
	import * as m from '$lib/paraglide/messages.js';
	import { matchingStore } from '$lib/stores/matching.svelte';
	import type { GameCard } from '$lib/types';

	let { game }: { game: GameCard } = $props();

	const MAX_NAMES = 2;

	let lacking = $derived(matchingStore.partyFor(game).filter((entry) => !entry.has));
	let names = $derived(lacking.map((entry) => entry.member.name).join(', '));

	let tooltip: Tooltip | undefined;
</script>

<span
	role="note"
	class="block truncate text-xs text-foreground/80"
	onpointerenter={(event) =>
		event.pointerType === 'mouse' && tooltip?.showSoon(event.currentTarget)}
	onpointerleave={() => tooltip?.hide()}
	onpointerdown={() => tooltip?.hide()}
>
	{lacking.length > MAX_NAMES
		? m.matching_lacking_count({ count: lacking.length })
		: m.matching_lacking_names({ names })}
</span>
<Tooltip bind:this={tooltip} text={names} />
