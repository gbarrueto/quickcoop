<script lang="ts">
	import Avatar from '$lib/components/Avatar.svelte';
	import * as m from '$lib/paraglide/messages.js';
	import { matchingStore, type PartyMember } from '$lib/stores/matching.svelte';
	import type { GameCard } from '$lib/types';

	let {
		game,
		names = false
	}: {
		game: GameCard;
		/** Writes every name instead of showing avatars. */
		names?: boolean;
	} = $props();

	const MAX_AVATARS = 4;

	let owners = $derived(matchingStore.ownersOf(game));
</script>

{#snippet row(label: string, members: PartyMember[], dimmed: boolean)}
	{@const all = members.map((member) => member.name).join(', ')}
	<div class="flex h-6 items-center justify-between gap-2" title={all}>
		<dt class="truncate text-muted-foreground">{label}</dt>
		<dd class="flex shrink-0 items-center -space-x-1 {dimmed ? 'opacity-50 grayscale' : ''}">
			<span class="sr-only">{all}</span>
			{#each members.slice(0, MAX_AVATARS) as member (member.id)}
				<Avatar
					seed={member.id}
					initials={member.initials}
					url={member.avatar}
					class="h-6 w-6 text-[9px] ring-2 ring-card"
				/>
			{/each}
			{#if members.length > MAX_AVATARS}
				<span class="pl-2.5 tabular-nums" aria-hidden="true">+{members.length - MAX_AVATARS}</span>
			{/if}
		</dd>
	</div>
{/snippet}

{#if names}
	<dl class="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
		<dt class="text-muted-foreground">{m.matching_owners_have()}</dt>
		<dd>{owners.having.map((member) => member.name).join(', ')}</dd>
		<dt class="text-muted-foreground">{m.matching_owners_lack()}</dt>
		<dd>{owners.lacking.map((member) => member.name).join(', ')}</dd>
	</dl>
{:else}
	<dl class="flex flex-col gap-1 text-xs">
		{@render row(m.matching_owners_have(), owners.having, false)}
		{@render row(m.matching_owners_lack(), owners.lacking, true)}
	</dl>
{/if}
