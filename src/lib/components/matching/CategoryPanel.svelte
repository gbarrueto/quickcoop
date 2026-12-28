<script lang="ts">
	import House from '~icons/ph/house-fill';
	import List from '~icons/ph/list-bullets-bold';
	import RotateCcw from '~icons/ph/arrow-counter-clockwise-bold';
	import IconButton from '$lib/components/IconButton.svelte';
	import type { LibrarySource } from '$lib/domain/matching';
	import { sourceLabel } from '$lib/format';
	import * as m from '$lib/paraglide/messages.js';
	import { SOURCE_META, STORES } from '$lib/platforms';
	import { matchingStore } from '$lib/stores/matching.svelte';

	const storesHeadingId = $props.id();

	let selectedSet = $derived(
		new Set(matchingStore.selectedCategories.map((c) => c.trim().toLowerCase()))
	);

	const SOURCE_ICON: Record<LibrarySource, typeof House | string> = {
		steam: STORES.steam.icon,
		family: House,
		epic: STORES.epic.icon,
		gamepass: STORES.xbox.icon,
		import: List
	};
</script>

{#if matchingStore.availableSources.length > 0}
	<div
		role="group"
		aria-labelledby={storesHeadingId}
		class="border-b border-border/50 px-4 py-3"
	>
		<h3 id={storesHeadingId} class="mb-1.5 text-xs font-semibold text-muted-foreground">
			{m.matching_stores_heading()}
		</h3>
		<div class="-mx-1 flex flex-wrap gap-1">
			{#each matchingStore.availableSources as source (source)}
				{@const active = matchingStore.activeSources.includes(source)}
				<IconButton
					label={sourceLabel(source)}
					icon={SOURCE_ICON[source]}
					selected={active}
					selectedColor={SOURCE_META[source].color}
					aria-pressed={active}
					onclick={() => matchingStore.toggleSource(source)}
				/>
			{/each}
		</div>
	</div>
{/if}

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
			disabled={!matchingStore.hasActiveFilters}
			onclick={() => matchingStore.clearFilters()}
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
