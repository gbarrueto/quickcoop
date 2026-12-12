<script lang="ts">
	import { Gamepad2 } from '@lucide/svelte';
	import { getInitials } from '$lib/stores/matching.svelte';
	import { sessionStore } from '$lib/stores/session.svelte';
</script>

<header class="relative z-10 flex items-center justify-between gap-4">
	<a href="/lobby" class="flex items-center gap-2">
		<span class="flex h-10 w-10 items-center justify-center rounded-lg bg-primary">
			<Gamepad2 class="h-6 w-6 text-primary-foreground" />
		</span>
		<span class="text-xl font-bold tracking-tight">QCoop</span>
	</a>

	<div class="flex items-center gap-4">
		<a href="/account" class="text-sm text-foreground/80 transition-colors hover:text-foreground">
			Account
		</a>
		{#if sessionStore.user}
			<span
				aria-hidden="true"
				class="flex h-9 w-9 items-center justify-center rounded-full bg-primary text-sm font-semibold shadow-inset-highlight"
			>
				{getInitials(sessionStore.user.name)}
			</span>
		{/if}
	</div>
</header>
