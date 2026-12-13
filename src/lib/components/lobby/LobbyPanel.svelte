<script lang="ts">
	import Switch from '$lib/components/Switch.svelte';
	import FriendList from '$lib/components/friends/FriendList.svelte';
	import { PLATFORM_ICONS } from '$lib/components/lobby/PartyCarousel.svelte';
	import { sessionStore } from '$lib/stores/session.svelte';

	let {
		onConnectSteam,
		onOpenEpic
	}: {
		onConnectSteam: () => void;
		onOpenEpic: () => void;
	} = $props();
</script>

<aside class="flex min-h-0 flex-1 flex-col gap-8 rounded-3xl bg-surface-raised p-6 shadow-panel">
	<section aria-labelledby="lobby-accounts" class="flex flex-col gap-2">
		<div class="flex items-baseline justify-between gap-4 px-1 pb-1.5">
			<h2 id="lobby-accounts" class="text-[15px] font-semibold text-foreground/80">Your accounts</h2>
			<a href="/account" class="text-[13px] text-foreground/80 hover:text-foreground">Manage</a>
		</div>

		<div class="flex min-h-11 items-center justify-between gap-3 px-1">
			<span class="flex items-center gap-3 text-sm font-medium">
				<img src={PLATFORM_ICONS.steam.src} alt="" class="h-5.5 w-5.5 invert" />
				{#if sessionStore.steamId}
					Steam Family
					<span class="text-xs font-normal text-muted-foreground">Soon</span>
				{:else}
					Steam
				{/if}
			</span>
			{#if sessionStore.steamId}
				<Switch checked={false} disabled label="Include the Steam family library" />
			{:else}
				<button type="button" onclick={onConnectSteam} class="panel-btn">Connect</button>
			{/if}
		</div>

		<div class="flex min-h-11 items-center justify-between gap-3 px-1">
			<span class="flex items-center gap-3 text-sm font-medium">
				<img src={PLATFORM_ICONS.xbox.src} alt="" class="h-5.5 w-5.5 invert" />
				Game Pass
			</span>
			<Switch
				checked={sessionStore.hasGamePass}
				label="I have Game Pass"
				onchange={() => sessionStore.toggleGamePass()}
			/>
		</div>

		<div class="flex min-h-11 items-center justify-between gap-3 px-1">
			<span class="flex items-center gap-3 text-sm font-medium">
				<img src={PLATFORM_ICONS.epic.src} alt="" class="h-5.5 w-5.5 invert" />
				Epic
				{#if sessionStore.epicNeedsResync}
					<span class="text-xs font-normal text-amber-200">Needs update</span>
				{/if}
			</span>
			<button type="button" onclick={onOpenEpic} class="panel-btn">
				{sessionStore.epicAccountId ? 'Update' : 'Connect'}
			</button>
		</div>
	</section>

	<section aria-labelledby="lobby-friends" class="flex min-h-0 flex-1 flex-col gap-3">
		<h2 id="lobby-friends" class="px-1 text-[15px] font-semibold text-foreground/80">Friends</h2>

		<FriendList />
	</section>
</aside>

<style>
	.panel-btn {
		height: 2.125rem;
		cursor: pointer;
		border-radius: 9999px;
		padding: 0 0.875rem;
		font-size: 13px;
		white-space: nowrap;
		background: color-mix(in oklch, var(--foreground) 10%, transparent);
		transition: background 0.2s;
	}

	.panel-btn:hover {
		background: color-mix(in oklch, var(--foreground) 16%, transparent);
	}

	.panel-btn:active {
		background: color-mix(in oklch, var(--foreground) 22%, transparent);
	}
</style>
