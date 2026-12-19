<script lang="ts">
	import { goto } from '$app/navigation';
	import { Gamepad2, Link2, Loader2 } from '@lucide/svelte';
	import Modal from '$lib/components/Modal.svelte';
	import { api, unwrap, type PendingGuestConnections } from '$lib/api-client';
	import { translateApiError } from '$lib/api-errors';
	import { getAuthClient } from '$lib/auth-client';
	import CurrencySelect from '$lib/components/account/CurrencySelect.svelte';
	import type { SteamCurrency } from '$lib/domain/currency';
	import * as m from '$lib/paraglide/messages.js';
	import { sessionStore } from '$lib/stores/session.svelte';

	let { open = $bindable(false) }: { open: boolean } = $props();

	let mode = $state<'signin' | 'signup'>('signin');
	let name = $state('');
	let email = $state('');
	let password = $state('');
	let preferredCurrency = $state<SteamCurrency | null>(null);
	let busy = $state(false);
	let error = $state<string | null>(null);

	let pendingGuest = $state<PendingGuestConnections | null>(null);
	let linkSteam = $state(true);
	let linkEpic = $state(true);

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
		busy = false;
		if (wasConfirming) void sessionStore.hydrate();
	}

	async function handleSubmit(event: SubmitEvent) {
		event.preventDefault();
		error = null;

		const cleanEmail = email.trim();
		const cleanName = name.trim();
		if (!cleanEmail || !password) {
			error = m.auth_err_credentials_required();
			return;
		}
		if (mode === 'signup' && !cleanName) {
			error = m.auth_err_name_required();
			return;
		}

		busy = true;
		try {
			const authClient = getAuthClient();
			const res =
				mode === 'signin'
					? await authClient.signIn.email({ email: cleanEmail, password })
					: await authClient.signUp.email({ email: cleanEmail, password, name: cleanName });

			if (res.error) {
				error = translateApiError(res.error.code, res.error.message || m.auth_err_signin_check());
				return;
			}

			password = '';
			if (mode === 'signup' && preferredCurrency) {
				// The account exists by now, so a failed save does not undo the sign-up.
				await unwrap(
					api.me['preferred-currency'].$put({ json: { preferredCurrency } })
				).catch(() => {});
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
			error = err instanceof Error ? err.message : m.auth_err_signin();
		} finally {
			busy = false;
		}
	}

	async function runGuestAction(fn: () => Promise<boolean>, fallback: string) {
		error = null;
		busy = true;
		try {
			if (!(await fn())) return;
			pendingGuest = null;
			finishSignIn();
		} catch (err) {
			error = err instanceof Error ? err.message : fallback;
		} finally {
			busy = false;
		}
	}

	const handleConfirmLink = () =>
		runGuestAction(async () => {
			if (!pendingGuest) return false;
			const { errors } = await sessionStore.confirmGuestLink({
				linkSteam: Boolean(pendingGuest.steamId) && linkSteam,
				linkEpic: Boolean(pendingGuest.epic) && linkEpic
			});
			if (errors.length > 0) {
				error = errors.join(' ');
				return false;
			}
			return true;
		}, m.auth_err_link_guest());

	const handleSkipLink = () =>
		runGuestAction(async () => {
			await sessionStore.skipGuestLink();
			return true;
		}, m.auth_err_discard_guest());
</script>

{#snippet guestOption(
	title: string,
	detail: string,
	checked: boolean,
	onToggle: (next: boolean) => void,
	mono = false
)}
	<label
		class="flex cursor-pointer items-start gap-3 rounded-xl border border-border bg-background/50 p-3 text-sm transition-colors hover:border-primary/50"
	>
		<input
			type="checkbox"
			{checked}
			onchange={(e) => onToggle(e.currentTarget.checked)}
			disabled={busy}
			class="mt-0.5 h-4 w-4 accent-primary"
		/>
		<div class="min-w-0">
			<p class="font-medium text-foreground">{title}</p>
			<p class="truncate text-xs text-muted-foreground {mono ? 'font-mono' : ''}">{detail}</p>
		</div>
	</label>
{/snippet}

{#snippet field(
	id: string,
	label: string,
	type: 'text' | 'email' | 'password',
	value: string,
	onInput: (next: string) => void,
	autocomplete: 'name' | 'email' | 'current-password' | 'new-password',
	placeholder: string,
	minlength?: number
)}
	<div class="space-y-1.5">
		<label for={id} class="text-xs font-medium text-muted-foreground">{label}</label>
		<input
			{id}
			{type}
			{value}
			oninput={(e) => onInput(e.currentTarget.value)}
			required
			{minlength}
			{autocomplete}
			{placeholder}
			class="w-full rounded-lg border border-border bg-input px-3 py-2 text-sm text-foreground outline-none focus:border-primary focus:ring-2 focus:ring-primary/30"
		/>
	</div>
{/snippet}

