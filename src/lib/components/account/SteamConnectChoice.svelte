<script lang="ts">
	import { Gamepad2, Globe, House, LibraryBig, Users } from '@lucide/svelte';
	import { runAuthPopup, type RunningAuthPopup } from '$lib/auth-popup';
	import AccessTrack, { node } from '$lib/components/account/AccessTrack.svelte';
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
		{ id: 'public', label: m.access_track_public },
		{ id: 'session', label: m.access_track_full }
	] as const;

	let full = $derived(choice === 'session');
	let emblems = $derived([
		{ icon: Globe, label: m.access_emblem_public(), lit: true },
		{ icon: LibraryBig, label: m.access_feature_library(), lit: full },
		{ icon: Users, label: m.access_feature_friends_only(), lit: full },
		// QuickCoop keeps a Steam family only with an account.
		...(sessionStore.user ? [{ icon: House, label: m.access_feature_family(), lit: full }] : [])
	]);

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

<div class="brand-band flex flex-col items-center gap-3 px-6 pt-7 pb-5 text-center">
	<div class="flex items-center" aria-hidden="true">
		<img src={STORES.steam.icon} alt="" class="h-14 w-14 rounded-full bg-foreground shadow-lg shadow-background/40" />
		<span class="h-1.5 w-10 bg-secondary"></span>
		<span class="grid h-14 w-14 place-items-center rounded-2xl bg-background shadow-lg shadow-background/40">
			<Gamepad2 class="h-8 w-8 text-secondary" />
		</span>
	</div>
	<h2 id="steam-connect-title" class="text-2xl font-bold tracking-tight">{m.steam_connect_title()}</h2>
</div>

<div class="flex flex-col gap-6 px-5 pt-5 pb-6 sm:px-6">
	<p class="text-center text-sm text-balance text-muted-foreground">{m.access_intro()}</p>

	<AccessTrack steps={LEVELS.length} current={full ? 1 : 0}>
		<div role="radiogroup" aria-label={m.access_track_heading()} class="relative grid grid-cols-2">
			{#each LEVELS as level, index (level.id)}
				<label
					class="group flex cursor-pointer flex-col items-center gap-2 rounded-xl pb-1 has-focus-visible:outline-2 has-focus-visible:outline-offset-4"
				>
					<input
						type="radio"
						name="steam-access-level"
						value={level.id}
						bind:group={choice}
						disabled={waiting}
						aria-describedby={choice === level.id ? 'steam-access-emblems' : undefined}
						class="sr-only"
					/>
					{@render node(index === 0 || full, choice === level.id)}
					<span
						class="text-[15px] font-semibold transition-colors group-hover:text-foreground {choice ===
						level.id
							? 'text-foreground'
							: 'text-muted-foreground'}"
					>
						{level.label()}
					</span>
				</label>
			{/each}
		</div>
	</AccessTrack>

	<ul id="steam-access-emblems" class="grid auto-cols-fr grid-flow-col gap-2">
		{#each emblems as emblem, index (emblem.label)}
			<li class="flex flex-col items-center gap-2 text-center">
				<span
					class="access-emblem"
					class:is-lit={emblem.lit}
					style:--delay="{full ? index * 90 : 0}ms"
				>
					<emblem.icon class="h-6 w-6" aria-hidden="true" />
				</span>
				<span
					class="text-xs leading-snug text-balance transition-colors duration-300 {emblem.lit
						? 'text-foreground'
						: 'text-muted-foreground'}"
				>
					{emblem.label}
					{#if !emblem.lit}<span class="sr-only">({m.access_not_included()})</span>{/if}
				</span>
			</li>
		{/each}
	</ul>

	<div class="flex flex-col items-center gap-3 border-t border-border/60 pt-5">
		<p class="text-center text-sm text-muted-foreground" aria-live="polite">
			{waiting
				? m.steam_waiting()
				: full
					? m.access_fact_full_needs()
					: m.access_fact_public_signin()}
		</p>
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
