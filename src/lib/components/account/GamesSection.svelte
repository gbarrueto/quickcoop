<script lang="ts">
	import Switch from '$lib/components/Switch.svelte';
	import AccountSection from '$lib/components/account/AccountSection.svelte';
	import { ChevronDown } from '@lucide/svelte';
	import * as m from '$lib/paraglide/messages.js';
	import { gameVisibilityStore } from '$lib/stores/game-visibility.svelte';

	let listOpen = $state(false);
	let hiddenCount = $derived(gameVisibilityStore.hiddenGames.length);
</script>

<AccountSection
	title={m.account_games_title()}
	description={m.account_games_desc()}
	bodyClass="flex flex-col gap-5"
>
	<div class="flex items-center gap-3.5">
		<span class="flex flex-1 flex-col gap-0.5">
			<span class="text-[15px] font-semibold">{m.account_adult_title()}</span>
			<span class="text-[13px] text-muted-foreground">
				{m.account_adult_desc()}
			</span>
		</span>
		<Switch
			checked={gameVisibilityStore.showAdultGames}
			disabled={gameVisibilityStore.loading}
			label={m.account_adult_title()}
			onchange={() => gameVisibilityStore.setShowAdultGames(!gameVisibilityStore.showAdultGames)}
		/>
	</div>

	<div class="flex flex-col gap-2 border-t border-border/60 pt-5">
		<div class="flex items-center gap-3.5">
			<span class="flex flex-1 flex-col gap-0.5">
				<span class="text-[15px] font-semibold">{m.account_hidden_title()}</span>
				<span class="text-[13px] text-muted-foreground">
					{#if hiddenCount === 0}
						{m.account_hidden_none()}
					{:else if hiddenCount === 1}
						{m.account_hidden_one()}
					{:else}
						{m.account_hidden_many({ count: hiddenCount })}
					{/if}
				</span>
			</span>
			{#if hiddenCount > 0}
				<button
					type="button"
					onclick={() => (listOpen = !listOpen)}
					aria-expanded={listOpen}
					aria-controls="hidden-games-list"
					class="pill-btn is-sm is-ghost gap-1.5"
				>
					{listOpen ? m.account_close_list() : m.account_view_list()}
					<ChevronDown class="h-3.5 w-3.5 {listOpen ? 'rotate-180' : ''}" />
				</button>
			{/if}
		</div>
		{#if listOpen && hiddenCount > 0}
			<ul id="hidden-games-list" class="flex flex-col">
				{#each gameVisibilityStore.hiddenGames as game (game.matchKey)}
					<li class="flex items-center justify-between gap-3 py-1.5">
						<span class="min-w-0 truncate text-sm">{game.name}</span>
						<button
							type="button"
							onclick={() => gameVisibilityStore.show(game.matchKey)}
							class="pill-btn is-sm"
						>
							{m.account_show_game()}
						</button>
					</li>
				{/each}
			</ul>
		{/if}
	</div>

	{#if gameVisibilityStore.error}
		<p role="alert" class="text-[13px] text-red-300">{gameVisibilityStore.error}</p>
	{/if}
</AccountSection>
