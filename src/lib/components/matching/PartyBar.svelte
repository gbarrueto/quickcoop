<script lang="ts">
	import Lock from '~icons/ph/lock-simple-fill';
	import UserPlus from '~icons/ph/user-plus-fill';
	import X from '~icons/ph/x-bold';
	import Avatar from '$lib/components/Avatar.svelte';
	import Tooltip from '$lib/components/Tooltip.svelte';
	import { getInitials, getProfileAvatar, getProfileDisplayName } from '$lib/domain/friends';
	import * as m from '$lib/paraglide/messages.js';
	import { friendsStore } from '$lib/stores/friends.svelte';
	import { sessionStore } from '$lib/stores/session.svelte';

	/** Who is in the group: a click on a friend takes them out, and the last button adds others. */
	let { open, ontoggle }: { open: boolean; ontoggle: () => void } = $props();

	const MAX_FRIENDS = 5;
	/** With more friends than this, only the pictures fit beside the title. */
	const MAX_NAMES = 3;

	// Also friends whose games cannot be read, who are not part of the comparison.
	let friends = $derived(friendsStore.selectedProfiles);
	let shown = $derived(friends.slice(0, MAX_FRIENDS));
	let named = $derived(friends.length <= MAX_NAMES);
	let ownName = $derived(sessionStore.user?.name ?? m.common_you());

	let tooltip: Tooltip | undefined;
	let hint = $state('');

	function handleFriend(event: MouseEvent, profileId: string) {
		tooltip?.hide();
		// A finger sees no cross before touching: it opens the list, where each one has its own.
		if (event instanceof PointerEvent && event.pointerType === 'touch') ontoggle();
		else friendsStore.toggleFriend(profileId);
	}
</script>

<div
	role="group"
	aria-label={m.matching_party()}
	class="flex h-11 items-center rounded-full bg-foreground/8 px-1.5"
>
	<span class="flex items-center gap-2 {named ? 'xl:pr-2' : ''}">
		<Avatar
			seed="self"
			initials={getInitials(ownName)}
			url={sessionStore.user?.profileImage ?? null}
			background="var(--color-primary)"
			class="h-8 w-8 text-xs ring-2 ring-background"
		/>
		<span class={named ? 'text-sm font-medium max-xl:sr-only' : 'sr-only'}>{m.common_you()}</span>
	</span>
	{#each shown as profile (profile.profileId)}
		{@const name = getProfileDisplayName(profile)}
		{@const status = friendsStore.friendStatuses.get(profile.profileId)}
		{@const locked = status === 'private' || status === 'unlinked'}
		<button
			type="button"
			aria-label={m.friends_remove_aria({ name })}
			onclick={(event) => handleFriend(event, profile.profileId)}
			onpointerenter={(event) => {
				if (event.pointerType !== 'mouse') return;
				hint = m.friends_remove_aria({ name });
				tooltip?.showSoon(event.currentTarget);
			}}
			onpointerleave={() => tooltip?.hide()}
			class="reveal group/friend flex cursor-pointer items-center gap-2 rounded-full transition-colors hover:z-10 focus-visible:z-10 {named
				? 'max-xl:-ml-2 xl:py-1 xl:pr-3 xl:pl-1 xl:hover:bg-foreground/12'
				: '-ml-2'}"
		>
			<span class="relative">
				<Avatar
					seed={profile.profileId}
					initials={getInitials(name)}
					url={getProfileAvatar(profile)}
					class="h-8 w-8 text-xs ring-2 ring-background {locked ? 'opacity-60 grayscale' : ''}"
				/>
				<span
					aria-hidden="true"
					class="absolute inset-0 grid place-items-center rounded-full bg-black/70 text-foreground opacity-0 transition-opacity duration-150 group-hover/friend:opacity-100 group-focus-visible/friend:opacity-100"
				>
					<X class="h-4 w-4" />
				</span>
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
				<span class="max-w-28 truncate text-sm font-medium max-xl:hidden">{name}</span>
			{/if}
		</button>
	{/each}
	<button
		type="button"
		onclick={ontoggle}
		aria-expanded={open}
		aria-label={m.matching_party_change()}
		onpointerenter={(event) => {
			if (event.pointerType !== 'mouse') return;
			hint = m.matching_party_change();
			tooltip?.showSoon(event.currentTarget);
		}}
		onpointerleave={() => tooltip?.hide()}
		onpointerdown={() => tooltip?.hide()}
		class="ml-1 flex h-8 min-w-8 cursor-pointer items-center justify-center gap-1 rounded-full bg-foreground/10 px-2 text-foreground/80 transition-colors hover:bg-foreground/18 hover:text-foreground aria-expanded:bg-foreground/22"
	>
		{#if friends.length > MAX_FRIENDS}
			<span class="text-xs font-semibold tabular-nums">+{friends.length - MAX_FRIENDS}</span>
		{/if}
		<UserPlus class="h-4 w-4" aria-hidden="true" />
	</button>
</div>
<Tooltip bind:this={tooltip} text={hint} />
