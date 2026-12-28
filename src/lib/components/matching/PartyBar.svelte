<script lang="ts">
	import Lock from '@lucide/svelte/icons/lock';
	import UserPlus from '@lucide/svelte/icons/user-plus';
	import Avatar from '$lib/components/Avatar.svelte';
	import Tooltip from '$lib/components/Tooltip.svelte';
	import * as m from '$lib/paraglide/messages.js';
	import { friendsStore } from '$lib/stores/friends.svelte';
	import { matchingStore } from '$lib/stores/matching.svelte';

	/** Who is in the group; it opens the list of friends to change it. */
	let { open, ontoggle }: { open: boolean; ontoggle: () => void } = $props();

	const MAX_AVATARS = 6;
	/** With more players than this, only the pictures fit beside the title. */
	const MAX_NAMES = 4;

	let members = $derived(matchingStore.partyMembers);
	let shown = $derived(members.slice(0, MAX_AVATARS));
	let named = $derived(members.length <= MAX_NAMES);

	let tooltip: Tooltip | undefined;
	let name = $state('');
</script>

<button
	type="button"
	onclick={ontoggle}
	aria-expanded={open}
	aria-label="{m.matching_party()}: {members.map((member) => member.name).join(', ')}"
	class="group flex h-11 cursor-pointer items-center rounded-full bg-foreground/8 pr-1.5 pl-1.5 transition-colors hover:bg-foreground/14 aria-expanded:bg-foreground/18"
>
	{#each shown as member (member.id)}
		{@const status = friendsStore.friendStatuses.get(member.id)}
		{@const locked = status === 'private' || status === 'unlinked'}
		<span
			role="presentation"
			class="reveal relative flex items-center gap-2 {named ? 'max-xl:-ml-2 xl:pr-3.5' : '-ml-2'} first:ml-0"
			onpointerenter={(event) => {
				if (event.pointerType !== 'mouse') return;
				name = member.name;
				tooltip?.showSoon(event.currentTarget);
			}}
			onpointerleave={() => tooltip?.hide()}
			onpointerdown={() => tooltip?.hide()}
		>
			<span class="relative">
				<Avatar
					seed={member.id}
					initials={member.initials}
					url={member.avatar}
					background={member.id === 'self' ? 'var(--color-primary)' : undefined}
					class="h-8 w-8 text-xs ring-2 ring-background {locked ? 'opacity-60 grayscale' : ''}"
				/>
				{#if status === 'loading'}
					<span class="refresh-sweep rounded-full" aria-hidden="true"></span>
				{:else if locked}
					<span
						class="absolute -right-1 -bottom-1 grid h-4 w-4 place-items-center rounded-full bg-background text-amber-200"
					>
						<Lock class="h-2.5 w-2.5" aria-hidden="true" />
					</span>
				{/if}
			</span>
			{#if named}
				<span class="max-w-28 truncate text-sm font-medium max-xl:hidden">{member.name}</span>
			{/if}
		</span>
	{/each}
	{#if members.length > MAX_AVATARS}
		<span class="px-1.5 text-xs font-semibold tabular-nums">+{members.length - MAX_AVATARS}</span>
	{/if}
	<span
		class="ml-1 grid h-8 w-8 place-items-center rounded-full bg-foreground/10 text-foreground/80 transition-colors group-hover:text-foreground"
	>
		<UserPlus class="h-4 w-4" aria-hidden="true" />
	</span>
</button>
<Tooltip bind:this={tooltip} text={name} />
