<script lang="ts">
	import { X } from '@lucide/svelte';
	import Avatar from '$lib/components/Avatar.svelte';
	import * as m from '$lib/paraglide/messages.js';
	import { matchingStore } from '$lib/stores/matching.svelte';
	import type { GameCard } from '$lib/types';

	let { game }: { game: GameCard } = $props();
</script>

<ul class="flex flex-wrap items-center gap-x-4 gap-y-2">
	{#each matchingStore.partyFor(game) as { member, has } (member.id)}
		<li class="flex items-center gap-2">
			<span class="relative">
				<Avatar
					seed={member.id}
					initials={member.initials}
					url={member.avatar}
					class="h-6 w-6 text-[9px] {has ? '' : 'opacity-55 grayscale'}"
				/>
				{#if !has}
					<span
						class="absolute -right-0.5 -bottom-0.5 grid h-3 w-3 place-items-center rounded-full bg-amber-200 text-background ring-2 ring-card"
						aria-hidden="true"
					>
						<X class="h-2 w-2" strokeWidth={4} />
					</span>
				{/if}
			</span>
			{#if has}
				<span class="text-sm">{member.name}</span>
			{:else}
				<span class="text-sm text-muted-foreground">
					{member.isSelf ? m.matching_you_lack() : m.matching_member_lacks({ name: member.name })}
				</span>
			{/if}
		</li>
	{/each}
</ul>
