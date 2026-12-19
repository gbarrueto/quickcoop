<script lang="ts">
	import { Users, X } from '@lucide/svelte';
	import FriendList from '$lib/components/friends/FriendList.svelte';
	import * as m from '$lib/paraglide/messages.js';
	import { friendsStore } from '$lib/stores/friends.svelte';

	let {
		open = false,
		onClose
	}: {
		open: boolean;
		onClose: () => void;
	} = $props();
</script>

<aside
	aria-label={m.friends_drawer_aria()}
	class="absolute top-0 right-0 z-30 flex h-full w-full max-w-sm flex-col rounded-r-2xl border-l border-border/80 bg-card/95 shadow-2xl backdrop-blur-xl transition-transform duration-300 ease-out {open
		? 'translate-x-0'
		: 'pointer-events-none translate-x-full'}"
>
	<header class="flex items-center justify-between gap-2 border-b border-border/60 px-4 py-3">
		<div class="flex items-center gap-2">
			<Users class="h-4 w-4 text-secondary" />
			<h3 class="text-sm font-semibold text-foreground">{m.lobby_friends()}</h3>
			{#if friendsStore.selectedProfiles.length > 0}
				<span
					class="rounded-full bg-secondary/20 px-2 py-0.5 text-[11px] font-semibold text-secondary"
				>
					{friendsStore.selectedProfiles.length === 1
						? m.friends_selected_one()
						: m.friends_selected_count({ count: friendsStore.selectedProfiles.length })}
				</span>
			{/if}
		</div>

		<div class="flex items-center gap-1.5">
			{#if friendsStore.selectedProfiles.length > 0}
				<button
					type="button"
					onclick={() => friendsStore.clearSelectedFriends()}
					class="rounded-md px-2 py-1 text-xs text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground"
				>
					{m.friends_clear()}
				</button>
			{/if}
			<button
				type="button"
				onclick={onClose}
				aria-label={m.friends_close_aria()}
				class="rounded-full p-1 text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground"
			>
				<X class="h-4 w-4" />
			</button>
		</div>
	</header>

	<div class="flex min-h-0 flex-1 flex-col p-4">
		<FriendList />
	</div>
</aside>
