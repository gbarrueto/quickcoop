<script lang="ts">
	import Switch from '$lib/components/Switch.svelte';
	import AccountSection from '$lib/components/account/AccountSection.svelte';
	import { gameVisibilityStore } from '$lib/stores/game-visibility.svelte';
</script>

<AccountSection
	title="Games"
	description="Choose which of your games count, for you and for your friends."
	bodyClass="flex flex-col gap-5"
>
	<div class="flex items-center gap-3.5">
		<span class="flex flex-1 flex-col gap-0.5">
			<span class="text-[15px] font-semibold">Show adult games</span>
			<span class="text-[13px] text-muted-foreground">
				Games Steam lists with sexual content. They are left out until you turn this on.
			</span>
		</span>
		<Switch
			checked={gameVisibilityStore.showAdultGames}
			disabled={gameVisibilityStore.saving || gameVisibilityStore.loading}
			label="Show adult games"
			onchange={() =>
				void gameVisibilityStore.setShowAdultGames(!gameVisibilityStore.showAdultGames)}
		/>
	</div>

	<div class="flex flex-col gap-2 border-t border-border/60 pt-5">
		<span class="text-[15px] font-semibold">Hidden games</span>
		{#if gameVisibilityStore.hiddenGames.length === 0}
			<p class="text-[13px] text-muted-foreground">
				No hidden games. Hide one from its details in Matching.
			</p>
		{:else}
			<ul class="flex flex-col">
				{#each gameVisibilityStore.hiddenGames as game (game.matchKey)}
					<li class="flex items-center justify-between gap-3 py-1.5">
						<span class="min-w-0 truncate text-sm">{game.name}</span>
						<button
							type="button"
							onclick={() => gameVisibilityStore.show(game.matchKey)}
							disabled={gameVisibilityStore.saving}
							class="pill-btn is-sm"
						>
							Show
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
