<script lang="ts">
	import { createMutation } from '@tanstack/svelte-query';
	import { CircleCheckBig } from '@lucide/svelte';
	import { runAuthPopup, type RunningAuthPopup } from '$lib/auth-popup';
	import Modal from '$lib/components/Modal.svelte';
	import * as m from '$lib/paraglide/messages.js';
	import { STORES } from '$lib/platforms';
	import { sessionStore } from '$lib/stores/session.svelte';
	import SteamSignInButton from './SteamSignInButton.svelte';

	let { open = $bindable(false) }: { open: boolean } = $props();

	let isWaiting = $state(false);
	let steamError = $state<string | null>(null);
	let activePopup: RunningAuthPopup<string> | null = null;

	const disconnectMutation = createMutation(() => ({
		mutationFn: () => sessionStore.disconnectSteam(),
		onMutate: () => {
			steamError = null;
		},
		onError: (err) => {
			steamError = err instanceof Error ? err.message : m.steam_disconnect_error();
		}
	}));

	$effect(() => () => activePopup?.cancel());

	async function startSteamAuth() {
		steamError = null;
		activePopup?.cancel();
		const running = runAuthPopup<string>('/api/steam/login', 'steam-openid-popup', (msg) => {
			if (msg.type === 'steam-auth-success' && typeof msg.steamId === 'string' && msg.steamId) {
				return { ok: true, value: msg.steamId };
			}
			if (msg.type === 'steam-auth-error') {
				return { ok: false, fallback: m.steam_auth_error() };
			}
			return null;
		});
		activePopup = running;
		isWaiting = true;
		const res = await running.done;
		if (activePopup !== running) return;
		activePopup = null;
		isWaiting = false;
		if (res.ok) sessionStore.setSteamId(res.value);
		else if (res.error) steamError = res.error;
	}

	function handleClose() {
		activePopup?.cancel();
		activePopup = null;
		isWaiting = false;
		steamError = null;
	}
</script>

<Modal bind:open maxWidthClass="max-w-xl" onClose={handleClose}>
	<div class="bg-primary/20 pt-6 pb-6 text-center">
		<div class="flex flex-col items-center gap-2">
			<div class="flex h-14 w-14 items-center justify-center rounded-2xl">
				<img
					class="h-10 w-10 rounded-full bg-primary/10 shadow-lg shadow-primary/15"
					src={STORES.steam.icon}
					alt={m.steam_logo_alt()}
				/>
			</div>
			<h2 class="text-lg font-semibold">{m.steam_connect_title()}</h2>
		</div>
	</div>

	<div class="space-y-5 px-6 py-6">
		<section class="space-y-3 text-center" aria-labelledby="steam-auth-title">
			<h3 id="steam-auth-title" class="font-semibold">{m.steam_sign_in_heading()}</h3>

			{#if sessionStore.steamId}
				<div class="space-y-3">
					<div
						class="flex flex-col items-center gap-1 rounded-xl border border-primary/30 bg-primary/10 px-4 py-3 text-sm text-primary"
					>
						<div class="flex items-center gap-2 font-medium">
							{m.landing_steam_connected()}
							<CircleCheckBig class="h-4 w-4" />
						</div>
						<span class="font-mono text-xs text-muted-foreground">
							{m.steam_id_label({ id: sessionStore.steamId })}
						</span>
					</div>

					<button
						type="button"
						onclick={() => disconnectMutation.mutate()}
						disabled={disconnectMutation.isPending}
						class="w-full cursor-pointer rounded-lg border border-border bg-background/40 px-4 py-2 text-sm font-medium transition-colors hover:bg-muted disabled:opacity-50"
					>
						{disconnectMutation.isPending ? m.steam_disconnecting() : m.steam_disconnect_account()}
					</button>

					{#if !sessionStore.user}
						<p class="text-xs text-muted-foreground">
							<strong class="hl">{m.steam_guest_save_hl()}</strong>
							{m.steam_guest_save_rest()}
						</p>
					{/if}
				</div>
			{:else}
				<p class="text-sm text-muted-foreground">
					{m.steam_public_note_prefix()}
					<strong class="hl-safe">{m.steam_public_note_hl()}</strong>
					{m.steam_public_note_suffix()}
					<a
						href="/privacy"
						class="text-primary/80 underline-offset-2 hover:text-primary hover:underline"
					>
						{m.footer_privacy()}
					</a>
				</p>
				<SteamSignInButton waiting={isWaiting} onclick={() => void startSteamAuth()} />
			{/if}

			{#if steamError}
				<p class="text-sm text-red-400">{steamError}</p>
			{/if}
		</section>
	</div>
</Modal>
