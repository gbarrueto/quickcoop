<script lang="ts">
	import { X } from '@lucide/svelte';
	import Avatar from '$lib/components/Avatar.svelte';
	import Tooltip from '$lib/components/Tooltip.svelte';
	import * as m from '$lib/paraglide/messages.js';
	import { matchingStore, type PartyMember } from '$lib/stores/matching.svelte';
	import type { GameCard } from '$lib/types';

	let {
		game,
		names = false
	}: {
		game: GameCard;
		/** Writes each name next to its avatar and shows everyone, instead of using tooltips. */
		names?: boolean;
	} = $props();

	const MAX_AVATARS = 5;

	let party = $derived(matchingStore.partyFor(game));
	let shown = $derived(names ? party : party.slice(0, MAX_AVATARS));
	let rest = $derived(party.slice(shown.length));

	function describe({ member, has }: { member: PartyMember; has: boolean }): string {
		if (has) return member.name;
		return member.isSelf ? m.matching_you_lack() : m.matching_member_lacks({ name: member.name });
	}

	let tooltip: Tooltip | undefined;
	let tooltipText = $state('');

	function hover(event: PointerEvent & { currentTarget: HTMLElement }, text: string) {
		if (names || event.pointerType !== 'mouse') return;
		tooltipText = text;
		tooltip?.showSoon(event.currentTarget);
	}
</script>

<span class="flex items-center {names ? 'flex-wrap gap-x-4 gap-y-2' : 'h-7 gap-1'}">
	{#each shown as entry (entry.member.id)}
		<span
			class="flex items-center gap-2"
			role="img"
			aria-label={describe(entry)}
			onpointerenter={(event) => hover(event, describe(entry))}
			onpointerleave={() => tooltip?.hide()}
			onpointerdown={() => tooltip?.hide()}
		>
			<span class="relative">
				<Avatar
					seed={entry.member.id}
					initials={entry.member.initials}
					url={entry.member.avatar}
					class="h-6 w-6 text-[9px] {entry.has ? '' : 'opacity-55 grayscale'}"
				/>
				{#if !entry.has}
					<span
						class="absolute -right-0.5 -bottom-0.5 grid h-3 w-3 place-items-center rounded-full bg-amber-200 text-background ring-2 ring-card"
					>
						<X class="h-2 w-2" strokeWidth={4} />
					</span>
				{/if}
			</span>
			{#if names}
				<span class="text-sm {entry.has ? '' : 'text-muted-foreground'}">{entry.member.name}</span>
			{/if}
		</span>
	{/each}
	{#if rest.length > 0}
		{@const others = rest.map(describe).join(', ')}
		<span
			role="img"
			aria-label={others}
			class="px-1 text-xs text-muted-foreground tabular-nums"
			onpointerenter={(event) => hover(event, others)}
			onpointerleave={() => tooltip?.hide()}
			onpointerdown={() => tooltip?.hide()}
		>
			+{rest.length}
		</span>
	{/if}
</span>
<Tooltip bind:this={tooltip} text={tooltipText} />
