<script lang="ts">
	import RefreshCw from '@lucide/svelte/icons/refresh-cw';
	import HelpLink from '$lib/components/help/HelpLink.svelte';
	import { formatGameCount } from '$lib/format';
	import * as m from '$lib/paraglide/messages.js';
	import AccessFacts, { type Fact } from './AccessFacts.svelte';

	let {
		showSteps,
		facts = [],
		privacyStep,
		read,
		oncheck
	}: {
		showSteps: boolean;
		facts?: Fact[];
		/** What to set to public on Steam. */
		privacyStep: string;
		/** What the last load of the library saw, if it finished. */
		read: { hidden: boolean; gameCount: number } | null;
		/** Loads the library again. */
		oncheck: () => Promise<void>;
	} = $props();

	const STEAM_PRIVACY_URL = 'https://steamcommunity.com/my/edit/settings';

	let checking = $state(false);
	let checked = $state(false);

	async function check() {
		checking = true;
		await oncheck();
		checking = false;
		checked = true;
	}
</script>

<section class="flex flex-col gap-4" aria-labelledby="steam-access-public-library">
	<h3 id="steam-access-public-library" class="text-[15px] font-semibold">
		{m.access_public_library_heading()}
	</h3>
	{#if showSteps}
		{#if facts.length > 0}
			<AccessFacts {facts} />
		{/if}
		<ol class="flex list-decimal flex-col gap-2 pl-5 text-sm text-muted-foreground">
			<li>
				{m.access_session_step1_prefix()}
				<a href={STEAM_PRIVACY_URL} target="_blank" rel="noopener noreferrer" class="text-link"
					>{m.access_public_library_step1_link()}</a
				>{m.access_public_library_step1_suffix()}
				<HelpLink topic="privacy" />
			</li>
			<li>{privacyStep}</li>
			<li>{m.access_public_library_step3()}</li>
		</ol>
	{/if}
	<div class="flex flex-col items-center gap-3">
		<button
			type="button"
			onclick={() => void check()}
			disabled={checking}
			class="pill-btn is-accent gap-2"
		>
			<RefreshCw class="h-4 w-4 {checking ? 'animate-spin' : ''}" aria-hidden="true" />
			{m.access_check_again()}
		</button>
		{#if read && !checking && checked}
			<p role="status" class="text-sm text-muted-foreground">
				{read.hidden
					? m.access_public_library_hidden()
					: m.access_public_library_shown({ games: formatGameCount(read.gameCount) })}
			</p>
		{/if}
	</div>
</section>
