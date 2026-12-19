<script lang="ts">
	import type { Snippet } from 'svelte';
	import { Gamepad2 } from '@lucide/svelte';
	import LanguageSelect from '$lib/components/LanguageSelect.svelte';
	import AuthDialog from '$lib/components/landing/AuthDialog.svelte';
	import { getInitials } from '$lib/domain/friends';
	import * as m from '$lib/paraglide/messages.js';
	import { sessionStore } from '$lib/stores/session.svelte';

	let { actions }: { actions?: Snippet } = $props();

	let authOpen = $state(false);

	$effect(() => {
		if (!sessionStore.signInRequested || !sessionStore.hydrated) return;
		sessionStore.signInRequested = false;
		if (!sessionStore.user) authOpen = true;
	});
</script>

<header class="relative z-10 flex items-center justify-between gap-4">
	<a href={sessionStore.canBeginMatching ? '/lobby' : '/'} class="flex items-center gap-2">
		<span class="flex h-10 w-10 items-center justify-center rounded-lg bg-primary">
			<Gamepad2 class="h-6 w-6 text-primary-foreground" />
		</span>
		<span class="text-xl font-bold tracking-tight">QCoop</span>
	</a>

	<nav aria-label={m.nav_primary()} class="flex items-center gap-1 sm:gap-2">
		{@render actions?.()}
		<LanguageSelect />
		{#if sessionStore.user}
			<a href="/account" class="nav-link">{m.nav_account()}</a>
		{/if}
		{#if !sessionStore.hydrated}
			<!-- Until the session answers, show neither state: no "Sign in" flash for signed-in users. -->
			<span class="ml-2 h-9 w-9" aria-hidden="true"></span>
		{:else if sessionStore.user}
			<button type="button" onclick={() => void sessionStore.logout()} class="nav-link">
				{m.nav_sign_out()}
			</button>
			<span
				title={sessionStore.user.name}
				aria-hidden="true"
				class="ml-2 flex h-9 w-9 items-center justify-center rounded-full bg-primary text-sm font-semibold shadow-inset-highlight"
			>
				{getInitials(sessionStore.user.name)}
			</span>
		{:else}
			<button
				type="button"
				onclick={() => (authOpen = true)}
				class="ml-2 h-9 cursor-pointer rounded-full bg-foreground/10 px-4 text-sm font-medium whitespace-nowrap transition-colors hover:bg-foreground/15 active:bg-foreground/20"
			>
				{m.nav_sign_in()}
			</button>
		{/if}
	</nav>
</header>

<AuthDialog bind:open={authOpen} />