{#snippet submitBtn(
	type: 'submit' | 'button',
	idleLabel: string,
	busyLabel: string,
	onclick?: () => void
)}
	<button
		{type}
		{onclick}
		disabled={busy}
		class="flex w-full cursor-pointer items-center justify-center gap-2 rounded-lg bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60"
	>
		{#if busy}
			<Loader2 class="h-4 w-4 animate-spin" />
			{busyLabel}
		{:else}
			{idleLabel}
		{/if}
	</button>
{/snippet}

<Modal bind:open maxWidthClass="max-w-md" onClose={handleClose}>
	{#if pendingGuest}
		<div class="bg-primary/20 px-6 py-6 text-center">
			<div
				class="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-xl bg-primary text-primary-foreground shadow-lg shadow-primary/20"
			>
				<Link2 class="h-6 w-6" />
			</div>
			<h2 class="text-lg font-semibold">{m.auth_link_title()}</h2>
			<p class="mt-1 text-xs text-muted-foreground">
				{m.auth_link_desc_prefix()}
				<strong class="hl">{m.auth_link_desc_hl()}</strong>.
			</p>
		</div>

		<div class="space-y-4 p-6">
			<div class="space-y-2.5">
				{#if pendingGuest.steamId}
					{@render guestOption(
						'Steam',
						m.steam_id_label({ id: pendingGuest.steamId }),
						linkSteam,
						(v) => (linkSteam = v),
						true
					)}
				{/if}
				{#if pendingGuest.epic}
					{@render guestOption(
						'Epic Games',
						pendingGuest.epic.displayName || pendingGuest.epic.accountId,
						linkEpic,
						(v) => (linkEpic = v)
					)}
				{/if}
			</div>

			{#if error}
				<p
					class="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-red-300"
				>
					{error}
				</p>
			{/if}

			<div class="space-y-2">
				{@render submitBtn('button', m.auth_link_selected(), m.auth_linking(), handleConfirmLink)}
				<button
					type="button"
					onclick={handleSkipLink}
					disabled={busy}
					class="w-full cursor-pointer rounded-lg border border-border px-4 py-2 text-sm font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:cursor-not-allowed disabled:opacity-60"
				>
					{m.auth_skip_fresh()}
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
				{mode === 'signin' ? m.auth_welcome_back() : m.auth_create_title()}
			</h2>
			<p class="mt-1 text-xs text-muted-foreground">
				{m.auth_subtitle()}
			</p>
		</div>

		<div class="space-y-5 p-6">
			<div class="grid grid-cols-2 rounded-xl border border-border bg-background/50 p-1 text-sm">
				{#each ['signin', 'signup'] as const as tab (tab)}
					<button
						type="button"
						onclick={() => switchMode(tab)}
						class="cursor-pointer rounded-lg py-1.5 font-medium transition-colors {mode === tab
							? 'bg-primary text-primary-foreground'
							: 'text-muted-foreground hover:text-foreground'}"
					>
						{tab === 'signin' ? m.auth_tab_signin() : m.auth_tab_signup()}
					</button>
				{/each}
			</div>

			<form onsubmit={handleSubmit} class="space-y-4">
				{#if mode === 'signup'}
					{@render field(
						'auth-name',
						m.auth_label_name(),
						'text',
						name,
						(v) => (name = v),
						'name',
						m.auth_placeholder_name()
					)}
				{/if}

				{@render field(
					'auth-email',
					m.auth_label_email(),
					'email',
					email,
					(v) => (email = v),
					'email',
					m.auth_placeholder_email()
				)}

				{@render field(
					'auth-password',
					m.auth_label_password(),
					'password',
					password,
					(v) => (password = v),
					mode === 'signin' ? 'current-password' : 'new-password',
					'••••••••',
					8
				)}

				{#if mode === 'signup'}
					<div class="space-y-1.5">
						<label for="auth-currency" class="text-xs font-medium text-muted-foreground">
							{m.auth_label_currency()}
						</label>
						<CurrencySelect
							id="auth-currency"
							value={preferredCurrency}
							onchange={(currency) => (preferredCurrency = currency)}
							class="w-full"
						/>
						<p class="text-xs text-muted-foreground">
							{m.auth_currency_hint()}
						</p>
					</div>
				{/if}

				{#if error}
					<p
						class="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-red-300"
					>
						{error}
					</p>
				{/if}

				{@render submitBtn(
					'submit',
					mode === 'signin' ? m.auth_tab_signin() : m.auth_submit_create(),
					mode === 'signin' ? m.auth_signing_in() : m.auth_creating_account()
				)}
			</form>
		</div>
	{/if}
</Modal>
