<script lang="ts">
	import type { SecondAccount } from '$lib/api-client';
	import { MAX_SECONDARY_ACCOUNTS, STORES, type AccountStore } from '$lib/platforms';
	import { secondAccountsStore } from '$lib/stores/second-accounts.svelte';
	import DisconnectControl from './DisconnectControl.svelte';
	import SecondAccountDialog from './SecondAccountDialog.svelte';

	let { store }: { store: AccountStore } = $props();

	let dialogOpen = $state(false);
	/** The Epic account being read again, or null when adding a new one. */
	let updating = $state<SecondAccount | null>(null);

	let accounts = $derived(secondAccountsStore.of(store));
	let full = $derived(accounts.length >= MAX_SECONDARY_ACCOUNTS);

	const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });

	function nameOf(account: SecondAccount): string {
		return account.displayName ?? account.accountId;
	}

	function open(account: SecondAccount | null) {
		updating = account;
		dialogOpen = true;
	}
</script>

{#each accounts as account (account.id)}
	<div class="flex items-center justify-between gap-4 pl-10.5">
		<span class="flex min-w-0 flex-col gap-0.5">
			<span class="truncate text-sm">{nameOf(account)}</span>
			{#if secondAccountsStore.privateAccounts.includes(account)}
				<span class="text-[13px] text-amber-200">Private library</span>
			{:else if account.gamesCount !== null}
				<span class="text-[13px] text-muted-foreground">
					{account.gamesCount} games, updated {dateFormat.format(account.lastSyncedAt)}
				</span>
			{:else}
				<span class="text-[13px] text-muted-foreground">Second account</span>
			{/if}
		</span>
		<span class="flex shrink-0 items-center gap-2">
			{#if store === 'epic'}
				<button type="button" onclick={() => open(account)} class="pill-btn">Update</button>
			{/if}
			<DisconnectControl
				storeName={nameOf(account)}
				label="Remove"
				onDisconnect={() => secondAccountsStore.remove(account.id)}
			/>
		</span>
	</div>
{/each}

<div class="flex items-center justify-between gap-4 pl-10.5">
	<span class="flex flex-col gap-0.5">
		<span class="text-sm">Second account</span>
		<span class="text-[13px] text-muted-foreground">
			{full
				? `Up to ${MAX_SECONDARY_ACCOUNTS} per store`
				: `Adds the games of another ${STORES[store].shortName} account`}
		</span>
	</span>
	<button
		type="button"
		onclick={() => open(null)}
		disabled={full || secondAccountsStore.loadingList}
		class="pill-btn"
	>
		Add
	</button>
</div>

{#if secondAccountsStore.error && !dialogOpen}
	<p class="pl-10.5 text-[13px] text-red-300">{secondAccountsStore.error}</p>
{/if}

<SecondAccountDialog
	bind:open={dialogOpen}
	{store}
	updating={updating ? nameOf(updating) : null}
/>
