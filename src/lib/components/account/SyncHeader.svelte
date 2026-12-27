<script lang="ts">
	import Avatar from '$lib/components/Avatar.svelte';
	import { getInitials } from '$lib/domain/friends';

	let {
		title,
		subtitle,
		account,
		icon
	}: {
		title: string;
		subtitle: string;
		/** The account to draw, or null to show the store's logo. */
		account: { id: string; name: string; avatar: string | null } | null;
		/** The store's logo. */
		icon: string;
	} = $props();
</script>

<div class="flex items-center gap-3 pr-8">
	{#if account}
		<Avatar
			seed={account.id}
			initials={getInitials(account.name)}
			url={account.avatar}
			class="h-12 w-12 text-base ring-2 ring-secondary/60"
		/>
	{:else}
		<span
			class="grid h-12 w-12 shrink-0 place-items-center overflow-hidden rounded-full bg-foreground ring-2 ring-secondary/60"
		>
			<img src={icon} alt="" class="h-full w-full" />
		</span>
	{/if}
	<div class="flex min-w-0 flex-col gap-0.5">
		<h2 class="text-lg font-semibold">{title}</h2>
		<p class="text-sm text-muted-foreground">{subtitle}</p>
	</div>
</div>
