<script lang="ts">
	import type { Snippet } from 'svelte';
	import Avatar from '$lib/components/Avatar.svelte';
	import { getInitials, getProfileAvatar, getProfileDisplayName } from '$lib/domain/friends';
	import * as m from '$lib/paraglide/messages.js';
	import { isAccountStore, STORES, type AccountStore } from '$lib/platforms';
	import type { FriendProfile } from '$lib/types';

	let { profile, status }: { profile: FriendProfile; status?: Snippet } = $props();

	let name = $derived(getProfileDisplayName(profile));
	let qcoop = $derived(profile.identities.find((id) => id.qcoopUserId));
	let stores = $derived.by(() => {
		const counts = new Map<AccountStore, number>();
		for (const id of profile.identities) {
			if (isAccountStore(id.platform)) {
				counts.set(id.platform, (counts.get(id.platform) ?? 0) + 1);
			}
		}
		return [...counts].map(([platform, count]) => ({
			src: STORES[platform].icon,
			alt: STORES[platform].name,
			count
		}));
	});
</script>

<Avatar
	seed={profile.profileId}
	initials={getInitials(name)}
	url={getProfileAvatar(profile)}
	class="h-9 w-9 text-sm text-white shadow-inset-highlight"
/>
<span class="flex min-w-0 flex-1 flex-col gap-0.5 text-left">
	<span class="flex items-center gap-2">
		<span class="truncate text-[15px] font-medium">{name}</span>
		{#each stores as store (store.alt)}
			{@const label =
				store.count > 1
					? m.friends_store_accounts_count({ store: store.alt, count: store.count })
					: store.alt}
			<span class="relative flex shrink-0" title={label}>
				<img src={store.src} alt={label} class="h-3.25 w-3.25 opacity-75 invert" />
				{#if store.count > 1}
					<span
						aria-hidden="true"
						class="absolute top-full left-1/2 -translate-x-1/2 text-[10px] leading-none font-semibold text-muted-foreground"
					>
						+
					</span>
				{/if}
			</span>
		{/each}
		{#if qcoop}
			<span
				title={qcoop.qcoopUsername
					? m.friends_qcoop_user_title({ name: qcoop.qcoopUsername })
					: undefined}
				class="shrink-0 rounded-full bg-secondary/15 px-1.5 py-0.5 text-[11px] leading-none font-medium text-secondary"
			>
				QCoop
			</span>
		{/if}
	</span>
	{@render status?.()}
</span>
