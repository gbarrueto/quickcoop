<script lang="ts">
	import Avatar from '$lib/components/Avatar.svelte';
	import * as m from '$lib/paraglide/messages.js';
	import { matchingStore } from '$lib/stores/matching.svelte';
	import type { GameCard } from '$lib/types';
	import OwnershipMark from './OwnershipMark.svelte';

	let { game }: { game: GameCard } = $props();
</script>

<ul class="flex flex-wrap gap-x-2 gap-y-3">
	{#each matchingStore.partyFor(game) as { member, has } (member.id)}
		<li class="flex w-14 flex-col items-center gap-1.5">
			<Avatar
				seed={member.id}
				initials={member.initials}
				url={member.avatar}
				class="h-8 w-8 text-xs {has ? '' : 'opacity-55 grayscale'}"
			/>
			<OwnershipMark {has} class="w-8" />
			<span class="w-full truncate text-center text-xs {has ? '' : 'text-muted-foreground'}">
				{member.name}{#if !has}<span class="sr-only">: {m.matching_not_owned()}</span>{/if}
			</span>
		</li>
	{/each}
</ul>
