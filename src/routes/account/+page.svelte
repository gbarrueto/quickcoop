<script lang="ts">
	import { goto } from '$app/navigation';
	import { Loader2 } from '@lucide/svelte';
	import AppHeader from '$lib/components/AppHeader.svelte';
	import LeaveSection from '$lib/components/account/LeaveSection.svelte';
	import PcSection from '$lib/components/account/PcSection.svelte';
	import ProfileSection from '$lib/components/account/ProfileSection.svelte';
	import GamesSection from '$lib/components/account/GamesSection.svelte';
	import PricesSection from '$lib/components/account/PricesSection.svelte';
	import StoresSection from '$lib/components/account/StoresSection.svelte';
	import * as m from '$lib/paraglide/messages.js';
	import { familyStore } from '$lib/stores/family.svelte';
	import { gameVisibilityStore } from '$lib/stores/game-visibility.svelte';
	import { secondAccountsStore } from '$lib/stores/second-accounts.svelte';
	import { sessionStore } from '$lib/stores/session.svelte';
	import { steamAccessStore } from '$lib/stores/steam-access.svelte';

	// The sign-in request is set once the next page has mounted, so this page's own header doesn't
	// take it on the way out. Only a server answer counts: a failed request is not a sign-out.
	$effect(() => {
		if (sessionStore.serverAnswered && !sessionStore.user) {
			const target = sessionStore.canBeginMatching ? '/lobby' : '/';
			void goto(target, { replaceState: true }).then(() => {
				sessionStore.signInRequested = true;
			});
		}
	});

	$effect(() => gameVisibilityStore.followSession());
	$effect(() => familyStore.followSession());
	$effect(() => secondAccountsStore.followSession());
	$effect(() => steamAccessStore.followSession());
</script>

<svelte:head>
	<title>{m.account_page_title()}</title>
</svelte:head>

<div class="app-screen grained min-h-screen pt-7 pb-16 text-foreground">
	<div class="mx-auto max-w-400 px-5 sm:px-10 lg:px-14">
		<AppHeader />
	</div>

	<div class="mx-auto mt-10 flex max-w-250 flex-col gap-8 px-5 sm:px-10">
		<h1 class="px-1 text-4xl font-bold tracking-tight">{m.nav_account()}</h1>

		<div
			class="flex flex-col gap-14 rounded-3xl bg-surface-raised px-6 py-8 shadow-panel sm:px-10 sm:py-10"
		>
			{#if sessionStore.user}
				<ProfileSection />
				<StoresSection />
				<GamesSection />
				<PricesSection />
				<PcSection />
				<LeaveSection />
			{:else if sessionStore.hydrated && !sessionStore.serverAnswered}
				<p class="flex flex-wrap items-center gap-3 text-sm text-muted-foreground" role="alert">
					{m.account_load_error()}
					<button type="button" class="pill-btn is-sm" onclick={() => sessionStore.hydrate()}>
						{m.account_try_again()}
					</button>
				</p>
			{:else}
				<Loader2
					class="h-5 w-5 animate-spin text-muted-foreground motion-reduce:animate-none"
					aria-label={m.account_loading_aria()}
				/>
			{/if}
		</div>
	</div>
</div>
