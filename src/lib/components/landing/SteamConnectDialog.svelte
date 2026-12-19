<script lang="ts">
	import { onMount } from 'svelte';
	import { CircleCheckBig } from '@lucide/svelte';
	import { translateApiError, type ErrorParams } from '$lib/api-errors';
	import Modal from '$lib/components/Modal.svelte';
	import * as m from '$lib/paraglide/messages.js';
	import { STORES } from '$lib/platforms';
	import { sessionStore } from '$lib/stores/session.svelte';
	import { openAuthPopup, type AuthPopup, listenForPopupAnswers } from '$lib/auth-popup';

	let { open = $bindable(false) }: { open: boolean } = $props();

	let isWaiting = $state(false);
	let steamError = $state<string | null>(null);
	let disconnecting = $state(false);

	let popup: AuthPopup | null = null;
	/** Whether the current sign-in already got its answer; the popup sends it twice. */
	let answered = true;

	function startSteamAuth() {
		steamError = null;
		popup?.stop();
		popup = openAuthPopup('/api/steam/login', 'steam-openid-popup', () => {
			isWaiting = false;
		});
		if (!popup) {
			steamError = m.steam_popup_blocked();
			return;
		}
		answered = false;
		isWaiting = true;
	}

	async function handleDisconnect() {
		steamError = null;
		disconnecting = true;
		try {
			await sessionStore.disconnectSteam();
		} catch (err) {
			steamError = err instanceof Error ? err.message : m.steam_disconnect_error();
		} finally {
			disconnecting = false;
		}
	}

	function handleMessage(data: unknown) {
		if (answered) return;

		let payload: unknown = data;
		if (typeof payload === 'string') {
			try {
				payload = JSON.parse(payload);
			} catch {
				return;
			}
		}

		if (!payload || typeof payload !== 'object') return;
		const msg = payload as {
			type?: string;
			steamId?: string;
			error?: string;
			code?: string;
			params?: ErrorParams;
		};

		if (msg.type === 'steam-auth-success' && msg.steamId) {
			answered = true;
			popup?.close();
			isWaiting = false;
			steamError = null;
			sessionStore.setSteamId(msg.steamId);
		} else if (msg.type === 'steam-auth-error') {
			answered = true;
			popup?.close();
			isWaiting = false;
			steamError = translateApiError(msg.code, msg.error || m.steam_auth_error(), msg.params);
		}
	}

	function handleClose() {
		popup?.stop();
		isWaiting = false;
		steamError = null;
	}

	onMount(() => {
		const stopListening = listenForPopupAnswers(handleMessage);
		return () => {
			stopListening();
			popup?.stop();
		};
	});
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
						onclick={handleDisconnect}
						disabled={disconnecting}
						class="w-full cursor-pointer rounded-lg border border-border bg-background/40 px-4 py-2 text-sm font-medium transition-colors hover:bg-muted disabled:opacity-50"
					>
						{disconnecting ? m.steam_disconnecting() : m.steam_disconnect_account()}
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
					<a href="/privacy" class="text-primary/80 underline-offset-2 hover:text-primary hover:underline">
						{m.footer_privacy()}
					</a>
				</p>
				<div class="flex justify-center">
					<button
						type="button"
						onclick={startSteamAuth}
						disabled={isWaiting}
						class="inline-flex cursor-pointer items-center justify-center overflow-hidden rounded-md border border-border bg-[#171a21] transition-opacity hover:opacity-90 disabled:opacity-60"
					>
						<img
							src="/sits_01.png"
							alt={m.steam_sign_in_heading()}
							width="180"
							height="42"
							class="block h-auto w-auto"
						/>
					</button>
				</div>
			{/if}

			{#if isWaiting}
				<p class="text-sm text-primary">{m.steam_waiting()}</p>
			{/if}

			{#if steamError}
				<p class="text-sm text-red-400">{steamError}</p>
			{/if}
		</section>
	</div>
</Modal>
