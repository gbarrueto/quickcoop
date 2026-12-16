<script lang="ts">
	import Modal from '$lib/components/Modal.svelte';
	import { steamAccessStore } from '$lib/stores/steam-access.svelte';
	import SteamAccessForm from './SteamAccessForm.svelte';

	let { open = $bindable(false) }: { open: boolean } = $props();

	/** Set after a read in this dialog, to confirm what Steam returned. */
	let justRead = $state(false);

	$effect(() => {
		if (!open) return;
		justRead = false;
		steamAccessStore.error = null;
	});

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

	async function remove() {
		if (await steamAccessStore.remove()) justRead = false;
	}
</script>

<Modal bind:open maxWidthClass="max-w-md">
	<div class="flex flex-col gap-6 p-5 sm:p-6">
		<div class="flex flex-col gap-3 pr-8">
			<h2 class="text-lg font-semibold">Steam access</h2>
			<p class="text-sm text-muted-foreground">
				QuickCoop reads your games and friend list with your own access to Steam. Your games then
				count for you and your friends
				<strong class="hl">even if your Steam library is private</strong>, and you can import your
				Steam family.
			</p>
		</div>

		{#if justRead && access}
			<p role="status" class="text-sm">
				Read {counts} from Steam.{familyNote ? ` ${familyNote}` : ''}
			</p>
		{:else if access}
			<p class="text-sm text-muted-foreground">
				Last read on {readOn}: {counts}. Read again to bring new games.
			</p>
		{/if}

		<SteamAccessForm onRead={() => (justRead = true)} />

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
</Modal>
