<script lang="ts">
	import { onMount } from 'svelte';
	import { CircleCheckBig, SquareArrowOutUpRight } from '@lucide/svelte';
	import Modal from '$lib/components/Modal.svelte';
	import { sessionStore } from '$lib/stores/session.svelte';

	let { open = $bindable(false) }: { open: boolean } = $props();

	let isWaiting = $state(false);
	let steamError = $state<string | null>(null);
	let disconnecting = $state(false);

	let popupRef: Window | null = null;
	let pollTimer: ReturnType<typeof setInterval> | null = null;

	function clearPoll() {
		if (pollTimer) {
			clearInterval(pollTimer);
			pollTimer = null;
		}
	}

	function startSteamAuth() {
		steamError = null;
		const popup = window.open('/api/steam/login', 'steam-openid-popup', 'width=560,height=680');
		if (!popup) {
			steamError = 'Popup blocked. Please allow popups for this site and try again.';
			return;
		}
		popupRef = popup;
		isWaiting = true;

		clearPoll();
		pollTimer = setInterval(() => {
			if (popupRef?.closed) {
				clearPoll();
				isWaiting = false;
			}
		}, 400);
	}

	async function handleDisconnect() {
		steamError = null;
		disconnecting = true;
		try {
			await sessionStore.disconnectSteam();
		} catch (err) {
			steamError = err instanceof Error ? err.message : 'Failed to disconnect Steam.';
		} finally {
			disconnecting = false;
		}
	}

	function handleMessage(event: MessageEvent) {
		if (event.origin !== window.location.origin) return;

		let payload: unknown = event.data;
		if (typeof payload === 'string') {
			try {
				payload = JSON.parse(payload);
			} catch {
				return;
			}
		}

		if (!payload || typeof payload !== 'object') return;
		const msg = payload as { type?: string; steamId?: string; error?: string };

		if (msg.type === 'steam-auth-success' && msg.steamId) {
			clearPoll();
			isWaiting = false;
			steamError = null;
			sessionStore.setSteamId(msg.steamId);
			if (popupRef && !popupRef.closed) popupRef.close();
		} else if (msg.type === 'steam-auth-error') {
			clearPoll();
			isWaiting = false;
			steamError = msg.error || 'Steam authentication failed.';
			if (popupRef && !popupRef.closed) popupRef.close();
		}
	}

	function handleClose() {
		clearPoll();
		isWaiting = false;
		steamError = null;
	}

	onMount(() => {
		window.addEventListener('message', handleMessage);
		return () => {
			window.removeEventListener('message', handleMessage);
			clearPoll();
		};
	});
</script>

<Modal bind:open maxWidthClass="max-w-xl" onClose={handleClose}>
	<div class="bg-primary/20 pt-6 pb-6 text-center">
		<div class="flex flex-col items-center gap-2">
			<div class="flex h-14 w-14 items-center justify-center rounded-2xl">
				<img
					class="h-10 w-10 rounded-full bg-primary/10 shadow-lg shadow-primary/15"
					src="/steam-svgrepo-com.svg"
					alt="Steam logo"
				/>
			</div>
			<h2 class="text-lg font-semibold">Connect Steam</h2>
		</div>
	</div>

	<div class="space-y-5 px-6 py-6">
		<section
			class="rounded-2xl border border-border bg-tertiary/10 p-4 text-center"
			aria-labelledby="steam-privacy-title"
		>
			<div class="mb-2 flex items-center justify-center gap-2">
				<h3 id="steam-privacy-title" class="font-semibold">Privacy information</h3>
				<a
					href="/privacy"
					class="text-primary/80 transition-colors hover:text-primary"
					aria-label="Read privacy policy"
				>
					<SquareArrowOutUpRight class="h-4 w-4" />
				</a>
			</div>
			<p class="text-sm text-muted-foreground">
				By continuing, QCoop will request read access to the following public Steam account data:
			</p>
			<ul class="mt-3 space-y-1 text-sm text-muted-foreground">
				<li>Owned game library</li>
				<li>Friends list</li>
			</ul>
		</section>

		<section class="space-y-3 text-center" aria-labelledby="steam-auth-title">
			<h3 id="steam-auth-title" class="font-semibold">OpenID Sign-In</h3>

			{#if sessionStore.steamId}
				<div class="space-y-3">
					<div
						class="flex flex-col items-center gap-1 rounded-xl border border-primary/30 bg-primary/10 px-4 py-3 text-sm text-primary"
					>
						<div class="flex items-center gap-2 font-medium">
							Steam authenticated successfully
							<CircleCheckBig class="h-4 w-4" />
						</div>
						<span class="font-mono text-xs text-muted-foreground">
							Steam ID: {sessionStore.steamId}
						</span>
					</div>

					<button
						type="button"
						onclick={handleDisconnect}
						disabled={disconnecting}
						class="w-full cursor-pointer rounded-lg border border-border bg-background/40 px-4 py-2 text-sm font-medium transition-colors hover:bg-muted disabled:opacity-50"
					>
						{disconnecting ? 'Disconnecting...' : 'Disconnect Steam account'}
					</button>

					{#if !sessionStore.user}
						<p class="text-xs text-muted-foreground">
							Sign up to keep this connection saved across devices and sessions.
						</p>
					{/if}
				</div>
			{:else}
				<div class="flex justify-center">
					<button
						type="button"
						onclick={startSteamAuth}
						disabled={isWaiting}
						class="inline-flex cursor-pointer items-center justify-center overflow-hidden rounded-md border border-border bg-[#171a21] transition-opacity hover:opacity-90 disabled:opacity-60"
					>
						<img
							src="/sits_01.png"
							alt="Sign in through Steam OpenID"
							width="180"
							height="42"
							class="block h-auto w-auto"
						/>
					</button>
				</div>
			{/if}

			{#if isWaiting}
				<p class="text-sm text-primary">Waiting for Steam authentication...</p>
			{/if}

			{#if steamError}
				<p class="text-sm text-red-400">{steamError}</p>
			{/if}
		</section>
	</div>
</Modal>
