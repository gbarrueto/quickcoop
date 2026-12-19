<script lang="ts">
	import Modal from '$lib/components/Modal.svelte';
	import EpicSyncFlow from '$lib/components/landing/EpicSyncFlow.svelte';
	import SteamSignInButton from '$lib/components/landing/SteamSignInButton.svelte';
	import { EpicConnectFlow } from '$lib/components/landing/epic-connect-flow.svelte';
	import { STORES, type AccountStore } from '$lib/platforms';
	import * as m from '$lib/paraglide/messages.js';
	import { secondAccountsStore } from '$lib/stores/second-accounts.svelte';

	let {
		open = $bindable(false),
		store,
		updating = null
	}: {
		open: boolean;
		store: AccountStore;
		/** The name of the second Epic account being read again, if any. */
		updating?: string | null;
	} = $props();

	let steamError = $state<string | null>(null);

	const epic = new EpicConnectFlow(() => open, {
		submit: (code) => secondAccountsStore.addEpic(code),
		connected: () => false
	});

	$effect(() => {
		if (epic.syncNotice) open = false;
	});

	let storeName = $derived(STORES[store].name);
	let title = $derived(
		updating ? m.second_update_title({ name: updating }) : m.second_add_title({ store: storeName })
	);

	async function signInWithSteam() {
		const { added, error } = await secondAccountsStore.addSteam();
		steamError = error;
		if (added) open = false;
	}

	function handleClose() {
		steamError = null;
		secondAccountsStore.error = null;
		epic.reset();
	}
</script>

<Modal bind:open maxWidthClass="max-w-xl" onClose={handleClose}>
	<div class="bg-primary/20 pt-6 pb-6 text-center">
		<div class="flex flex-col items-center gap-2">
			<img
				class="h-10 w-10 rounded-full bg-primary/10 shadow-lg shadow-primary/15"
				src={STORES[store].icon}
				alt=""
			/>
			<h2 class="text-lg font-semibold">{title}</h2>
		</div>
	</div>

	<div class="space-y-5 px-6 py-6">
		<p class="text-sm text-muted-foreground">
			{m.second_desc_prefix()}
			<strong class="hl-safe">{m.second_desc_hl()}</strong>.
		</p>
		<p class="text-sm text-muted-foreground">
			<strong class="hl-caution">{m.second_browser_warn({ store: storeName })}</strong>
			{store === 'steam' ? m.second_signout_steam() : m.second_signout_epic()}
		</p>

		{#if store === 'steam'}
			<SteamSignInButton
				waiting={secondAccountsStore.busy === 'steam'}
				onclick={() => void signInWithSteam()}
			/>
		{:else}
			<EpicSyncFlow flow={epic} libraryOnly />
		{/if}

		{#if steamError || epic.error}
			<p
				class="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-red-300"
			>
				{steamError ?? epic.error}
			</p>
		{/if}
	</div>
</Modal>
