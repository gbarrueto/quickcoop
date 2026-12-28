<script lang="ts">
	import { goto } from '$app/navigation';
	import Gamepad2 from '@lucide/svelte/icons/gamepad-2';
	import Loader2 from '@lucide/svelte/icons/loader-circle';
	import Fold from '$lib/components/Fold.svelte';
	import Modal from '$lib/components/Modal.svelte';
	import Switch from '$lib/components/Switch.svelte';
	import { api, unwrap, type PendingGuestConnections } from '$lib/api-client';
	import { translateApiError } from '$lib/api-errors';
	import { getAuthClient } from '$lib/auth-client';
	import { ACCOUNT_FEATURES } from '$lib/components/landing/account-features';
	import CurrencySelect from '$lib/components/account/CurrencySelect.svelte';
	import type { SteamCurrency } from '$lib/domain/currency';
	import * as m from '$lib/paraglide/messages.js';
	import { STORES, type AccountStore } from '$lib/platforms';
	import { sessionStore } from '$lib/stores/session.svelte';

	let { open = $bindable(false) }: { open: boolean } = $props();

	let mode = $state<'signin' | 'signup'>('signin');
	$effect(() => {
		if (open) mode = sessionStore.authTab;
	});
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
	store: AccountStore,
	detail: string,
	checked: boolean,
	onToggle: (next: boolean) => void
)}
	<label class="flex cursor-pointer items-center gap-3.5 rounded-2xl bg-background/50 px-4 py-3 shadow-inset-well">
		<img src={STORES[store].icon} alt="" class="h-7 w-7 invert" />
		<span class="flex min-w-0 flex-1 flex-col">
			<span class="text-[15px] font-semibold">{STORES[store].name}</span>
			<span class="truncate text-[13px] text-muted-foreground">{detail}</span>
		</span>
		<Switch {checked} disabled={busy} label={STORES[store].name} onchange={() => onToggle(!checked)} />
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
	minlength?: number,
	/** Out of sight: the browser must not ask for it. */
	folded = false
)}
	<div class="flex flex-col gap-1.5">
		<label for={id} class="px-1 text-[13px] text-foreground/80">{label}</label>
		<input
			{id}
			{type}
			{value}
			oninput={(e) => onInput(e.currentTarget.value)}
			required={!folded}
			{minlength}
			{autocomplete}
			{placeholder}
			class="h-11 w-full rounded-full bg-background/70 px-4 text-[15px] text-foreground shadow-inset-well placeholder:text-muted-foreground/70 focus:ring-2 focus:ring-ring/50 focus:outline-none"
		/>
	</div>
{/snippet}

