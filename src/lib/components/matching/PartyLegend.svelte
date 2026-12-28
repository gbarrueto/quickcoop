<script lang="ts">
	import Avatar from '$lib/components/Avatar.svelte';
	import Tooltip from '$lib/components/Tooltip.svelte';
	import * as m from '$lib/paraglide/messages.js';
	import { matchingStore } from '$lib/stores/matching.svelte';
	import OwnershipMark from './OwnershipMark.svelte';

	let {
		highlighted = $bindable()
	}: {
		/** The player whose missing games stand out: the one under the pointer, or else the chosen one. */
		highlighted: string | null;
	} = $props();

	let chosen = $state<string | null>(null);
	let hovered = $state<string | null>(null);
	let members = $derived(matchingStore.partyMembers);

	$effect(() => {
		const id = hovered ?? chosen;
		highlighted = members.some((member) => member.id === id) ? id : null;
	});
	$effect(() => () => (highlighted = null));

	let tooltip: Tooltip | undefined;
	let name = $state('');
</script>

<ul class="flex flex-wrap gap-0.5" aria-label={m.matching_not_owned()}>
	{#each members as member (member.id)}
		<li>
			<button
				type="button"
				aria-label={member.name}
				aria-pressed={chosen === member.id}
				onclick={() => (chosen = chosen === member.id ? null : member.id)}
				onpointerenter={(event) => {
					if (event.pointerType !== 'mouse') return;
					hovered = member.id;
					name = member.name;
					tooltip?.show(event.currentTarget);
				}}
				onpointerleave={() => {
					hovered = null;
					tooltip?.hide();
				}}
				onfocus={(event) => {
					if (!event.currentTarget.matches(':focus-visible')) return;
					name = member.name;
					tooltip?.show(event.currentTarget);
				}}
				onblur={() => tooltip?.hide()}
				class="flex cursor-pointer flex-col items-center gap-1.5 rounded-lg p-1.5 transition-colors hover:bg-foreground/10 aria-pressed:bg-foreground/16"
			>
				<Avatar
					seed={member.id}
					initials={member.initials}
					url={member.avatar}
					background={member.id === 'self' ? 'var(--color-primary)' : undefined}
					class="h-8 w-8 text-xs"
				/>
				<OwnershipMark has={chosen !== member.id} class="w-full" />
			</button>
		</li>
	{/each}
</ul>
<Tooltip bind:this={tooltip} text={name} />
