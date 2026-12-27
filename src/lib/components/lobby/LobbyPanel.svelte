<script lang="ts">
	import type { Snippet } from 'svelte';
	import ChevronDown from '@lucide/svelte/icons/chevron-down';
	import LogIn from '@lucide/svelte/icons/log-in';
	import Plug from '@lucide/svelte/icons/plug';
	import RefreshCw from '@lucide/svelte/icons/refresh-cw';
	import IconButton from '$lib/components/IconButton.svelte';
	import Switch from '$lib/components/Switch.svelte';
	import SteamFamilyControl from '$lib/components/family/SteamFamilyControl.svelte';
	import FriendList from '$lib/components/friends/FriendList.svelte';
	import * as m from '$lib/paraglide/messages.js';
	import { STORES } from '$lib/platforms';
	import { familyStore } from '$lib/stores/family.svelte';
	import { sessionStore } from '$lib/stores/session.svelte';

	let privateCount = $derived(familyStore.privateMembers.length);
	let accountsExpanded = $state(false);
	let hasAccountWarning = $derived(
		Boolean(
			(sessionStore.steamId && familyStore.own?.enabled && privateCount > 0) ||
				sessionStore.epicNeedsResync
		)
	);
</script>

{#snippet storeRow(icon: string, label: string, control: Snippet, warning?: string)}
	<div class="flex min-h-11 items-center justify-between gap-3 px-1">
		<span class="flex items-center gap-3 text-sm font-medium">
			<img src={icon} alt="" class="h-5.5 w-5.5 invert" />
			{label}
			{#if warning}
				<span class="text-xs font-normal text-amber-200">{warning}</span>
			{/if}
		</span>
		{@render control()}
	</div>
{/snippet}

<aside
	class="flex min-h-0 flex-1 flex-col gap-4 rounded-3xl bg-surface-raised p-4 shadow-panel xl:gap-8 xl:p-6"
>
	<section aria-labelledby="lobby-accounts" class="flex flex-col gap-2">
		<div class="flex items-center justify-between gap-4 px-1 xl:pb-1.5">
			<button
				type="button"
				onclick={() => (accountsExpanded = !accountsExpanded)}
				aria-expanded={accountsExpanded}
				aria-controls="lobby-accounts-list"
				class="flex cursor-pointer items-center gap-2 text-[15px] font-semibold text-foreground/80 hover:text-foreground xl:hidden"
			>
				<span>{m.lobby_your_accounts()}</span>
				<span class="flex items-center gap-1.5 opacity-75">
					{#if sessionStore.steamId}
						<img src={STORES.steam.icon} alt="" class="h-3.5 w-3.5 invert" />
					{/if}
					{#if sessionStore.hasGamePass}
						<img src={STORES.xbox.icon} alt="" class="h-3.5 w-3.5 invert" />
					{/if}
					{#if sessionStore.epicAccountId}
						<img src={STORES.epic.icon} alt="" class="h-3.5 w-3.5 invert" />
					{/if}
				</span>
				{#if hasAccountWarning && !accountsExpanded}
					<span class="h-1.5 w-1.5 rounded-full bg-amber-200" aria-hidden="true"></span>
				{/if}
				<ChevronDown
					class="h-4 w-4 text-foreground/60 transition-transform duration-200 {accountsExpanded
						? 'rotate-180'
						: ''}"
				/>
			</button>
			<h2 id="lobby-accounts" class="hidden text-[15px] font-semibold text-foreground/80 xl:block">
				{m.lobby_your_accounts()}
			</h2>
			<a
				href={sessionStore.user ? '/account' : '/?connect'}
				class="text-[13px] text-foreground/80 hover:text-foreground">{m.lobby_manage()}</a
			>
		</div>

		<div
			id="lobby-accounts-list"
			class={accountsExpanded ? 'flex flex-col gap-1' : 'hidden xl:flex xl:flex-col xl:gap-2'}
		>

		{#snippet steamControl()}
			{#if sessionStore.steamId && !sessionStore.user}
				<IconButton
					label={m.nav_sign_in()}
					icon={LogIn}
					onclick={() => (sessionStore.activeDialog = 'auth')}
				/>
			{:else if sessionStore.steamId}
				<SteamFamilyControl />
			{:else}
				<IconButton
					label={m.account_connect_target({ name: STORES.steam.name })}
					icon={Plug}
					onclick={() => (sessionStore.activeDialog = 'steam-access')}
				/>
			{/if}
		{/snippet}
		{@render storeRow(
			STORES.steam.icon,
			sessionStore.steamId ? m.source_family() : STORES.steam.name,
			steamControl,
			sessionStore.steamId && familyStore.own?.enabled && privateCount > 0
				? privateCount === 1
					? m.lobby_private_library_one()
					: m.lobby_private_library_many({ count: privateCount })
				: undefined
		)}

		{#snippet xboxControl()}
			<Switch
				checked={sessionStore.hasGamePass}
				label={m.lobby_have_gamepass_aria()}
				onchange={() => sessionStore.toggleGamePass()}
			/>
		{/snippet}
		{@render storeRow(STORES.xbox.icon, STORES.xbox.shortName, xboxControl)}

		{#snippet epicControl()}
			<IconButton
				label={sessionStore.epicAccountId
					? m.account_update_target({ name: STORES.epic.name })
					: m.account_connect_target({ name: STORES.epic.name })}
				icon={sessionStore.epicAccountId ? RefreshCw : Plug}
				onclick={() => (sessionStore.activeDialog = 'epic')}
			/>
		{/snippet}
		{@render storeRow(
			STORES.epic.icon,
			STORES.epic.shortName,
			epicControl,
			sessionStore.epicNeedsResync ? m.lobby_needs_update() : undefined
		)}
		</div>
	</section>

	<section aria-labelledby="lobby-friends" class="flex min-h-0 flex-1 flex-col gap-2.5 xl:gap-3">
		<h2 id="lobby-friends" class="px-1 text-[15px] font-semibold text-foreground/80">
			{m.lobby_friends()}
		</h2>

		<FriendList />
	</section>
</aside>
