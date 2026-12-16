<script lang="ts">
	import { onMount } from 'svelte';
	import Modal from '$lib/components/Modal.svelte';
	import EpicCodeEntry from '$lib/components/landing/EpicCodeEntry.svelte';
	import EpicSyncProgress from '$lib/components/landing/EpicSyncProgress.svelte';
	import EpicSyncSteps from '$lib/components/landing/EpicSyncSteps.svelte';
	import { EpicConnectFlow } from '$lib/components/landing/epic-connect-flow.svelte';
	import { STORES, type AccountStore } from '$lib/platforms';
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

	onMount(() => epic.listen());

	// A second Epic account that synced is listed in Stores; the dialog has nothing more to show.
	$effect(() => {
		if (epic.syncNotice) open = false;
	});

	let storeName = $derived(STORES[store].name);
	let title = $derived(updating ? `Update ${updating}` : `Add an additional ${storeName} account`);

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
			Its games count as yours when you match.
			<strong class="hl-safe">Friends and sign-in stay with your main account</strong>.
		</p>
		<p class="text-sm text-muted-foreground">
			<strong class="hl-caution"
				>{storeName} signs in with the account already open in this browser.</strong
			>
			{#if store === 'steam'}
				Sign out of Steam on steamcommunity.com first, then sign in here with the other account.
			{:else}
				Sign out on epicgames.com first, then sign in here with the other account.
			{/if}
		</p>

		{#if store === 'steam'}
			<div class="flex flex-col items-center gap-3">
				<button
					type="button"
					onclick={() => void signInWithSteam()}
					disabled={secondAccountsStore.busy === 'steam'}
					class="inline-flex cursor-pointer items-center justify-center overflow-hidden rounded-md border border-border bg-[#171a21] transition-opacity hover:opacity-90 disabled:opacity-60"
				>
					<img src="/sits_01.png" alt="Sign in with Steam" width="180" height="42" />
				</button>
				{#if secondAccountsStore.busy === 'steam'}
					<p class="text-sm text-primary">Waiting for Steam</p>
				{/if}
			</div>
		{:else}
			<EpicSyncSteps extensionAvailable={epic.extensionAvailable} libraryOnly />
			<EpicSyncProgress flow={epic} />
			{#if epic.showCodeInput}
				<EpicCodeEntry flow={epic} />
			{/if}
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
