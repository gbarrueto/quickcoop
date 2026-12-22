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

	let full = $derived(choice === 'session');
	let publicRead = { icon: Globe, label: m.access_emblem_public() };
	let levels = $derived([
		{
			id: 'public',
			label: m.access_track_public(),
			needs: m.access_fact_public_signin(),
			reads: [publicRead]
		},
		{
			id: 'session',
			label: m.access_track_full(),
			needs: m.access_fact_full_needs(),
			reads: [
				publicRead,
				{ icon: LibraryBig, label: m.access_feature_library() },
				{ icon: Users, label: m.access_feature_friends_only() },
				// QuickCoop keeps a Steam family only with an account.
				...(sessionStore.user ? [{ icon: House, label: m.access_feature_family() }] : [])
			]
		}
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
		<span class="grid w-14 items-center"><span class="access-cable" class:is-full={full}></span></span>
		<span class="grid h-14 w-14 place-items-center rounded-2xl bg-background shadow-lg shadow-background/40">
			<Gamepad2 class="h-8 w-8 text-secondary" />
		</span>
	</div>
	<h2 id="steam-connect-title" class="text-2xl font-bold tracking-tight">{m.steam_connect_title()}</h2>
</div>

<div class="flex flex-col gap-5 px-5 pt-5 pb-6 sm:px-6">
	<p class="text-center text-sm text-balance text-muted-foreground">{m.access_intro()}</p>

	<div role="radiogroup" aria-label={m.access_track_heading()} class="flex flex-col gap-3">
		{#each levels as level (level.id)}
			<label class="choice-card" class:is-disabled={waiting}>
				<input
					type="radio"
					name="steam-access-level"
					value={level.id}
					bind:group={choice}
					disabled={waiting}
					aria-labelledby="steam-access-{level.id}"
					aria-describedby="steam-access-{level.id}-needs steam-access-{level.id}-reads"
					class="sr-only"
				/>
				<span class="flex items-start justify-between gap-3">
					<span class="flex flex-col gap-0.5">
						<span id="steam-access-{level.id}" class="text-lg leading-tight font-bold tracking-tight">
							{level.label}
						</span>
						<span id="steam-access-{level.id}-needs" class="text-[13px] leading-snug text-foreground/80">
							{level.needs}
						</span>
					</span>
					<span class="choice-dot" aria-hidden="true"></span>
				</span>
				<span id="steam-access-{level.id}-reads" class="grid grid-cols-4 gap-1.5">
					{#each level.reads as read, index (read.label)}
						<span class="flex flex-col items-center gap-1.5 text-center" style:--delay="{index * 80}ms">
							<span class="access-emblem"><read.icon class="h-5.5 w-5.5" aria-hidden="true" /></span>
							<span class="text-xs leading-tight text-balance text-foreground/90">{read.label}</span>
						</span>
					{/each}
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
