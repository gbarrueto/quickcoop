<script lang="ts">
	import { Gamepad2, Globe, House, LibraryBig, Users } from '@lucide/svelte';
	import { runAuthPopup, type RunningAuthPopup } from '$lib/auth-popup';
	import * as m from '$lib/paraglide/messages.js';
	import { STORES } from '$lib/platforms';
	import { sessionStore } from '$lib/stores/session.svelte';

	let {
		choice = $bindable(),
		onfull
	}: {
		/** The access level the player is looking at. */
		choice: 'public' | 'session';
		/** The player goes on with full access. */
		onfull: () => void;
	} = $props();

	const LEVELS = [
		{ id: 'public', label: m.access_track_public, needs: m.access_fact_public_signin },
		{ id: 'session', label: m.access_track_full, needs: m.access_fact_full_needs }
	] as const;

	let full = $derived(choice === 'session');
	/** What QuickCoop can read, each with the lowest level that includes it. */
	let reads = $derived([
		{ level: 'public', icon: Globe, label: m.access_emblem_public() },
		{ level: 'session', icon: LibraryBig, label: m.access_feature_library() },
		{ level: 'session', icon: Users, label: m.access_feature_friends_only() },
		// QuickCoop keeps a Steam family only with an account.
		...(sessionStore.user
			? [{ level: 'session', icon: House, label: m.access_feature_family() }]
			: [])
	]);

	/** The ids of the emblems a level includes, for its radio's description. */
	function readIds(level: 'public' | 'session'): string {
		return reads
			.map((read, index) =>
				level === 'session' || read.level === 'public' ? `steam-access-read-${index}` : ''
			)
			.join(' ');
	}

	let waiting = $state(false);
	let error = $state<string | null>(null);
	let activePopup: RunningAuthPopup<string> | null = null;
	$effect(() => () => activePopup?.cancel());

	async function signInWithSteam() {
		error = null;
		activePopup?.cancel();
		const running = runAuthPopup<string>('/api/steam/login', 'steam-openid-popup', (msg) => {
			if (msg.type === 'steam-auth-success' && typeof msg.steamId === 'string' && msg.steamId) {
				return { ok: true, value: msg.steamId };
			}
			if (msg.type === 'steam-auth-error') {
				return { ok: false, fallback: m.steam_auth_error() };
			}
			return null;
		});
		activePopup = running;
		waiting = true;
		const res = await running.done;
		if (activePopup !== running) return;
		activePopup = null;
		waiting = false;
		if (res.ok) sessionStore.setSteamId(res.value);
		else if (res.error) error = res.error;
	}
</script>

{#snippet levelOption(level: (typeof LEVELS)[number])}
	{@const chosen = choice === level.id}
	<label
		class="group flex min-h-13 flex-col gap-0.5 {level.id === 'public'
			? 'text-right'
			: 'text-left'} {waiting ? 'opacity-60' : 'cursor-pointer'}"
	>
		<input
			id="steam-access-{level.id}"
			type="radio"
			name="steam-access-level"
			value={level.id}
			bind:group={choice}
			disabled={waiting}
			aria-labelledby="steam-access-{level.id}-name"
			aria-describedby="steam-access-{level.id}-needs {readIds(level.id)}"
			class="sr-only"
		/>
		<span
			id="steam-access-{level.id}-name"
			class="text-lg leading-tight font-bold tracking-tight transition-colors duration-200 group-hover:text-foreground {chosen
				? 'text-foreground'
				: 'text-muted-foreground'}">{level.label()}</span
		>
		<span
			id="steam-access-{level.id}-needs"
			class="text-[13px] leading-snug transition-colors duration-200 group-hover:text-foreground {chosen
				? 'text-foreground/90'
				: 'text-muted-foreground'}"
		>
			{level.needs()}
		</span>
	</label>
{/snippet}

<div class="brand-band flex flex-col items-center gap-3 px-6 pt-7 pb-5 text-center">
	<div class="flex items-center" aria-hidden="true">
		<img src={STORES.steam.icon} alt="" class="h-14 w-14 rounded-full bg-foreground shadow-lg shadow-background/40" />
		<span class="grid w-14 items-center"><span class="access-cable" class:is-full={full}></span></span>
		<span class="grid h-14 w-14 place-items-center rounded-2xl bg-background shadow-lg shadow-background/40">
			<Gamepad2 class="h-8 w-8 text-secondary" />
		</span>
	</div>
	<h2 id="steam-connect-title" class="text-2xl font-bold tracking-tight">{m.steam_connect_title()}</h2>
</div>

<div class="honeycomb flex flex-col gap-6 px-5 pt-5 pb-6 sm:px-6">
	<p class="text-center text-sm text-balance text-muted-foreground">{m.access_intro()}</p>

	<div
		role="radiogroup"
		aria-label={m.access_track_heading()}
		class="group/levels grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-start gap-3 sm:gap-4"
	>
		{@render levelOption(LEVELS[0])}
		<!-- A pointer shortcut to the other level; the radios carry the choice for everyone else. -->
		<label
			for="steam-access-{full ? 'public' : 'session'}"
			class="access-switch"
			class:is-full={full}
			class:is-disabled={waiting}
			aria-hidden="true"
		>
			<span class="access-switch-knob"><Gamepad2 class="h-6 w-6" /></span>
		</label>
		{@render levelOption(LEVELS[1])}
	</div>

	<div class="grid auto-cols-fr grid-flow-col gap-1.5">
		{#each reads as read, index (read.label)}
			{@const lit = full || read.level === 'public'}
			<label
				for={lit ? undefined : 'steam-access-session'}
				class="flex flex-col items-center gap-2 text-center {lit ? '' : 'cursor-pointer'}"
				style:--delay="{index * 80}ms"
			>
				<span class="access-emblem" class:is-lit={lit}>
					<read.icon class="h-6 w-6" aria-hidden="true" />
				</span>
				<span
					id="steam-access-read-{index}"
					class="text-xs leading-snug text-balance transition-colors duration-300 {lit
						? 'text-foreground'
						: 'text-muted-foreground'}"
				>
					{read.label}
				</span>
			</label>
		{/each}
	</div>

	<div class="flex flex-col items-center gap-3">
		<p class="text-center text-sm text-muted-foreground empty:hidden" aria-live="polite">{waiting
				? m.steam_waiting()
				: ''}</p>
		<div class="flex h-11 items-center">
			{#if full}
				<button type="button" onclick={onfull} class="pill-btn is-accent">
					{m.access_choose_full()}
				</button>
			{:else}
				<button
					type="button"
					onclick={() => void signInWithSteam()}
					disabled={waiting}
					class="cursor-pointer overflow-hidden rounded-md transition-[filter] hover:brightness-125 disabled:cursor-default disabled:opacity-60"
				>
					<img src="/sits_01.png" alt={m.steam_sign_in_heading()} class="block" />
				</button>
			{/if}
		</div>
		{#if error}
			<p role="alert" class="text-center text-[13px] text-red-300">{error}</p>
		{/if}
		<a href="/privacy" class="text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline">
			{m.footer_privacy()}
		</a>
	</div>
</div>
