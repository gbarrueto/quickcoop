<script lang="ts">
	import { CircleCheckBig } from '@lucide/svelte';
	import HelpLink from '$lib/components/help/HelpLink.svelte';
	import Modal from '$lib/components/Modal.svelte';
	import * as m from '$lib/paraglide/messages.js';
	import { getLocale } from '$lib/paraglide/runtime.js';
	import { sessionStore } from '$lib/stores/session.svelte';
	import { steamAccessStore } from '$lib/stores/steam-access.svelte';
	import SteamAccessForm from './SteamAccessForm.svelte';

	let {
		open = $bindable(false),
		onSignIn
	}: {
		open: boolean;
		/** Offered while Steam is not linked: connect it by signing in through Steam instead. */
		onSignIn?: () => void;
	} = $props();

	/** Whether Steam was linked when the dialog opened, so the read that links it says so. */
	let linkedBefore = $state(false);
	/** After a read in this dialog, the dialog shows what Steam returned. */
	let done = $state(false);

	$effect(() => steamAccessStore.followSession());

	$effect(() => {
		if (!open) return;
		linkedBefore = sessionStore.steamId !== null;
		done = false;
		steamAccessStore.error = null;
	});

	let linked = $derived(sessionStore.steamId !== null);
	let access = $derived(steamAccessStore.access);
	let readOn = $derived(
		access
			? new Date(access.syncedAt).toLocaleDateString(getLocale(), {
					day: 'numeric',
					month: 'short',
					year: 'numeric'
				})
			: null
	);
	let counts = $derived.by(() => {
		if (!access) return '';
		const games =
			access.gameCount === 1
				? m.access_games_one()
				: m.access_games_many({ count: access.gameCount });
		if (access.friendCount === null) return games;
		const friends =
			access.friendCount === 1
				? m.library_friend_one()
				: m.library_friend_many({ count: access.friendCount });
		return m.access_counts_with_friends({ games, friends });
	});
	let familyNote = $derived(
		steamAccessStore.lastFamilyRead === 'found'
			? m.access_family_updated()
			: steamAccessStore.lastFamilyRead === 'none'
				? m.access_family_none()
				: null
	);

	let friendsRead = $derived(steamAccessStore.lastFriendsRead);
	let inBrowser = $derived(steamAccessStore.inBrowser);

	async function remove() {
		await steamAccessStore.remove();
	}

	function signInInstead() {
		open = false;
		onSignIn?.();
	}
</script>

<Modal bind:open maxWidthClass="max-w-md">
	{#if done && access}
		<div role="status" class="flex flex-col items-center gap-4 p-6 text-center sm:p-8">
			<CircleCheckBig class="h-10 w-10 text-primary" />
			<div class="flex flex-col gap-2">
				<h2 class="text-lg font-semibold">
					{linkedBefore ? m.access_done_read_title() : m.landing_steam_connected()}
				</h2>
				{#if inBrowser}
					<p class="text-sm text-muted-foreground">
						{m.access_done_browser_prefix()} <strong class="hl">{counts}</strong>
						<strong class="hl-safe">{m.access_done_browser_hl()}</strong>{m.access_done_browser_suffix()}
					</p>
					{#if friendsRead}
						<p class="text-sm text-muted-foreground">
							{friendsRead === 1
								? m.access_done_friends_browser_one()
								: m.access_done_friends_browser_many({ count: friendsRead })}
						</p>
					{/if}
				{:else}
					<p class="text-sm text-muted-foreground">
						{#if !linkedBefore && steamAccessStore.profile}
							{m.access_done_linked_profile({ name: steamAccessStore.profile.name })}
						{/if}
						{m.access_done_browser_prefix()} <strong class="hl">{counts}</strong>{m.access_done_account_mid()}
						<strong class="hl-safe">{m.access_done_private_hl()}</strong>{m.access_done_account_suffix()}
						{familyNote ?? ''}
					</p>
					{#if friendsRead}
						<p class="text-sm text-muted-foreground">
							{friendsRead === 1
								? m.access_done_friends_account_one_prefix()
								: m.access_done_friends_account_many_prefix({ count: friendsRead })}
							<strong class="hl-safe">{m.access_done_browser_hl()}</strong>{m.access_done_friends_account_suffix()}
						</p>
					{/if}
				{/if}
			</div>
			<button type="button" onclick={() => (open = false)} class="pill-btn">
				{m.access_done_btn()}
			</button>
		</div>
	{:else}
		<div class="flex flex-col gap-6 p-5 sm:p-6">
			<div class="flex flex-col gap-3 pr-8">
				<h2 class="text-lg font-semibold">
					{linked ? m.account_steam_access() : m.steam_connect_title()}
				</h2>
				{#if inBrowser}
					<p class="text-sm text-muted-foreground">
						{m.access_desc_browser_prefix()}
						<strong class="hl-safe">{m.access_done_browser_hl()}</strong>{m.access_desc_browser_mid()}
						<strong class="hl">{m.access_done_private_hl()}</strong>{m.access_done_account_suffix()}
					</p>
				{:else}
					<p class="text-sm text-muted-foreground">
						{m.access_desc_account_prefix()}
						<strong class="hl">{m.access_done_private_hl()}</strong>{m.access_done_account_suffix()}
					</p>
				{/if}
				{#if access && readOn}
					<p class="text-sm text-muted-foreground">
						{m.access_last_read({ date: readOn, counts })}
					</p>
				{/if}
			</div>

			<SteamAccessForm onRead={() => (done = true)} withApiKey={linked} />

			{#if !linked && onSignIn}
				<div class="flex flex-col gap-2 border-t border-border/60 pt-5">
					<p class="text-sm text-muted-foreground">
						{m.access_or_signin_desc()}
						<HelpLink topic="privacy" />
					</p>
					<button type="button" onclick={signInInstead} class="pill-btn is-sm self-start">
						{m.access_signin_instead()}
					</button>
				</div>
			{/if}

			{#if access}
				<button
					type="button"
					onclick={remove}
					disabled={steamAccessStore.reading}
					class="pill-btn is-danger is-ghost self-start"
				>
					{m.access_forget_btn()}
				</button>
			{/if}
		</div>
	{/if}
</Modal>
