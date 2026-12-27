<script lang="ts">
	import EyeOff from '@lucide/svelte/icons/eye-off';
	import Gamepad2 from '@lucide/svelte/icons/gamepad-2';
	import House from '@lucide/svelte/icons/house';
	import List from '@lucide/svelte/icons/list';
	import MonitorSmartphone from '@lucide/svelte/icons/monitor-smartphone';
	import UserPlus from '@lucide/svelte/icons/user-plus';
	import Users from '@lucide/svelte/icons/users';
	import * as m from '$lib/paraglide/messages.js';
	import { sessionStore } from '$lib/stores/session.svelte';

	/** What works without an account comes first. */
	const FEATURES = [
		{ icon: Users, label: m.landing_feature_compare, guest: true },
		{ icon: List, label: m.landing_feature_lists, guest: true },
		{ icon: MonitorSmartphone, label: m.landing_feature_devices, guest: false },
		{ icon: House, label: m.source_family, guest: false },
		{ icon: UserPlus, label: m.second_label, guest: false },
		{ icon: EyeOff, label: m.account_hidden_title, guest: false }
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
	aria-label={m.landing_account_aria()}
	class="mx-auto flex max-w-4xl flex-col items-center gap-10"
	{@attach switchOnInView}
>
	<div class="grid w-full max-w-md grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-4">
		<button
			type="button"
			tabindex="-1"
			aria-hidden="true"
			onclick={() => (withAccount = false)}
			class="cursor-pointer text-right text-lg font-bold tracking-tight transition-colors duration-200 sm:text-xl {withAccount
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
			class="cursor-pointer text-left text-lg font-bold tracking-tight transition-colors duration-200 sm:text-xl {withAccount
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

	<button type="button" onclick={() => sessionStore.openAuth('signup')} class="pill-btn is-accent">
		{m.auth_submit_create()}
	</button>
</section>
