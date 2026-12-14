<script lang="ts">
	import Switch from '$lib/components/Switch.svelte';
	import FriendList from '$lib/components/friends/FriendList.svelte';
	import SteamFamilyDialog from '$lib/components/family/SteamFamilyDialog.svelte';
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
			<h2 id="lobby-accounts" class="text-[15px] font-semibold text-foreground/80">Your accounts</h2>
			<a
				href={sessionStore.user ? '/account' : '/?connect'}
				class="text-[13px] text-foreground/80 hover:text-foreground">Manage</a
			>
		</div>

		<div class="flex min-h-11 items-center justify-between gap-3 px-1">
			<span class="flex items-center gap-3 text-sm font-medium">
				<img src={STORES.steam.icon} alt="" class="h-5.5 w-5.5 invert" />
				{#if sessionStore.steamId}
					Steam Family
					{#if familyStore.own?.enabled && privateCount > 0}
						<span class="text-xs font-normal text-amber-200">
							{privateCount === 1 ? 'Private library' : `${privateCount} private libraries`}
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
					Sign in
				</button>
			{:else if sessionStore.steamId && !familyStore.own}
				<button
					type="button"
					onclick={() => (familyOpen = true)}
					disabled={familyStore.loadingOwn}
					class="pill-btn is-sm"
				>
					Set up
				</button>
			{:else if sessionStore.steamId && familyStore.own}
				<span class="flex items-center gap-2">
					<button type="button" onclick={() => (familyOpen = true)} class="pill-btn is-sm is-ghost">
						Edit
					</button>
					<Switch
						checked={familyStore.own.enabled}
						disabled={familyStore.saving}
						label="Include the Steam family library"
						onchange={() => familyStore.own && void familyStore.setEnabled(!familyStore.own.enabled)}
					/>
				</span>
			{:else}
				<button type="button" onclick={onConnectSteam} class="pill-btn is-sm">Connect</button>
			{/if}
		</div>

		<div class="flex min-h-11 items-center justify-between gap-3 px-1">
			<span class="flex items-center gap-3 text-sm font-medium">
				<img src={STORES.xbox.icon} alt="" class="h-5.5 w-5.5 invert" />
				{STORES.xbox.shortName}
			</span>
			<Switch
				checked={sessionStore.hasGamePass}
				label="I have Game Pass"
				onchange={() => sessionStore.toggleGamePass()}
			/>
		</div>

		<div class="flex min-h-11 items-center justify-between gap-3 px-1">
			<span class="flex items-center gap-3 text-sm font-medium">
				<img src={STORES.epic.icon} alt="" class="h-5.5 w-5.5 invert" />
				{STORES.epic.shortName}
				{#if sessionStore.epicNeedsResync}
					<span class="text-xs font-normal text-amber-200">Needs update</span>
				{/if}
			</span>
			<button type="button" onclick={onOpenEpic} class="pill-btn is-sm">
				{sessionStore.epicAccountId ? 'Update' : 'Connect'}
			</button>
		</div>
	</section>

	<section aria-labelledby="lobby-friends" class="flex min-h-0 flex-1 flex-col gap-3">
		<h2 id="lobby-friends" class="px-1 text-[15px] font-semibold text-foreground/80">Friends</h2>

		<FriendList />
	</section>
</aside>

<SteamFamilyDialog bind:open={familyOpen} />
