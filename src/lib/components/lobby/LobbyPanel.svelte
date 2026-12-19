<script lang="ts">
	import Switch from '$lib/components/Switch.svelte';
	import FriendList from '$lib/components/friends/FriendList.svelte';
	import SteamFamilyDialog from '$lib/components/family/SteamFamilyDialog.svelte';
	import * as m from '$lib/paraglide/messages.js';
	import { STORES } from '$lib/platforms';
	import { familyStore } from '$lib/stores/family.svelte';
	import { sessionStore } from '$lib/stores/session.svelte';

	let {
		onConnectSteam,
		onOpenEpic
	}: {
		onConnectSteam: () => void;
		onOpenEpic: () => void;
	} = $props();

	let familyOpen = $state(false);
	let privateCount = $derived(familyStore.privateMembers.length);
</script>

<aside class="flex min-h-0 flex-1 flex-col gap-8 rounded-3xl bg-surface-raised p-6 shadow-panel">
	<section aria-labelledby="lobby-accounts" class="flex flex-col gap-2">
		<div class="flex items-baseline justify-between gap-4 px-1 pb-1.5">
			<h2 id="lobby-accounts" class="text-[15px] font-semibold text-foreground/80">
				{m.lobby_your_accounts()}
			</h2>
			<a
				href={sessionStore.user ? '/account' : '/?connect'}
				class="text-[13px] text-foreground/80 hover:text-foreground">{m.lobby_manage()}</a
			>
		</div>

		<div class="flex min-h-11 items-center justify-between gap-3 px-1">
			<span class="flex items-center gap-3 text-sm font-medium">
				<img src={STORES.steam.icon} alt="" class="h-5.5 w-5.5 invert" />
				{#if sessionStore.steamId}
					{m.source_family()}
					{#if familyStore.own?.enabled && privateCount > 0}
						<span class="text-xs font-normal text-amber-200">
							{privateCount === 1
								? m.lobby_private_library_one()
								: m.lobby_private_library_many({ count: privateCount })}
						</span>
					{/if}
				{:else}
					{STORES.steam.name}
				{/if}
			</span>
			{#if sessionStore.steamId && !sessionStore.user}
				<button
					type="button"
					onclick={() => (sessionStore.signInRequested = true)}
					class="pill-btn is-sm"
				>
					{m.nav_sign_in()}
				</button>
			{:else if sessionStore.steamId && !familyStore.own}
				<button
					type="button"
					onclick={() => (familyOpen = true)}
					disabled={familyStore.loadingOwn}
					class="pill-btn is-sm"
				>
					{m.lobby_set_up()}
				</button>
			{:else if sessionStore.steamId && familyStore.own}
				<span class="flex items-center gap-2">
					<button type="button" onclick={() => (familyOpen = true)} class="pill-btn is-sm is-ghost">
						{m.common_edit()}
					</button>
					<Switch
						checked={familyStore.own.enabled}
						disabled={familyStore.saving}
						label={m.lobby_include_family_aria()}
						onchange={() => familyStore.own && void familyStore.setEnabled(!familyStore.own.enabled)}
					/>
				</span>
			{:else}
				<button type="button" onclick={onConnectSteam} class="pill-btn is-sm">
					{m.common_connect()}
				</button>
			{/if}
		</div>

		<div class="flex min-h-11 items-center justify-between gap-3 px-1">
			<span class="flex items-center gap-3 text-sm font-medium">
				<img src={STORES.xbox.icon} alt="" class="h-5.5 w-5.5 invert" />
				{STORES.xbox.shortName}
			</span>
			<Switch
				checked={sessionStore.hasGamePass}
				label={m.lobby_have_gamepass_aria()}
				onchange={() => sessionStore.toggleGamePass()}
			/>
		</div>

		<div class="flex min-h-11 items-center justify-between gap-3 px-1">
			<span class="flex items-center gap-3 text-sm font-medium">
				<img src={STORES.epic.icon} alt="" class="h-5.5 w-5.5 invert" />
				{STORES.epic.shortName}
				{#if sessionStore.epicNeedsResync}
					<span class="text-xs font-normal text-amber-200">{m.lobby_needs_update()}</span>
				{/if}
			</span>
			<button type="button" onclick={onOpenEpic} class="pill-btn is-sm">
				{sessionStore.epicAccountId ? m.common_update() : m.common_connect()}
			</button>
		</div>
	</section>

	<section aria-labelledby="lobby-friends" class="flex min-h-0 flex-1 flex-col gap-3">
		<h2 id="lobby-friends" class="px-1 text-[15px] font-semibold text-foreground/80">
			{m.lobby_friends()}
		</h2>

		<FriendList />
	</section>
</aside>

<SteamFamilyDialog bind:open={familyOpen} />
