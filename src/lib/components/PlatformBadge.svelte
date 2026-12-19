<script lang="ts">
	import * as m from '$lib/paraglide/messages.js';
	import { SOURCE_META, STORES } from '$lib/platforms';
	import type { Platform } from '$lib/types';

	let {
		platform,
		family = false,
		account = null
	}: {
		platform: Platform;
		/** A Steam game borrowed from the player's Steam family rather than owned. */
		family?: boolean;
		/** The player's second account the game comes from, when their main account lacks it. */
		account?: string | null;
	} = $props();

	const CLASSES: Record<Platform, string> = {
		steam: 'border-sky-400/30 bg-sky-500/15 text-sky-200',
		epic: 'border-zinc-400/30 bg-zinc-500/20 text-zinc-100',
		xbox: 'border-emerald-400/30 bg-emerald-500/15 text-emerald-200',
		import: 'border-amber-400/30 bg-amber-500/15 text-amber-200'
	};

	let info = $derived(
		platform === 'import'
			? { label: m.badge_import(), icon: undefined, classes: CLASSES.import }
			: { label: STORES[platform].shortName, icon: STORES[platform].icon, classes: CLASSES[platform] }
	);
</script>

{#if family}
	<span
		class="inline-flex items-center gap-1 rounded-full border border-sky-300/40 bg-black/70 py-0.5 pr-2 pl-1.5 text-[10px] font-semibold"
		style="color: {SOURCE_META.family.color}"
		title={m.badge_family_title()}
	>
		<img src={STORES.steam.icon} alt="" class="h-3.5 w-3.5 invert" />
		{m.badge_family()}
	</span>
{:else}
	<span
		class="inline-flex max-w-36 items-center gap-1 rounded-full border px-1.5 py-0.5 text-[10px] font-medium {info.classes}"
		title={account ? `${info.label}: ${account}` : info.label}
	>
		{#if info.icon}
			<img src={info.icon} alt={info.label} class="h-3.5 w-3.5 shrink-0" />
		{:else}
			<span>{info.label}</span>
		{/if}
		{#if account}
			<span class="truncate pr-0.5">{account}</span>
		{/if}
	</span>
{/if}
