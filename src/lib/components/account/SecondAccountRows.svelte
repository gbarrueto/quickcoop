<script lang="ts">
	import HelpLink from '$lib/components/help/HelpLink.svelte';
	import TimedNotice from '$lib/components/TimedNotice.svelte';
	import type { SecondAccount } from '$lib/api-client';
	import { MAX_SECONDARY_ACCOUNTS, STORES, type AccountStore } from '$lib/platforms';
	import * as m from '$lib/paraglide/messages.js';
	import { getLocale } from '$lib/paraglide/runtime.js';
	import { secondAccountsStore } from '$lib/stores/second-accounts.svelte';
	import DisconnectControl from './DisconnectControl.svelte';
	import SecondAccountDialog from './SecondAccountDialog.svelte';

	let { store }: { store: AccountStore } = $props();

	let dialogOpen = $state(false);
	/** The Epic account being read again, or null when adding a new one. */
	let updating = $state<SecondAccount | null>(null);

	let accounts = $derived(secondAccountsStore.of(store));
	let full = $derived(accounts.length >= MAX_SECONDARY_ACCOUNTS);

	const dateFormat = $derived(new Intl.DateTimeFormat(getLocale(), { dateStyle: 'medium' }));

	function nameOf(account: SecondAccount): string {
		return account.displayName ?? account.accountId;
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
			return { name, rest: m.second_notice_reading(), caution: false, done: false };
		if (secondAccountsStore.privateAccounts.includes(account)) {
			return { name, rest: m.second_notice_private(), caution: true, done: false };
		}
		const count = secondAccountsStore.libraries[account.id]?.length ?? account.gamesCount ?? 0;
		return { name, rest: m.second_notice_counted({ count }), caution: false, done: true };
	});

	function open(account: SecondAccount | null) {
		secondAccountsStore.lastAdded = null;
		updating = account;
		dialogOpen = true;
	}
</script>

{#each accounts as account (account.id)}
	<div class="flex items-center justify-between gap-4 pl-10.5">
		<span class="flex min-w-0 flex-col gap-0.5">
			<span class="truncate text-sm">{nameOf(account)}</span>
			{#if secondAccountsStore.privateAccounts.includes(account)}
				<span class="text-[13px] text-amber-200">{m.lobby_private_library_one()}</span>
			{:else if account.gamesCount !== null}
				<span class="text-[13px] text-muted-foreground">
					{m.second_games_updated({
						count: account.gamesCount,
						date: dateFormat.format(account.lastSyncedAt)
					})}
				</span>
			{:else}
				<span class="text-[13px] text-muted-foreground">{m.second_label()}</span>
			{/if}
		</span>
		<span class="flex shrink-0 items-center gap-2">
			{#if store === 'epic'}
				<button type="button" onclick={() => open(account)} class="pill-btn">
					{m.common_update()}
				</button>
			{/if}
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
	<button
		type="button"
		onclick={() => open(null)}
		disabled={full || secondAccountsStore.loadingList}
		class="pill-btn"
	>
		{m.friends_add()}
	</button>
</div>

{#if secondAccountsStore.error && !dialogOpen}
	<p class="pl-10.5 text-[13px] text-red-300">{secondAccountsStore.error}</p>
{:else if addedNotice?.done}
	{#key secondAccountsStore.lastAdded}
		<TimedNotice
			onexpire={() => (secondAccountsStore.lastAdded = null)}
			class="ml-10.5 pb-1.5 text-[13px] text-muted-foreground"
		>
			<strong class="hl">{addedNotice.name}</strong>
			{addedNotice.rest}
		</TimedNotice>
	{/key}
{:else if addedNotice}
	<p class="pl-10.5 text-[13px] text-muted-foreground" role="status">
		<strong class="hl">{addedNotice.name}</strong>
		{#if addedNotice.caution}<strong class="hl-caution">{addedNotice.rest}</strong>
			<HelpLink topic="privacy" />{:else}{addedNotice.rest}{/if}
	</p>
{/if}

<SecondAccountDialog
	bind:open={dialogOpen}
	{store}
	updating={updating ? nameOf(updating) : null}
/>
