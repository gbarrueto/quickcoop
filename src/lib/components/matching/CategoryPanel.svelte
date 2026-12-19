<script lang="ts">
	import { RotateCcw } from '@lucide/svelte';
	import * as m from '$lib/paraglide/messages.js';
	import { matchingStore } from '$lib/stores/matching.svelte';

	let selectedSet = $derived(
		new Set(matchingStore.selectedCategories.map((c) => c.trim().toLowerCase()))
	);
	let hasAnyFilter = $derived(
		matchingStore.selectedCategories.length > 0 || matchingStore.coopOnly
	);
</script>

<div class="border-b border-border/50 px-4 py-3">
	<div class="flex items-center justify-between gap-2">
		<div
			class="inline-flex rounded-lg border border-border/70 bg-background/50 p-0.5"
			role="group"
			aria-label={m.categories_match_mode_aria()}
		>
			{#each ['or', 'and'] as const as mode (mode)}
				<button
					type="button"
					onclick={() => (matchingStore.categoryFilterMode = mode)}
					class="rounded-md px-2.5 py-1 text-xs font-semibold transition-colors {matchingStore.categoryFilterMode ===
					mode
						? 'bg-primary text-foreground'
						: 'text-muted-foreground hover:text-foreground'}"
				>
					{mode === 'or' ? m.categories_mode_any() : m.categories_mode_all()}
				</button>
			{/each}
		</div>

		<button
			type="button"
			disabled={!hasAnyFilter}
			onclick={() => matchingStore.clearCategoryFilters()}
			class="inline-flex items-center gap-1 rounded-lg border border-border/70 px-2.5 py-1 text-xs font-medium text-muted-foreground transition-colors hover:border-primary/50 hover:text-foreground disabled:cursor-not-allowed disabled:opacity-45"
		>
			<RotateCcw class="h-3 w-3" />
			{m.categories_clear_filters()}
		</button>
	</div>
</div>

<div class="min-h-0 flex-1 overflow-y-auto p-4">
	{#if matchingStore.availableCategories.length === 0}
		<p class="py-8 text-center text-xs text-muted-foreground">
			{m.categories_none_available()}
		</p>
	{:else}
		<div class="flex flex-wrap gap-2">
			{#each matchingStore.availableCategories as category (category)}
				{@const active = selectedSet.has(category.trim().toLowerCase())}
				<button
					type="button"
					onclick={() => matchingStore.toggleCategory(category)}
					aria-pressed={active}
					class="rounded-full border px-2.5 py-1 text-xs font-medium transition-colors {active
						? 'border-primary bg-primary text-foreground shadow-xs'
						: 'border-border/70 bg-background/50 text-foreground/85 hover:border-primary/60 hover:bg-primary/15'}"
				>
					{category}
				</button>
			{/each}
		</div>
	{/if}
</div>