{#snippet submitLabel(idle: string, working: string)}
	{#if busy}
		<Loader2 class="mr-2 h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />
		{working}
	{:else}
		{idle}
	{/if}
{/snippet}

<Modal bind:open maxWidthClass="max-w-md" onClose={handleClose}>
	<div class="brand-band flex flex-col items-center gap-3 px-6 pt-7 pb-5 text-center">
		<span
			class="grid h-14 w-14 place-items-center rounded-2xl bg-background shadow-lg shadow-background/40"
			aria-hidden="true"
		>
			<Gamepad2 class="h-8 w-8 text-secondary" />
		</span>
		<h2 class="text-2xl font-bold tracking-tight">
			{pendingGuest
				? m.auth_link_title()
				: mode === 'signin'
					? m.auth_tab_signin()
					: m.auth_submit_create()}
		</h2>
	</div>

	<div class="honeycomb flex flex-col gap-5 p-5 sm:p-6">
		{#if pendingGuest}
			<p class="text-center text-sm text-muted-foreground">{m.auth_link_desc()}</p>
			<div class="flex flex-col gap-2.5">
				{#if pendingGuest.steamId}
					{@render guestOption(
						'steam',
						m.steam_id_label({ id: pendingGuest.steamId }),
						linkSteam,
						(v) => (linkSteam = v)
					)}
				{/if}
				{#if pendingGuest.epic}
					{@render guestOption(
						'epic',
						pendingGuest.epic.displayName || pendingGuest.epic.accountId,
						linkEpic,
						(v) => (linkEpic = v)
					)}
				{/if}
			</div>

			<div class="flex flex-col items-center gap-2">
				<button type="button" onclick={handleConfirmLink} disabled={busy} class="pill-btn is-accent">
					{@render submitLabel(m.auth_link_selected(), m.auth_linking())}
				</button>
				<button type="button" onclick={handleSkipLink} disabled={busy} class="pill-btn is-ghost">
					{m.auth_skip_fresh()}
				</button>
			</div>
		{:else}
			<div class="relative grid grid-cols-2 rounded-full bg-background/60 p-1 shadow-inset-well">
				<span
					aria-hidden="true"
					class="absolute inset-y-1 left-1 w-[calc(50%-0.25rem)] rounded-full bg-primary transition-transform duration-300 ease-out motion-reduce:transition-none {mode ===
					'signup'
						? 'translate-x-full'
						: ''}"
				></span>
				{#each ['signin', 'signup'] as const as tab (tab)}
					<button
						type="button"
						onclick={() => switchMode(tab)}
						aria-pressed={mode === tab}
						class="relative h-9 cursor-pointer rounded-full text-sm font-semibold transition-colors duration-300 {mode === tab
							? 'text-foreground'
							: 'text-muted-foreground hover:text-foreground'}"
					>
						{tab === 'signin' ? m.auth_tab_signin() : m.auth_tab_signup()}
					</button>
				{/each}
			</div>

			<!-- The gaps live inside the folds, so nothing jumps when one closes. -->
			<div>
				<Fold open={mode === 'signup'}>
					<ul class="grid grid-cols-4 gap-1 pb-5" aria-label={m.landing_with_account()}>
						{#each ACCOUNT_FEATURES as benefit, index (benefit.icon)}
							<li
								class="flex flex-col items-center gap-2 text-center"
								style:--delay="{120 + index * 70}ms"
							>
								<span class="access-emblem" class:is-lit={mode === 'signup'}>
									<benefit.icon class="h-5.5 w-5.5" aria-hidden="true" />
								</span>
								<span class="text-xs leading-snug text-balance">{benefit.label()}</span>
							</li>
						{/each}
					</ul>
				</Fold>

			<form onsubmit={handleSubmit} class="flex flex-col">
				<Fold open={mode === 'signup'}>
					<div class="pb-4">
					{@render field(
						'auth-name',
						m.auth_label_name(),
						'text',
						name,
						(v) => (name = v),
						'name',
						m.auth_placeholder_name(),
						undefined,
						mode === 'signin'
					)}
					</div>
				</Fold>

				{@render field(
					'auth-email',
					m.auth_label_email(),
					'email',
					email,
					(v) => (email = v),
					'email',
					m.auth_placeholder_email()
				)}

				<div class="h-4"></div>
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

				<Fold open={mode === 'signup'}>
					<div class="flex flex-col gap-1.5 pt-4">
						<label for="auth-currency" class="px-1 text-[13px] text-foreground/80">
							{m.auth_label_currency()}
						</label>
						<CurrencySelect
							id="auth-currency"
							value={preferredCurrency}
							onchange={(currency) => (preferredCurrency = currency)}
							class="w-full"
						/>
					</div>
				</Fold>

				<button type="submit" disabled={busy} class="pill-btn is-accent mt-5 w-full">
					{@render submitLabel(
						mode === 'signin' ? m.auth_tab_signin() : m.auth_submit_create(),
						mode === 'signin' ? m.auth_signing_in() : m.auth_creating_account()
					)}
				</button>
			</form>
			</div>
		{/if}

		{#if error}
			<p role="alert" class="px-1 text-[13px] text-red-300">{error}</p>
		{/if}
	</div>
</Modal>
