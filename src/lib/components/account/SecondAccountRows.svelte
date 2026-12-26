<script lang="ts">
	import Plus from '@lucide/svelte/icons/plus';
	import RefreshCw from '@lucide/svelte/icons/refresh-cw';
	import IconButton from '$lib/components/IconButton.svelte';
	import TimedNotice from '$lib/components/TimedNotice.svelte';
	import type { SecondAccount } from '$lib/api-client';
	import { formatGamesUpdated } from '$lib/format';
	import { MAX_SECONDARY_ACCOUNTS, STORES, type AccountStore } from '$lib/platforms';
	import * as m from '$lib/paraglide/messages.js';
	import { secondAccountsStore } from '$lib/stores/second-accounts.svelte';
	import DisconnectControl from './DisconnectControl.svelte';
	import StoreConnectDialog from '$lib/components/landing/StoreConnectDialog.svelte';
	import SecondSteamDialog from './SecondSteamDialog.svelte';

	let { store }: { store: AccountStore } = $props();

	let dialogOpen = $state(false);
	/** The account being read again, or null when adding a new one. */
	let updating = $state<SecondAccount | null>(null);

	let accounts = $derived(secondAccountsStore.of(store));
	let full = $derived(accounts.length >= MAX_SECONDARY_ACCOUNTS);

	function nameOf(account: SecondAccount): string {
		return account.displayName ?? account.accountId;
	}

	/** What the last read of an account saw, or null when it is not known yet. */
	function statusOf(account: SecondAccount) {
		if (account.store === 'steam') return secondAccountsStore.steamStatus(account);
		return { hidden: false as const, games: account.gamesCount ?? 0, at: account.lastSyncedAt };
	}

	/** Confirms the account just added or updated in this store, once its games are read. */
	let addedNotice = $derived.by(() => {
		const last = secondAccountsStore.lastAdded;
		const account = accounts.find((a) => a.id === last?.id);
		if (!last || !account) return null;
		const displayName = nameOf(account);
		const name = last.updated
			? m.second_notice_updated({ name: displayName })
			: m.second_notice_added({ name: displayName });
		if (secondAccountsStore.loadingLibraries[account.id])
			return { name, rest: m.second_notice_reading(), done: false };
		const count = secondAccountsStore.libraries[account.id]?.length ?? account.gamesCount ?? 0;
		return { name, rest: m.second_notice_counted({ count }), done: true };
	});

	function open(account: SecondAccount | null) {
		secondAccountsStore.lastAdded = null;
		updating = account;
		dialogOpen = true;
	}
</script>

{#each accounts as account (account.id)}
	{@const status = statusOf(account)}
	<div class="flex items-center justify-between gap-4 pl-10.5">
		<span class="flex min-w-0 flex-col gap-0.5">
			<span class="truncate text-sm">{nameOf(account)}</span>
			{#if status?.hidden}
				<span class="text-[13px] text-amber-200">{m.lobby_private_library_one()}</span>
			{:else if status}
				<span class="text-[13px] text-muted-foreground">
					{formatGamesUpdated(status.games, status.at)}
				</span>
			{:else}
				<span class="text-[13px] text-muted-foreground">{m.second_label()}</span>
			{/if}
		</span>
		<span class="flex shrink-0 items-center gap-1">
			<IconButton
				label={m.account_update_target({ name: nameOf(account) })}
				icon={RefreshCw}
				attention={status?.hidden ? m.account_access_incomplete() : undefined}
				onclick={() => open(account)}
			/>
			<DisconnectControl
				storeName={nameOf(account)}
				action="remove"
				onDisconnect={() => secondAccountsStore.remove(account.id)}
			/>
		</span>
	</div>
{/each}

<div class="flex items-center justify-between gap-4 pl-10.5">
	<span class="flex flex-col gap-0.5">
		<span class="text-sm">{m.second_label()}</span>
		<span class="text-[13px] text-muted-foreground">
			{full
				? m.second_max_desc({ max: MAX_SECONDARY_ACCOUNTS })
				: m.second_add_desc({ store: STORES[store].shortName })}
		</span>
	</span>
	<IconButton
		label={m.second_add_target({ store: STORES[store].shortName })}
		icon={Plus}
		onclick={() => open(null)}
		disabled={full || secondAccountsStore.loadingList}
	/>
</div>

{#if secondAccountsStore.error && !dialogOpen}
	<p class="pl-10.5 text-[13px] text-red-300">{secondAccountsStore.error}</p>
{:else if addedNotice}
	{#key secondAccountsStore.lastAdded}
		<TimedNotice
			timed={addedNotice.done}
			onexpire={() => (secondAccountsStore.lastAdded = null)}
			class="ml-10.5 text-[13px] text-muted-foreground {addedNotice.done ? 'pb-1.5' : ''}"
		>
			<strong class="hl">{addedNotice.name}</strong>
			{addedNotice.rest}
		</TimedNotice>
	{/key}
{/if}

{#if store === 'steam'}
	<SecondSteamDialog bind:open={dialogOpen} {updating} />
{:else}
	<StoreConnectDialog
		bind:open={dialogOpen}
		mode="secondary"
		updating={updating ? nameOf(updating) : null}
	/>
{/if}
