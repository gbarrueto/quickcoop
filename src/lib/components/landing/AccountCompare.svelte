<script lang="ts">
	import Gamepad2 from '@lucide/svelte/icons/gamepad-2';
	import Link2 from '@lucide/svelte/icons/link-2';
	import Users from '@lucide/svelte/icons/users';
	import { ACCOUNT_FEATURES } from '$lib/components/landing/account-features';
	import * as m from '$lib/paraglide/messages.js';
	import { sessionStore } from '$lib/stores/session.svelte';

	/** What works without an account comes first. */
	const FEATURES = [
		{ icon: Link2, label: m.landing_feature_stores, guest: true },
		{ icon: Users, label: m.landing_feature_compare, guest: true },
		...ACCOUNT_FEATURES.map((feature) => ({ ...feature, guest: false }))
	];

	let withAccount = $state(false);

	const SWITCH_ON_MS = 700;

	/** Turns itself on once, when it comes into view, so what an account adds is seen lighting up. */
	function switchOnInView(node: HTMLElement) {
		let timer: ReturnType<typeof setTimeout> | undefined;
		const observer = new IntersectionObserver(
			([entry]) => {
				if (!entry.isIntersecting) return;
				observer.disconnect();
				timer = setTimeout(() => (withAccount = true), SWITCH_ON_MS);
			},
			{ threshold: 0.6 }
		);
		observer.observe(node);
		// A choice made before that is the player's.
		const stop = () => {
			observer.disconnect();
			clearTimeout(timer);
		};
		node.addEventListener('click', stop, { once: true });
		return stop;
	}
</script>

<section
	aria-labelledby="account-title"
	class="honeycomb mx-auto flex w-full max-w-4xl flex-col items-center gap-6 overflow-hidden sm:gap-8 rounded-3xl bg-surface-raised px-4 py-7 shadow-panel sm:px-8 sm:py-10"
	{@attach switchOnInView}
>
	<h2 id="account-title" class="text-center text-2xl font-bold tracking-tight text-balance sm:text-3xl">
		{m.landing_account_title()}
	</h2>

	<div class="grid w-full max-w-md grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-3 sm:gap-4">
		<button
			type="button"
			tabindex="-1"
			aria-hidden="true"
			onclick={() => (withAccount = false)}
			class="cursor-pointer text-right font-bold tracking-tight whitespace-nowrap transition-colors duration-200 sm:text-xl {withAccount
				? 'text-muted-foreground'
				: 'text-foreground'}"
		>
			{m.landing_without_account()}
		</button>
		<button
			type="button"
			role="switch"
			aria-checked={withAccount}
			aria-label={m.landing_with_account()}
			onclick={() => (withAccount = !withAccount)}
			class="access-switch focus-visible:outline-2 focus-visible:outline-offset-3 focus-visible:outline-foreground"
			class:is-full={withAccount}
		>
			<span class="access-switch-knob"><Gamepad2 class="h-6 w-6" /></span>
		</button>
		<button
			type="button"
			tabindex="-1"
			aria-hidden="true"
			onclick={() => (withAccount = true)}
			class="cursor-pointer text-left font-bold tracking-tight whitespace-nowrap transition-colors duration-200 sm:text-xl {withAccount
				? 'text-foreground'
				: 'text-muted-foreground'}"
		>
			{m.landing_with_account()}
		</button>
	</div>

	<ul class="grid w-full grid-cols-3 gap-x-2 gap-y-6 sm:grid-cols-6">
		{#each FEATURES as feature, index (feature.icon)}
			{@const lit = withAccount || feature.guest}
			<li class="flex flex-col items-center gap-2.5 text-center" style:--delay="{index * 60}ms">
				<span class="access-emblem" class:is-lit={lit}>
					<feature.icon class="h-6 w-6" aria-hidden="true" />
				</span>
				<span
					class="max-w-28 text-[13px] leading-snug text-balance transition-colors duration-300 {lit
						? 'text-foreground'
						: 'text-muted-foreground'}"
				>
					{feature.label()}
					{#if !lit}<span class="sr-only">: {m.landing_needs_account()}</span>{/if}
				</span>
			</li>
		{/each}
	</ul>

	<button type="button" onclick={() => sessionStore.openAuth('signup')} class="power-btn" class:is-charged={withAccount}>
		<span class="power-btn-mark"><Gamepad2 class="h-6 w-6" aria-hidden="true" /></span>
		<span class="power-btn-label">{m.auth_submit_create()}</span>
	</button>
</section>
