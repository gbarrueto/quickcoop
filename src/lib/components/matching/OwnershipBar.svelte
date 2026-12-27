<script lang="ts">
	import Tooltip from '$lib/components/Tooltip.svelte';
	import * as m from '$lib/paraglide/messages.js';
	import { matchingStore } from '$lib/stores/matching.svelte';
	import type { GameCard } from '$lib/types';
	import OwnershipMark from './OwnershipMark.svelte';

	/** One mark per player, in the same order as `PartyLegend`. */
	let { game }: { game: GameCard } = $props();

	let party = $derived(matchingStore.partyFor(game));
	let lacking = $derived(
		party
			.filter((entry) => !entry.has)
			.map((entry) => entry.member.name)
			.join(', ')
	);

	let tooltip: Tooltip | undefined;
	let name = $state('');
</script>

<span
	role="img"
	aria-label="{m.matching_not_owned()}: {lacking}"
	class="absolute inset-x-2 bottom-0 flex gap-[3px]"
>
	{#each party as { member, has } (member.id)}
		<span
			class="group/mark flex h-6 flex-1 items-end pb-2"
			role="presentation"
			onpointerenter={(event) => {
				if (event.pointerType !== 'mouse') return;
				name = member.name;
				tooltip?.show(event.currentTarget);
			}}
			onpointerleave={() => tooltip?.hide()}
			onpointerdown={() => tooltip?.hide()}
		>
			<OwnershipMark
				{has}
				class="w-full transition-[height] duration-150 group-hover/mark:h-3 motion-reduce:transition-none"
			/>
		</span>
	{/each}
</span>
<Tooltip bind:this={tooltip} text={name} />
