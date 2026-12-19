<script lang="ts">
	import type { Snippet } from 'svelte';
	import { Gamepad2, Globe } from '@lucide/svelte';
	import AuthDialog from '$lib/components/landing/AuthDialog.svelte';
	import { getInitials } from '$lib/domain/friends';
	import * as m from '$lib/paraglide/messages.js';
	import { getLocale, isLocale, locales, setLocale, type Locale } from '$lib/paraglide/runtime.js';
	import { sessionStore } from '$lib/stores/session.svelte';

	const LOCALE_LABELS: Record<Locale, string> = {
		es: 'Español',
		en: 'English',
		pt: 'Português',
		ja: '日本語'
	};

	let { actions }: { actions?: Snippet } = $props();

	let authOpen = $state(false);
	const currentLocale = getLocale();

	$effect(() => {
		if (!sessionStore.signInRequested || !sessionStore.hydrated) return;
		sessionStore.signInRequested = false;
		if (!sessionStore.user) authOpen = true;
	});

	function handleLocaleChange(event: Event) {
		const next = (event.currentTarget as HTMLSelectElement).value;
		if (isLocale(next) && next !== currentLocale) {
			void setLocale(next);
		}
	}
</script>

<header class="relative z-10 flex items-center justify-between gap-4">
	<a href={sessionStore.canBeginMatching ? '/lobby' : '/'} class="flex items-center gap-2">
		<span class="flex h-10 w-10 items-center justify-center rounded-lg bg-primary">
			<Gamepad2 class="h-6 w-6 text-primary-foreground" />
		</span>
		<span class="text-xl font-bold tracking-tight">QCoop</span>
	</a>

	<nav aria-label={m.nav_primary()} class="flex items-center gap-1 sm:gap-2">
		{@render actions?.()}
		<label class="nav-link relative gap-1.5">
			<Globe class="h-4 w-4 shrink-0 opacity-75" aria-hidden="true" />
			<select
				aria-label={m.lang_select_label()}
				value={currentLocale}
				onchange={handleLocaleChange}
				class="cursor-pointer bg-transparent text-sm text-inherit focus:outline-none"
			>
				{#each locales as locale (locale)}
					<option value={locale} class="bg-popover text-popover-foreground">
						{LOCALE_LABELS[locale]}
					</option>
				{/each}
			</select>
		</label>
		{#if sessionStore.user}
			<a href="/account" class="nav-link">{m.nav_account()}</a>
		{/if}
		{#if !sessionStore.hydrated}
			<!-- Until the session answers, show neither state: no "Sign in" flash for signed-in users. -->
			<span class="ml-2 h-9 w-9" aria-hidden="true"></span>
		{:else if sessionStore.user}
			<button type="button" onclick={() => void sessionStore.logout()} class="nav-link">
				{m.nav_sign_out()}
			</button>
			<span
				title={sessionStore.user.name}
				aria-hidden="true"
				class="ml-2 flex h-9 w-9 items-center justify-center rounded-full bg-primary text-sm font-semibold shadow-inset-highlight"
			>
				{getInitials(sessionStore.user.name)}
			</span>
		{:else}
			<button
				type="button"
				onclick={() => (authOpen = true)}
				class="pill-btn ml-2 h-9 font-medium"
			>
				{m.nav_sign_in()}
			</button>
		{/if}
	</nav>
</header>

<AuthDialog bind:open={authOpen} />
