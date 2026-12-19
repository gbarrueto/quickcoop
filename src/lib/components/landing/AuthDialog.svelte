<script lang="ts">
	import { goto } from '$app/navigation';
	import { Gamepad2, Link2, Loader2 } from '@lucide/svelte';
	import Modal from '$lib/components/Modal.svelte';
	import { apiClient, type PendingGuestConnections } from '$lib/api-client';
	import { getAuthClient } from '$lib/auth-client';
	import StoreCountrySelect from '$lib/components/account/StoreCountrySelect.svelte';
	import type { StoreCountry } from '$lib/domain/store-country';
	import { sessionStore } from '$lib/stores/session.svelte';

	let { open = $bindable(false) }: { open: boolean } = $props();

	let mode = $state<'signin' | 'signup'>('signin');
	let name = $state('');
	let email = $state('');
	let password = $state('');
	let storeCountry = $state<StoreCountry | null>(null);
	let loading = $state(false);
	let error = $state<string | null>(null);

	let pendingGuest = $state<PendingGuestConnections | null>(null);
	let linkSteam = $state(true);
	let linkEpic = $state(true);
	let confirming = $state(false);

	/** Every finished sign-in or sign-up lands in the lobby. */
	function finishSignIn() {
		open = false;
		void goto('/lobby');
	}

	function switchMode(next: 'signin' | 'signup') {
		mode = next;
		error = null;
	}

	function handleClose() {
		const wasConfirming = pendingGuest !== null;
		error = null;
		password = '';
		pendingGuest = null;
		confirming = false;
		if (wasConfirming) {
			void sessionStore.hydrate();
		}
	}

	async function handleSubmit(event: SubmitEvent) {
		event.preventDefault();
		error = null;

		const cleanEmail = email.trim();
		const cleanName = name.trim();
		if (!cleanEmail || !password) {
			error = 'Please enter your email and password.';
			return;
		}
		if (mode === 'signup' && !cleanName) {
			error = 'Please enter your display name.';
			return;
		}

		loading = true;
		try {
			const authClient = getAuthClient();
			const res =
				mode === 'signin'
					? await authClient.signIn.email({ email: cleanEmail, password })
					: await authClient.signUp.email({ email: cleanEmail, password, name: cleanName });

			if (res.error) {
				error = res.error.message || 'Could not sign in. Check your email and password.';
				return;
			}

			password = '';
			if (mode === 'signup' && storeCountry) {
				// The account exists by now, so a failed save does not undo the sign-up.
				await apiClient.setStoreCountry(storeCountry).catch(() => {});
			}
			const pending = await sessionStore.onAuthSuccess();
			if (pending && (pending.steamId || pending.epic)) {
				pendingGuest = pending;
				linkSteam = Boolean(pending.steamId);
				linkEpic = Boolean(pending.epic);
				return;
			}

			finishSignIn();
		} catch (err) {
			error = err instanceof Error ? err.message : 'Could not sign in.';
		} finally {
			loading = false;
		}
	}

	async function handleConfirmLink() {
		if (!pendingGuest) return;
		error = null;
		confirming = true;
		try {
			const { errors } = await sessionStore.confirmGuestLink({
				linkSteam: Boolean(pendingGuest.steamId) && linkSteam,
				linkEpic: Boolean(pendingGuest.epic) && linkEpic
			});
			if (errors.length > 0) {
				error = errors.join(' ');
				return;
			}
			pendingGuest = null;
			finishSignIn();
		} catch (err) {
			error = err instanceof Error ? err.message : 'Could not link connected accounts.';
		} finally {
			confirming = false;
		}
	}

	async function handleSkipLink() {
		error = null;
		confirming = true;
		try {
			await sessionStore.skipGuestLink();
			pendingGuest = null;
			finishSignIn();
		} catch (err) {
			error = err instanceof Error ? err.message : 'Could not discard the accounts connected in this browser.';
		} finally {
			confirming = false;
		}
	}
</script>

