<script lang="ts">
	import { afterNavigate, goto } from '$app/navigation';
	import { createMutation } from '@tanstack/svelte-query';
	import ArrowLeft from '@lucide/svelte/icons/arrow-left';
	import Loader2 from '@lucide/svelte/icons/loader-circle';
	import Settings2 from '@lucide/svelte/icons/settings-2';
	import IconButton from '$lib/components/IconButton.svelte';
	import AppHeader from '$lib/components/AppHeader.svelte';
	import AccountSection from '$lib/components/account/AccountSection.svelte';
	import CurrencySelect from '$lib/components/account/CurrencySelect.svelte';
	import DeleteAccountDialog from '$lib/components/account/DeleteAccountDialog.svelte';
	import GamesSection from '$lib/components/account/GamesSection.svelte';
	import ProfileSection from '$lib/components/account/ProfileSection.svelte';
	import StoresSection from '$lib/components/account/StoresSection.svelte';
	import type { SteamCurrency } from '$lib/domain/currency';
	import { DEFAULT_PLAYER_SPECS } from '$lib/domain/specs';
	import * as m from '$lib/paraglide/messages.js';
	import { sessionStore } from '$lib/stores/session.svelte';

	let specs = $derived(sessionStore.playerSpecs ?? DEFAULT_PLAYER_SPECS);
	let deleteDialogOpen = $state(false);

	let cameFromMatching = $state(false);
	afterNavigate(({ from }) => {
		cameFromMatching = from?.url.pathname === '/matching';
	});
	let back = $derived(
		!sessionStore.canBeginMatching
			? { href: '/', label: m.account_back_home() }
			: cameFromMatching
				? { href: '/matching', label: m.account_back_games() }
				: { href: '/lobby', label: m.account_back_players() }
	);

	const currencyMutation = createMutation(() => ({
		mutationFn: (currency: SteamCurrency | null) => sessionStore.setPreferredCurrency(currency)
	}));

	// Only a server answer counts: a failed request is not a sign-out.
	$effect(() => {
		if (sessionStore.serverAnswered && !sessionStore.user) {
			const target = sessionStore.canBeginMatching ? '/lobby' : '/';
			void goto(target, { replaceState: true }).then(() => {
				if (!sessionStore.user) sessionStore.activeDialog = 'auth';
			});
		}
	});
</script>

<svelte:head>
	<title>{m.account_page_title()}</title>
</svelte:head>

<div class="app-screen grained min-h-screen pb-16 text-foreground">
	<AppHeader />

	<div class="mx-auto mt-10 flex max-w-250 flex-col gap-8 px-5 sm:px-10">
		<div class="flex items-center gap-2">
			<IconButton label={back.label} icon={ArrowLeft} href={back.href} />
			<h1 class="text-4xl font-bold tracking-tight">{m.nav_account()}</h1>
		</div>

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
					<IconButton
						label={m.specs_edit()}
						icon={Settings2}
						onclick={() => (sessionStore.activeDialog = 'specs')}
					/>
				</AccountSection>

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
					<button
						type="button"
						onclick={() => (deleteDialogOpen = true)}
						class="pill-btn is-ghost is-danger"
					>
						{m.account_delete_account()}
					</button>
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

<DeleteAccountDialog bind:open={deleteDialogOpen} />
