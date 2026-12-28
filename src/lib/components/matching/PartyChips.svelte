<script lang="ts">
	import X from '~icons/ph/x-bold';
	import Avatar from '$lib/components/Avatar.svelte';
	import { getInitials, getProfileAvatar, getProfileDisplayName } from '$lib/domain/friends';
	import * as m from '$lib/paraglide/messages.js';
	import { friendsStore } from '$lib/stores/friends.svelte';
</script>

<!-- The chosen friends, over the full list, each with its way out. -->
{#if friendsStore.selectedProfiles.length > 0}
	<ul aria-label={m.matching_party()} class="flex flex-wrap gap-1.5 pb-4">
		{#each friendsStore.selectedProfiles as profile (profile.profileId)}
			{@const name = getProfileDisplayName(profile)}
			<li>
				<button
					type="button"
					onclick={() => friendsStore.toggleFriend(profile.profileId)}
					aria-label={m.friends_remove_aria({ name })}
					class="flex h-9 cursor-pointer items-center gap-2 rounded-full bg-foreground/10 pr-3 pl-1 transition-colors hover:bg-foreground/18"
				>
					<Avatar
						seed={profile.profileId}
						initials={getInitials(name)}
						url={getProfileAvatar(profile)}
						class="h-7 w-7 text-[11px]"
					/>
					<span class="max-w-32 truncate text-sm font-medium">{name}</span>
					<X class="h-3 w-3 text-foreground/70" aria-hidden="true" />
				</button>
			</li>
		{/each}
	</ul>
{/if}
