<script lang="ts">
	import { goto } from '$app/navigation';
	import { createMutation } from '@tanstack/svelte-query';
	import { Loader2 } from '@lucide/svelte';
	import AppHeader from '$lib/components/AppHeader.svelte';
	import AccountSection from '$lib/components/account/AccountSection.svelte';
	import CurrencySelect from '$lib/components/account/CurrencySelect.svelte';
	import GamesSection from '$lib/components/account/GamesSection.svelte';
	import ProfileSection from '$lib/components/account/ProfileSection.svelte';
	import StoresSection from '$lib/components/account/StoresSection.svelte';
	import SpecsDialog from '$lib/components/matching/SpecsDialog.svelte';
	import type { SteamCurrency } from '$lib/domain/currency';
	import { DEFAULT_PLAYER_SPECS } from '$lib/domain/specs';
	import * as m from '$lib/paraglide/messages.js';
	import { familyStore } from '$lib/stores/family.svelte';
	import { gameVisibilityStore } from '$lib/stores/game-visibility.svelte';
	import { secondAccountsStore } from '$lib/stores/second-accounts.svelte';
	import { sessionStore } from '$lib/stores/session.svelte';
	import { steamAccessStore } from '$lib/stores/steam-access.svelte';

	let specsOpen = $state(false);
	let specs = $derived(sessionStore.playerSpecs ?? DEFAULT_PLAYER_SPECS);

	const currencyMutation = createMutation(() => ({
		mutationFn: (currency: SteamCurrency | null) => sessionStore.setPreferredCurrency(currency)
	}));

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

				<AccountSection
					title={m.account_prices_title()}
					description={m.account_prices_desc()}
					bodyClass="flex flex-col gap-2"
				>
					<label for="preferred-currency" class="text-[15px] font-semibold">
						{m.account_currency_label()}
					</label>
					<CurrencySelect
						id="preferred-currency"
						value={sessionStore.preferredCurrency}
						onchange={(currency) => currencyMutation.mutate(currency)}
						disabled={currencyMutation.isPending}
						class="w-full max-w-sm"
					/>
					{#if currencyMutation.isError}
						<p role="alert" class="text-[13px] text-red-300">{m.account_currency_error()}</p>
					{/if}
				</AccountSection>

				<AccountSection
					title={m.specs_your_pc()}
					description={m.account_pc_desc()}
					bodyClass="flex items-center justify-between gap-4"
				>
					<span class="flex flex-wrap gap-x-6 gap-y-1 text-[15px]">
						<span>{specs.os}</span>
						<span>{m.account_pc_gpu_tier({ tier: specs.gpuTier })}</span>
						<span>{specs.ramGb} GB RAM</span>
					</span>
					<button type="button" onclick={() => (specsOpen = true)} class="pill-btn">
						{m.common_edit()}
					</button>
				</AccountSection>
				<SpecsDialog bind:open={specsOpen} />

				<AccountSection
					title={m.account_leave_title()}
					bodyClass="flex flex-wrap items-center gap-3"
				>
					<button
						type="button"
						onclick={() => void sessionStore.logout()}
						class="pill-btn is-outline"
					>
						{m.nav_sign_out()}
					</button>
					<button type="button" disabled class="pill-btn is-ghost is-danger">
						{m.account_delete_account()}
					</button>
					<span class="text-[13px] text-muted-foreground">{m.account_soon()}</span>
				</AccountSection>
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
