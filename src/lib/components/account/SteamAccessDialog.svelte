<script lang="ts">
	import { CircleCheckBig } from '@lucide/svelte';
	import HelpLink from '$lib/components/help/HelpLink.svelte';
	import Modal from '$lib/components/Modal.svelte';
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
			? new Date(access.syncedAt).toLocaleDateString(undefined, {
					day: 'numeric',
					month: 'short',
					year: 'numeric'
				})
			: null
	);
	let counts = $derived(
		access
			? [
					`${access.gameCount} ${access.gameCount === 1 ? 'game' : 'games'}`,
					access.friendCount === null
						? null
						: `${access.friendCount} ${access.friendCount === 1 ? 'friend' : 'friends'}`
				]
					.filter(Boolean)
					.join(' and ')
			: ''
	);
	let familyNote = $derived(
		steamAccessStore.lastFamilyRead === 'found'
			? 'Your Steam family was updated too.'
			: steamAccessStore.lastFamilyRead === 'none'
				? 'Steam lists you in no Steam family.'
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
					{linkedBefore ? 'Steam account read' : 'Steam connected'}
				</h2>
				{#if inBrowser}
					<p class="text-sm text-muted-foreground">
						QuickCoop saved <strong class="hl">{counts}</strong>
						<strong class="hl-safe">in this browser only</strong>, so they count even if your
						Steam library is private.
					</p>
					{#if friendsRead}
						<p class="text-sm text-muted-foreground">
							The games of {friendsRead} {friendsRead === 1 ? 'friend' : 'friends'} were saved too,
							for matching with them.
						</p>
					{/if}
				{:else}
					<p class="text-sm text-muted-foreground">
						{#if !linkedBefore && steamAccessStore.profile}
							{steamAccessStore.profile.name} is now your Steam account on QuickCoop.
						{/if}
						QuickCoop saved <strong class="hl">{counts}</strong>, so they count
						<strong class="hl-safe">even if your Steam library is private</strong>.
						{familyNote ?? ''}
					</p>
					{#if friendsRead}
						<p class="text-sm text-muted-foreground">
							The games of {friendsRead} {friendsRead === 1 ? 'friend' : 'friends'} were saved
							<strong class="hl-safe">in this browser only</strong>, for matching with them.
						</p>
					{/if}
				{/if}
			</div>
			<button type="button" onclick={() => (open = false)} class="pill-btn">Done</button>
		</div>
	{:else}
		<div class="flex flex-col gap-6 p-5 sm:p-6">
			<div class="flex flex-col gap-3 pr-8">
				<h2 class="text-lg font-semibold">{linked ? 'Steam access' : 'Connect Steam'}</h2>
				{#if inBrowser}
					<p class="text-sm text-muted-foreground">
						QuickCoop reads your games and friend list with your own access to Steam, and keeps
						them <strong class="hl-safe">in this browser only</strong>. They then count
						<strong class="hl">even if your Steam library is private</strong>.
					</p>
				{:else}
					<p class="text-sm text-muted-foreground">
						QuickCoop reads your games, friend list and Steam family with your own access to Steam.
						Your games then count for you and your friends
						<strong class="hl">even if your Steam library is private</strong>.
					</p>
				{/if}
				{#if access}
					<p class="text-sm text-muted-foreground">
						Last read on {readOn}: {counts}. Read again to bring new games.
					</p>
				{/if}
			</div>

			<SteamAccessForm onRead={() => (done = true)} withApiKey={linked} />

			{#if !linked && onSignIn}
				<div class="flex flex-col gap-2 border-t border-border/60 pt-5">
					<p class="text-sm text-muted-foreground">
						Or connect Steam without giving access. QuickCoop then sees only what your Steam
						privacy settings make public.
						<HelpLink topic="privacy" />
					</p>
					<button type="button" onclick={signInInstead} class="pill-btn is-sm self-start">
						Sign in through Steam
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
					Forget saved games and friends
				</button>
			{/if}
		</div>
	{/if}
</Modal>
