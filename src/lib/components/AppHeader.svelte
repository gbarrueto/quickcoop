<script lang="ts">
	import type { Snippet } from 'svelte';
	import ChevronDown from '@lucide/svelte/icons/chevron-down';
	import Gamepad2 from '@lucide/svelte/icons/gamepad-2';
	import Globe from '@lucide/svelte/icons/globe';
	import LibraryBig from '@lucide/svelte/icons/library-big';
	import LogIn from '@lucide/svelte/icons/log-in';
	import LogOut from '@lucide/svelte/icons/log-out';
	import Users from '@lucide/svelte/icons/users';
	import { page } from '$app/state';
	import Avatar from '$lib/components/Avatar.svelte';
	import Select from '$lib/components/Select.svelte';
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

	const PAGES = [
		{ href: '/lobby', label: m.nav_lobby, icon: Users },
		{ href: '/matching', label: m.nav_matching, icon: LibraryBig }
	];
	/** Both pages need a connected store, and send anyone without one to the landing page. */
	let showPages = $derived(sessionStore.localReady && sessionStore.canBeginMatching);

	const currentLocale = getLocale();

	const localeOptions = locales.map((locale) => ({ value: locale, label: LOCALE_LABELS[locale] }));

	function handleLocaleChange(next: string) {
		if (isLocale(next) && next !== currentLocale) {
			void setLocale(next);
		}
	}
</script>

<header class="app-header sticky top-0 z-30 w-full shrink-0">
	<div
		class="mx-auto flex h-full items-center justify-between gap-2 px-3 sm:gap-4 sm:px-6 {wide
			? 'lg:px-[7%]'
			: 'max-w-400 lg:px-14'}"
	>
		<nav aria-label={m.nav_primary()} class="flex items-center gap-1 md:gap-3">
			<a
				href={sessionStore.canBeginMatching ? '/lobby' : '/'}
				aria-label="QCoop"
				class="brand-link flex items-center gap-2 rounded-lg"
			>
				<span
					class="brand-mark flex h-9 w-9 items-center justify-center rounded-lg bg-background lg:h-10 lg:w-10"
				>
					<Gamepad2 class="h-5 w-5 text-secondary lg:h-6 lg:w-6" />
				</span>
				<span class="text-xl font-bold tracking-tight {showPages ? 'max-sm:hidden' : ''}">QCoop</span>
			</a>
			{#if showPages}
				{#each PAGES as { href, label, icon: Icon } (href)}
					<a
						{href}
						aria-label={label()}
						aria-current={page.url.pathname === href ? 'page' : undefined}
						class="nav-link aria-[current=page]:bg-background/30 aria-[current=page]:font-semibold aria-[current=page]:text-foreground"
					>
						<Icon class="h-5 w-5 md:hidden" aria-hidden="true" />
						<span class="max-md:hidden">{label()}</span>
					</a>
				{/each}
			{/if}
		</nav>

		<div class="flex items-center gap-1 sm:gap-2">
			{@render actions?.()}
			<Select
				label={m.lang_select_label()}
				value={currentLocale}
				options={localeOptions}
				onchange={handleLocaleChange}
				triggerClass="nav-link gap-1.5"
			>
				{#snippet trigger({ open })}
					<Globe class="h-4 w-4 shrink-0 opacity-75" aria-hidden="true" />
					<span class="text-sm uppercase sm:hidden">{currentLocale}</span>
					<span class="hidden text-sm sm:inline">{LOCALE_LABELS[currentLocale]}</span>
					<ChevronDown
						class="h-3.5 w-3.5 shrink-0 opacity-65 transition-transform max-sm:hidden motion-reduce:transition-none {open
							? 'rotate-180'
							: ''}"
						aria-hidden="true"
					/>
				{/snippet}
			</Select>
			{#if !sessionStore.hydrated}
				<!-- Until the session answers, show neither state: no "Sign in" flash for signed-in users. -->
				<span class="skeleton ml-2 h-9 w-9 rounded-full" aria-hidden="true"></span>
			{:else if sessionStore.user}
				<button
					type="button"
					onclick={() => void sessionStore.logout()}
					aria-label={m.nav_sign_out()}
					class="nav-link"
				>
					<LogOut class="h-5 w-5 sm:hidden" aria-hidden="true" />
					<span class="hidden sm:inline">{m.nav_sign_out()}</span>
				</button>
				<a
					href="/account"
					aria-label={m.nav_account()}
					title={m.nav_account()}
					aria-current={page.url.pathname === '/account' ? 'page' : undefined}
					class="avatar-link ml-2 flex h-9 w-9 rounded-full"
				>
					<Avatar
						seed={sessionStore.user.id}
						initials={getInitials(sessionStore.user.name)}
						url={sessionStore.user.profileImage}
						background="var(--color-secondary)"
						class="h-9 w-9 text-sm text-background"
					/>
				</a>
			{:else}
				<button
					type="button"
					onclick={() => (sessionStore.activeDialog = 'auth')}
					aria-label={m.nav_sign_in()}
					class="pill-btn h-9 font-medium sm:ml-2 {showPages ? 'max-sm:px-2.5' : ''}"
				>
					{#if showPages}
						<LogIn class="h-5 w-5 sm:hidden" aria-hidden="true" />
					{/if}
					<span class={showPages ? 'max-sm:hidden' : ''}>{m.nav_sign_in()}</span>
				</button>
			{/if}
		</div>
	</div>
</header>
