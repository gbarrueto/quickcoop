<script lang="ts">
	import type { Snippet } from 'svelte';
	import { ChevronDown, Gamepad2, Globe } from '@lucide/svelte';
	import { page } from '$app/state';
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

	/** `wide` spans the inner row across the matching grid's centre column instead of the page width. */
	let { actions, wide = false }: { actions?: Snippet; wide?: boolean } = $props();

	const currentLocale = getLocale();

	function handleLocaleChange(event: Event) {
		const next = (event.currentTarget as HTMLSelectElement).value;
		if (isLocale(next) && next !== currentLocale) {
			void setLocale(next);
		}
	}
</script>

<header class="app-header sticky top-0 z-30 w-full shrink-0">
	<div
		class="mx-auto flex h-full items-center justify-between gap-4 px-4 sm:px-6 {wide
			? 'lg:px-[7%]'
			: 'max-w-400 lg:px-14'}"
	>
		<a
			href={sessionStore.canBeginMatching ? '/lobby' : '/'}
			class="brand-link flex items-center gap-2 rounded-lg"
		>
			<span
				class="brand-mark flex h-9 w-9 items-center justify-center rounded-lg bg-background lg:h-10 lg:w-10"
			>
				<Gamepad2 class="h-5 w-5 text-secondary lg:h-6 lg:w-6" />
			</span>
			<span class="text-xl font-bold tracking-tight">QCoop</span>
		</a>

		<nav aria-label={m.nav_primary()} class="flex items-center gap-1 sm:gap-2">
			{@render actions?.()}
			<label class="nav-link relative gap-1.5">
				<Globe class="h-4 w-4 shrink-0 opacity-75" aria-hidden="true" />
				<span class="text-sm uppercase sm:hidden" aria-hidden="true">{currentLocale}</span>
				<span class="hidden text-sm sm:inline" aria-hidden="true">{LOCALE_LABELS[currentLocale]}</span>
				<ChevronDown class="h-3.5 w-3.5 shrink-0 opacity-65" aria-hidden="true" />
				<select
					aria-label={m.lang_select_label()}
					value={currentLocale}
					onchange={handleLocaleChange}
					class="absolute inset-0 h-full w-full cursor-pointer opacity-0"
				>
					{#each locales as locale (locale)}
						<option value={locale} class="bg-popover text-popover-foreground">
							{LOCALE_LABELS[locale]}
						</option>
					{/each}
				</select>
			</label>
			{#if !sessionStore.hydrated}
				<!-- Until the session answers, show neither state: no "Sign in" flash for signed-in users. -->
				<span class="ml-2 h-9 w-9" aria-hidden="true"></span>
			{:else if sessionStore.user}
				<button type="button" onclick={() => void sessionStore.logout()} class="nav-link">
					{m.nav_sign_out()}
				</button>
				<a
					href="/account"
					aria-label={m.nav_account()}
					title={m.nav_account()}
					aria-current={page.url.pathname === '/account' ? 'page' : undefined}
					class="avatar-link ml-2 flex h-9 w-9 items-center justify-center rounded-full bg-secondary text-sm font-semibold text-background"
				>
					{getInitials(sessionStore.user.name)}
				</a>
			{:else}
				<button
					type="button"
					onclick={() => (sessionStore.activeDialog = 'auth')}
					class="pill-btn ml-2 h-9 font-medium"
				>
					{m.nav_sign_in()}
				</button>
			{/if}
		</nav>
	</div>
</header>