<Modal bind:open maxWidthClass="max-w-md" onClose={handleClose}>
	{#if pendingGuest}
		<div class="bg-primary/20 px-6 py-6 text-center">
			<div
				class="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-xl bg-primary text-primary-foreground shadow-lg shadow-primary/20"
			>
				<Link2 class="h-6 w-6" />
			</div>
			<h2 class="text-lg font-semibold">Link connected accounts?</h2>
			<p class="mt-1 text-xs text-muted-foreground">
				We found store accounts connected in this browser.
				<strong class="hl">Choose which ones belong to your QuickCoop account</strong>.
			</p>
		</div>

		<div class="space-y-4 p-6">
			<div class="space-y-2.5">
				{#if pendingGuest.steamId}
					<label
						class="flex cursor-pointer items-start gap-3 rounded-xl border border-border bg-background/50 p-3 text-sm transition-colors hover:border-primary/50"
					>
						<input
							type="checkbox"
							bind:checked={linkSteam}
							disabled={confirming}
							class="mt-0.5 h-4 w-4 accent-primary"
						/>
						<div class="min-w-0">
							<p class="font-medium text-foreground">Steam</p>
							<p class="truncate font-mono text-xs text-muted-foreground">
								Steam ID: {pendingGuest.steamId}
							</p>
						</div>
					</label>
				{/if}

				{#if pendingGuest.epic}
					<label
						class="flex cursor-pointer items-start gap-3 rounded-xl border border-border bg-background/50 p-3 text-sm transition-colors hover:border-primary/50"
					>
						<input
							type="checkbox"
							bind:checked={linkEpic}
							disabled={confirming}
							class="mt-0.5 h-4 w-4 accent-primary"
						/>
						<div class="min-w-0">
							<p class="font-medium text-foreground">Epic Games</p>
							<p class="truncate text-xs text-muted-foreground">
								{pendingGuest.epic.displayName || pendingGuest.epic.accountId}
							</p>
						</div>
					</label>
				{/if}
			</div>

			{#if error}
				<p class="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-red-300">
					{error}
				</p>
			{/if}

			<div class="space-y-2">
				<button
					type="button"
					onclick={handleConfirmLink}
					disabled={confirming}
					class="flex w-full cursor-pointer items-center justify-center gap-2 rounded-lg bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60"
				>
					{#if confirming}
						<Loader2 class="h-4 w-4 animate-spin" />
						Linking...
					{:else}
						Link selected
					{/if}
				</button>
				<button
					type="button"
					onclick={handleSkipLink}
					disabled={confirming}
					class="w-full cursor-pointer rounded-lg border border-border px-4 py-2 text-sm font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:cursor-not-allowed disabled:opacity-60"
				>
					Skip and start fresh
				</button>
			</div>
		</div>
	{:else}
		<div class="bg-primary/20 px-6 py-6 text-center">
			<div
				class="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-xl bg-primary text-primary-foreground shadow-lg shadow-primary/20"
			>
				<Gamepad2 class="h-6 w-6" />
			</div>
			<h2 class="text-lg font-semibold">
				{mode === 'signin' ? 'Welcome back to QCoop' : 'Create your QCoop account'}
			</h2>
			<p class="mt-1 text-xs text-muted-foreground">
				Save your linked accounts and PC specs across devices.
			</p>
		</div>

		<div class="space-y-5 p-6">
			<div class="grid grid-cols-2 rounded-xl border border-border bg-background/50 p-1 text-sm">
				<button
					type="button"
					onclick={() => switchMode('signin')}
					class="cursor-pointer rounded-lg py-1.5 font-medium transition-colors {mode === 'signin'
						? 'bg-primary text-primary-foreground'
						: 'text-muted-foreground hover:text-foreground'}"
				>
					Sign In
				</button>
				<button
					type="button"
					onclick={() => switchMode('signup')}
					class="cursor-pointer rounded-lg py-1.5 font-medium transition-colors {mode === 'signup'
						? 'bg-primary text-primary-foreground'
						: 'text-muted-foreground hover:text-foreground'}"
				>
					Sign Up
				</button>
			</div>

			<form onsubmit={handleSubmit} class="space-y-4">
				{#if mode === 'signup'}
					<div class="space-y-1.5">
						<label for="auth-name" class="text-xs font-medium text-muted-foreground">Name</label>
						<input
							id="auth-name"
							type="text"
							bind:value={name}
							required
							autocomplete="name"
							placeholder="PlayerOne"
							class="w-full rounded-lg border border-border bg-input px-3 py-2 text-sm text-foreground outline-none focus:border-primary focus:ring-2 focus:ring-primary/30"
						/>
					</div>
				{/if}

				<div class="space-y-1.5">
					<label for="auth-email" class="text-xs font-medium text-muted-foreground">Email</label>
					<input
						id="auth-email"
						type="email"
						bind:value={email}
						required
						autocomplete="email"
						placeholder="you@example.com"
						class="w-full rounded-lg border border-border bg-input px-3 py-2 text-sm text-foreground outline-none focus:border-primary focus:ring-2 focus:ring-primary/30"
					/>
				</div>

				<div class="space-y-1.5">
					<label for="auth-password" class="text-xs font-medium text-muted-foreground">Password</label>
					<input
						id="auth-password"
						type="password"
						bind:value={password}
						required
						minlength={8}
						autocomplete={mode === 'signin' ? 'current-password' : 'new-password'}
						placeholder="••••••••"
						class="w-full rounded-lg border border-border bg-input px-3 py-2 text-sm text-foreground outline-none focus:border-primary focus:ring-2 focus:ring-primary/30"
					/>
				</div>

				{#if mode === 'signup'}
					<div class="space-y-1.5">
						<label for="auth-store-country" class="text-xs font-medium text-muted-foreground">
							Steam store country (optional)
						</label>
						<StoreCountrySelect
							id="auth-store-country"
							value={storeCountry}
							onchange={(country) => (storeCountry = country)}
							class="w-full"
						/>
						<p class="text-xs text-muted-foreground">
							Steam prices show in that store's currency. You can change it in your account.
						</p>
					</div>
				{/if}

				{#if error}
					<p class="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-red-300">
						{error}
					</p>
				{/if}

				<button
					type="submit"
					disabled={loading}
					class="flex w-full cursor-pointer items-center justify-center gap-2 rounded-lg bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60"
				>
					{#if loading}
						<Loader2 class="h-4 w-4 animate-spin" />
						{mode === 'signin' ? 'Signing in...' : 'Creating account...'}
					{:else}
						{mode === 'signin' ? 'Sign In' : 'Create Account'}
					{/if}
				</button>
			</form>
		</div>
	{/if}
</Modal>
