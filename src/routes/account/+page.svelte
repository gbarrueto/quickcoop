<script lang="ts">
	import { goto } from '$app/navigation';
	import Settings2 from '~icons/ph/sliders-horizontal-bold';
	import IconButton from '$lib/components/IconButton.svelte';
	import AppHeader from '$lib/components/AppHeader.svelte';
	import Avatar from '$lib/components/Avatar.svelte';
	import AccountSkeleton from '$lib/components/account/AccountSkeleton.svelte';
	import AccountSection from '$lib/components/account/AccountSection.svelte';
	import CurrencySelect from '$lib/components/account/CurrencySelect.svelte';
	import DeleteAccountDialog from '$lib/components/account/DeleteAccountDialog.svelte';
	import GamesSection from '$lib/components/account/GamesSection.svelte';
	import ProfileSection from '$lib/components/account/ProfileSection.svelte';
	import StoresSection from '$lib/components/account/StoresSection.svelte';
	import { getInitials } from '$lib/domain/friends';
	import { DEFAULT_PLAYER_SPECS } from '$lib/domain/specs';
	import * as m from '$lib/paraglide/messages.js';
	import { sessionStore } from '$lib/stores/session.svelte';

	let specs = $derived(sessionStore.playerSpecs ?? DEFAULT_PLAYER_SPECS);
	let deleteDialogOpen = $state(false);

	// Only a server answer counts: a failed request is not a sign-out.
	$effect(() => {
		if (sessionStore.serverAnswered && !sessionStore.user) {
			const target = sessionStore.canBeginMatching ? '/lobby' : '/';
			void goto(target, { replaceState: true }).then(() => {
				if (!sessionStore.user) sessionStore.openAuth();
			});
		}
	});
</script>

<svelte:head>
	<title>{m.account_page_title()}</title>
</svelte:head>

<div class="app-screen slant-page min-h-screen text-foreground">
	<AppHeader />

	<div class="account-hero">
		<div class="mx-auto flex max-w-250 items-center gap-5 px-5 sm:gap-6 sm:px-10">
			{#if sessionStore.user}
				<Avatar
					seed={sessionStore.user.id}
					initials={getInitials(sessionStore.user.name)}
					url={sessionStore.user.profileImage}
					background="var(--color-secondary)"
					class="h-20 w-20 text-3xl text-background ring-4 ring-background/40 sm:h-24 sm:w-24"
				/>
			{:else}
				<span class="skeleton h-20 w-20 rounded-full sm:h-24 sm:w-24" aria-hidden="true"></span>
			{/if}
			<div class="flex min-w-0 flex-col gap-1">
				<h1 class="text-4xl font-bold tracking-tight sm:text-5xl">{m.nav_account()}</h1>
				{#if sessionStore.user}
					<p class="truncate text-lg text-foreground/80">{sessionStore.user.name}</p>
				{:else}
					<span class="skeleton my-1 h-5 w-36" aria-hidden="true"></span>
				{/if}
			</div>
		</div>
	</div>

	<main class="relative mx-auto max-w-250 px-5 pb-20 sm:px-10">
		<div class="account-sections">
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
						onchange={(currency) => void sessionStore.setPreferredCurrency(currency)}
						class="w-full max-w-sm"
					/>
					{#if sessionStore.preferredCurrencyError}
						<p role="alert" class="text-[13px] text-red-300">{sessionStore.preferredCurrencyError}</p>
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
						{#if sessionStore.specsError}
							<span role="alert" class="w-full text-[13px] text-red-300">{sessionStore.specsError}</span>
						{/if}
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
				<AccountSkeleton />
			{/if}
		</div>
	</main>
</div>

<DeleteAccountDialog bind:open={deleteDialogOpen} />
