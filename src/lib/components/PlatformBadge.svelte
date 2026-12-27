<script lang="ts">
	import * as m from '$lib/paraglide/messages.js';
	import { SOURCE_META, STORES, type StoreId } from '$lib/platforms';
	import type { Platform } from '$lib/types';

	let {
		platform,
		family = false,
		account = null,
		alsoOn = []
	}: {
		platform: Platform;
		/** A Steam game borrowed from the player's Steam family rather than owned. */
		family?: boolean;
		/** The player's second account the game comes from, when their main account lacks it. */
		account?: string | null;
		/** Other stores where the player has the game too. */
		alsoOn?: StoreId[];
	} = $props();

	const CLASSES: Record<Platform, string> = {
		steam: 'border-sky-300/40 text-sky-200',
		epic: 'border-zinc-300/40 text-zinc-100',
		xbox: 'border-emerald-300/40 text-emerald-200',
		import: 'border-amber-300/40 text-amber-200'
	};

	let info = $derived(
		platform === 'import'
			? { label: m.badge_import(), icon: undefined, classes: CLASSES.import }
			: { label: STORES[platform].shortName, icon: STORES[platform].icon, classes: CLASSES[platform] }
	);
</script>

<!-- A mask paints the black logo files in the badge's text color. -->
{#snippet logo(src: string, label?: string)}
	<span
		role={label ? 'img' : undefined}
		aria-label={label}
		aria-hidden={label ? undefined : 'true'}
		class="h-3.5 w-3.5 shrink-0 bg-current"
		style="mask: url({src}) center / contain no-repeat"
	></span>
{/snippet}

{#snippet otherStores()}
	{#each alsoOn as store (store)}
		<span class="flex {CLASSES[store]}" title={STORES[store].shortName}>
			{@render logo(STORES[store].icon, STORES[store].shortName)}
		</span>
	{/each}
{/snippet}

{#if family}
	<span
		class="inline-flex items-center gap-1 rounded-full border border-sky-300/40 bg-black/75 py-0.5 pr-2 pl-1.5 text-[10px] font-semibold"
		style="color: {SOURCE_META.family.color}"
		title={m.badge_family_title()}
	>
		{@render logo(STORES.steam.icon)}
		{m.badge_family()}
		{@render otherStores()}
	</span>
{:else}
	<span
		class="inline-flex max-w-36 items-center gap-1 rounded-full border bg-black/75 px-1.5 py-0.5 text-[10px] font-medium {info.classes}"
		title={account ? `${info.label}: ${account}` : info.label}
	>
		{#if info.icon}
			{@render logo(info.icon, info.label)}
		{:else}
			<span>{info.label}</span>
		{/if}
		{#if account}
			<span class="truncate pr-0.5">{account}</span>
		{/if}
		{@render otherStores()}
	</span>
{/if}
