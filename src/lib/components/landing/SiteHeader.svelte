<script lang="ts">
	import { Gamepad2, User } from '@lucide/svelte';
	import type { AuthUser } from '$lib/types';

	let {
		currentUser,
		onLoginClick,
		onLogout
	}: {
		currentUser: AuthUser | null;
		onLoginClick: () => void;
		onLogout: () => void;
	} = $props();
</script>

<header class="relative z-30">
	<nav class="fixed top-0 left-0 z-30 w-full bg-black/30 shadow-xl backdrop-blur-xs" aria-label="Primary">
		<div class="flex items-center justify-between px-6 py-4 lg:px-12">
			<a href="/" class="flex items-center gap-2">
				<div class="flex h-10 w-10 items-center justify-center rounded-lg bg-primary">
					<Gamepad2 class="h-6 w-6 text-primary-foreground" />
				</div>
				<span class="text-xl font-bold tracking-tight">QCoop</span>
			</a>

			{#if currentUser}
				<div class="flex items-center gap-2 rounded-full bg-primary/20 py-1 pr-1.5 pl-1">
					<div
						class="flex h-9 w-9 items-center justify-center rounded-full border border-primary/40 bg-primary/50 text-primary-foreground"
					>
						<User class="h-4 w-4" />
					</div>
					<p class="hidden pr-1 text-xs leading-none font-medium sm:block">{currentUser.name}</p>
					<button
						type="button"
						onclick={onLogout}
						class="cursor-pointer rounded-full border border-border bg-background/60 px-3 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-muted"
					>
						Logout
					</button>
				</div>
			{:else}
				<button
					type="button"
					onclick={onLoginClick}
					class="cursor-pointer rounded-md border border-border bg-background/40 px-4 py-2 text-sm font-medium text-foreground transition-colors hover:bg-muted/70"
				>
					Login
				</button>
			{/if}
		</div>
	</nav>
</header>
