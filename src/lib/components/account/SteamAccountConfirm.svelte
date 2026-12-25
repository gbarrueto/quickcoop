<script lang="ts">
	import Avatar from '$lib/components/Avatar.svelte';
	import { getInitials } from '$lib/domain/friends';
	import * as m from '$lib/paraglide/messages.js';
	import { STEAM_STORE_URL, type SteamAccountToConfirm } from '$lib/steam-session';

	let {
		account,
		busy,
		error,
		onconfirm,
		onother
	}: {
		account: SteamAccountToConfirm;
		busy: boolean;
		error: string | null;
		onconfirm: () => void;
		/** The player wants another account; Steam's store opens in a new tab to switch. */
		onother: () => void;
	} = $props();
</script>

<div class="flex flex-col items-center gap-5 p-6 text-center sm:p-8">
	<h2 class="pr-6 text-lg font-semibold">{m.access_confirm_title()}</h2>
	<div class="flex flex-col items-center gap-3">
		<Avatar
			seed={account.steamId}
			initials={getInitials(account.name)}
			url={account.avatar}
			class="h-20 w-20 text-2xl"
		/>
		<p class="text-base font-semibold">{account.name}</p>
		<p class="text-sm text-muted-foreground">{m.access_confirm_desc()}</p>
	</div>
	{#if error}
		<p role="alert" class="text-[13px] text-red-300">{error}</p>
	{/if}
	<div class="flex flex-col items-center gap-2">
		<button
			type="button"
			onclick={() => onconfirm()}
			disabled={busy}
			class="pill-btn is-accent gap-2"
		>
			{busy ? m.access_reading_steam() : m.access_confirm_yes()}
		</button>
		<a
			href={STEAM_STORE_URL}
			target="_blank"
			rel="noopener noreferrer"
			onclick={onother}
			class="pill-btn is-ghost"
		>
			{m.access_confirm_other()}
		</a>
	</div>
</div>
