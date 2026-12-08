<script lang="ts">
	import { onMount } from 'svelte';
	import { CircleCheckBig, Info } from '@lucide/svelte';
	import Modal from '$lib/components/Modal.svelte';
	import { apiClient } from '$lib/api-client';
	import { sessionStore } from '$lib/stores/session.svelte';

	const EPIC_CLIENT_ID = '34a02cf8f4414e29b15921876da36f9a';
	const EPIC_LOGIN_URL = `https://www.epicgames.com/id/login?redirect_uri=${encodeURIComponent(
		`https://www.epicgames.com/id/api/redirect?clientId=${EPIC_CLIENT_ID}&responseType=code`
	)}`;

	let { open = $bindable(false) }: { open: boolean } = $props();

	let extensionAvailable = $state(false);
	let isWaiting = $state(false);
	let popupClosed = $state(false);
	let manualFallback = $state(false);
	let retryNotice = $state<string | null>(null);
	let authCode = $state('');
	let epicError = $state<string | null>(null);
	let disconnecting = $state(false);

	let popupRef: Window | null = null;
	let pollTimer: ReturnType<typeof setInterval> | null = null;
	let codeReceived = false;
	let flowSeq = 0;

	let showCodeInput = $derived(
		!sessionStore.epicAccountId && ((popupClosed && !extensionAvailable) || manualFallback)
	);

	function clearPoll() {
		if (pollTimer) {
			clearInterval(pollTimer);
			pollTimer = null;
		}
	}

	function resetFlow() {
		flowSeq += 1;
		epicError = null;
		retryNotice = null;
		isWaiting = false;
		popupClosed = false;
		manualFallback = false;
		authCode = '';
		codeReceived = false;
		clearPoll();
		if (popupRef && !popupRef.closed) popupRef.close();
	}

	async function submitAuthCode(rawCode: string) {
		const trimmed = rawCode.trim();
		if (!trimmed) {
			epicError = 'Authorization code cannot be empty.';
			return;
		}

		const reqSeq = ++flowSeq;
		epicError = null;
		retryNotice = null;
		isWaiting = true;
		try {
			const res = await apiClient.epicTokenExchange(trimmed);
			sessionStore.setEpicAccountId(res.accountId);
			if (reqSeq === flowSeq) {
				popupClosed = false;
				manualFallback = false;
				authCode = '';
			}
		} catch (err) {
			if (!open || reqSeq !== flowSeq) return;
			epicError = err instanceof Error ? err.message : 'Epic authentication failed.';
		} finally {
			if (reqSeq === flowSeq) {
				isWaiting = false;
			}
		}
	}

	function startPopupAuth() {
		epicError = null;
		retryNotice = null;
		isWaiting = true;
		popupClosed = false;
		manualFallback = false;
		codeReceived = false;

		const popup = window.open(EPIC_LOGIN_URL, 'epic-oauth-popup', 'width=560,height=680');
		if (!popup) {
			isWaiting = false;
			epicError = 'Popup blocked. Please allow popups and try again.';
			return;
		}
		popupRef = popup;

		clearPoll();
		pollTimer = setInterval(() => {
			if (popupRef?.closed) {
				clearPoll();
				if (!codeReceived) {
					isWaiting = false;
					if (extensionAvailable) {
						popupClosed = false;
						retryNotice =
							'The popup closed before the code was captured. Try connecting again or enter the authorization code manually.';
					} else {
						popupClosed = true;
					}
				}
			}
		}, 500);
	}

	async function handleDisconnect() {
		epicError = null;
		disconnecting = true;
		try {
			await sessionStore.disconnectEpic();
			resetFlow();
		} catch (err) {
			epicError = err instanceof Error ? err.message : 'Failed to disconnect Epic account.';
		} finally {
			disconnecting = false;
		}
	}

	function handleMessage(event: MessageEvent) {
		if (event.origin !== window.location.origin) return;
		const data = event.data as { type?: string; code?: string } | null;
		if (!data || typeof data !== 'object') return;

		if (data.type === 'epic-ext-ready') {
			extensionAvailable = true;
			return;
		}

		if (data.type === 'epic-auth-code' && data.code) {
			codeReceived = true;
			clearPoll();
			if (popupRef && !popupRef.closed) popupRef.close();
			popupClosed = false;
			void submitAuthCode(data.code);
		}
	}

	onMount(() => {
		window.addEventListener('message', handleMessage);
		window.postMessage({ type: 'epic-ext-ping' }, window.location.origin);
		return () => {
			window.removeEventListener('message', handleMessage);
			clearPoll();
		};
	});
</script>

<Modal bind:open maxWidthClass="max-w-xl" onClose={resetFlow}>
	<div class="bg-primary/20 pt-6 pb-6 text-center">
		<div class="flex flex-col items-center gap-2">
			<div class="flex h-14 w-14 items-center justify-center rounded-2xl">
				<img
					class="h-10 w-10 rounded-full bg-primary/10 shadow-lg shadow-primary/15"
					src="/epic-games-svgrepo-com.svg"
					alt="Epic Games logo"
				/>
			</div>
			<h2 class="text-lg font-semibold">Connect Epic Games</h2>
		</div>
	</div>

	<div class="space-y-5 px-6 py-6">
		{#if sessionStore.epicAccountId}
			<div class="space-y-3 text-center">
				<div
					class="flex flex-col items-center gap-1 rounded-xl border border-primary/30 bg-primary/10 px-4 py-3 text-sm text-primary"
				>
					<div class="flex items-center gap-2 font-medium">
						Epic account connected
						<CircleCheckBig class="h-4 w-4" />
					</div>
					<span class="font-mono text-xs text-muted-foreground">
						Account ID: {sessionStore.epicAccountId}
					</span>
				</div>

				<div
					class="flex items-start gap-2.5 rounded-xl border border-border bg-tertiary/10 px-4 py-3 text-left text-xs text-muted-foreground"
				>
					<Info class="mt-0.5 h-4 w-4 shrink-0 text-primary" />
					<p>
						Epic Games keeps friend libraries private by default. Your Epic friends' libraries will
						appear for matching automatically once those friends also connect their Epic account on
						QCoop.
					</p>
				</div>

				<button
					type="button"
					onclick={handleDisconnect}
					disabled={disconnecting}
					class="w-full cursor-pointer rounded-lg border border-border bg-background/40 px-4 py-2 text-sm font-medium transition-colors hover:bg-muted disabled:opacity-50"
				>
					{disconnecting ? 'Disconnecting...' : 'Disconnect Epic account'}
				</button>

				{#if !sessionStore.user}
					<p class="text-xs text-muted-foreground">
						Sign up to keep this connection saved across devices and sessions.
					</p>
				{/if}
			</div>
		{:else}
			{#if extensionAvailable}
				<div
					class="space-y-2 rounded-xl border border-emerald-400/20 bg-emerald-400/5 px-4 py-3 text-xs text-emerald-300"
				>
					<p class="font-medium">Automatic mode (QCoop browser extension detected)</p>
					<ol class="list-inside list-decimal space-y-1 text-left">
						<li>Click "Connect with Epic" below</li>
						<li>Log in to your Epic account in the popup</li>
						<li>We capture the code and connect you automatically</li>
					</ol>
				</div>
			{:else}
				<div
					class="space-y-2 rounded-xl border border-sky-400/20 bg-sky-400/5 px-4 py-3 text-xs text-sky-200"
				>
					<p class="font-semibold">How it works:</p>
					<ol class="list-inside list-decimal space-y-1 text-left">
						<li>Click "Connect with Epic" below</li>
						<li>Log in to your Epic account in the popup</li>
						<li>
							You'll see a JSON response containing your
							<code class="rounded bg-black/30 px-1 text-xs">authorizationCode</code>
						</li>
						<li>Copy the code, close the popup, and paste it here</li>
					</ol>
				</div>
			{/if}

			<p class="text-xs text-muted-foreground">
				Note: Epic friends' libraries appear when those friends also use QCoop. New to Epic Games?
				Sign into the Epic Games Launcher once first so Epic accepts your account terms.
			</p>

			{#if !showCodeInput && !isWaiting}
				<div class="space-y-3">
					{#if retryNotice}
						<div
							class="rounded-lg border border-amber-400/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200"
						>
							{retryNotice}
						</div>
					{/if}
					<button
						type="button"
						onclick={startPopupAuth}
						class="w-full cursor-pointer rounded-lg bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground transition-opacity hover:opacity-90"
					>
						Connect with Epic
					</button>
					{#if extensionAvailable && retryNotice}
						<button
							type="button"
							onclick={() => {
								retryNotice = null;
								manualFallback = true;
							}}
							class="w-full cursor-pointer rounded-lg border border-border px-4 py-2 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
						>
							Enter authorization code manually
						</button>
					{/if}
				</div>
			{/if}

			{#if !showCodeInput && isWaiting}
				<div class="space-y-3 text-center">
					<div
						class="mx-auto h-8 w-8 animate-spin rounded-full border-2 border-primary border-t-transparent"
					></div>
					<div>
						<p class="mb-1 text-sm font-semibold">
							{extensionAvailable ? 'Connecting automatically…' : 'Popup is open'}
						</p>
						<p class="text-xs text-muted-foreground">
							{#if extensionAvailable}
								Log in to your Epic account — we'll handle the rest.
							{:else}
								Log in, copy the <code class="rounded bg-black/30 px-1">authorizationCode</code>,
								then close the popup.
							{/if}
						</p>
					</div>
					<button
						type="button"
						onclick={resetFlow}
						class="cursor-pointer rounded-lg border border-border px-3 py-1.5 text-xs hover:bg-muted"
					>
						Cancel
					</button>
				</div>
			{/if}

			{#if showCodeInput}
				<div class="space-y-4">
					<div
						class="rounded-lg border border-emerald-400/20 bg-emerald-400/5 px-3 py-2 text-center text-sm text-emerald-300"
					>
						Popup closed. Paste your authorization code below.
					</div>

					<div class="space-y-1.5">
						<label for="epic-auth-code" class="text-xs font-medium text-muted-foreground">
							Authorization Code
						</label>
						<input
							id="epic-auth-code"
							type="text"
							bind:value={authCode}
							disabled={isWaiting}
							placeholder="Paste your authorizationCode here"
							class="w-full rounded-lg border border-border bg-input px-3 py-2 text-sm text-foreground outline-none focus:border-primary focus:ring-2 focus:ring-primary/30"
						/>
					</div>

					<div class="flex gap-2">
						<button
							type="button"
							onclick={() => submitAuthCode(authCode)}
							disabled={!authCode.trim() || isWaiting}
							class="flex-1 cursor-pointer rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
						>
							{isWaiting ? 'Authenticating...' : 'Verify & Connect'}
						</button>
						<button
							type="button"
							onclick={resetFlow}
							disabled={isWaiting}
							class="cursor-pointer rounded-lg border border-border px-4 py-2 text-sm hover:bg-muted disabled:opacity-50"
						>
							Cancel
						</button>
					</div>
				</div>
			{/if}
		{/if}

		{#if epicError}
			<p class="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-red-300">
				{epicError}
			</p>
		{/if}
	</div>
</Modal>
