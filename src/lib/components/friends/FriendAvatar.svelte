<script lang="ts">
	import { hashIdFromString } from '$lib/domain/matching';
	import { getInitials, getProfileAvatar, getProfileDisplayName } from '$lib/stores/matching.svelte';
	import type { FriendProfile } from '$lib/types';

	let { profile }: { profile: FriendProfile } = $props();

	let broken = $state(false);
	let avatarUrl = $derived(getProfileAvatar(profile));
</script>

<span
	aria-hidden="true"
	class="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-full text-sm font-semibold text-white shadow-inset-highlight"
	style="background: oklch(44% 0.13 {hashIdFromString(profile.profileId) % 360})"
>
	{#if avatarUrl && !broken}
		<img
			src={avatarUrl}
			alt=""
			loading="lazy"
			class="h-full w-full object-cover"
			onerror={() => (broken = true)}
		/>
	{:else}
		{getInitials(getProfileDisplayName(profile))}
	{/if}
</span>
