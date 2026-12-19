<script lang="ts">
	import type { Snippet } from 'svelte';
	import Avatar from '$lib/components/Avatar.svelte';
	import StoreIcons from './StoreIcons.svelte';
	import { getInitials, getProfileAvatar, getProfileDisplayName } from '$lib/domain/friends';
	import * as m from '$lib/paraglide/messages.js';
	import type { FriendProfile } from '$lib/types';

	let { profile, status }: { profile: FriendProfile; status?: Snippet } = $props();

	let name = $derived(getProfileDisplayName(profile));
	let qcoop = $derived(profile.identities.find((id) => id.qcoopUserId));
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
		<StoreIcons identities={profile.identities} />
		{#if qcoop}
			<span
				title={qcoop.qcoopUsername ? m.friends_qcoop_user_title({ name: qcoop.qcoopUsername }) : undefined}
				class="shrink-0 rounded-full bg-secondary/15 px-1.5 py-0.5 text-[11px] leading-none font-medium text-secondary"
			>
				QCoop
			</span>
		{/if}
	</span>
	{@render status?.()}
</span>
