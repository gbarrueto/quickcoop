<script lang="ts">
	import { PLATFORM_ICONS } from '$lib/platforms';
	import type { Platform } from '$lib/types';

	let { platform }: { platform: Platform } = $props();

	const META: Record<Platform, { label: string; icon?: string; classes: string }> = {
		steam: {
			label: 'Steam',
			icon: PLATFORM_ICONS.steam.src,
			classes: 'border-sky-400/30 bg-sky-500/15 text-sky-200'
		},
		epic: {
			label: 'Epic',
			icon: PLATFORM_ICONS.epic.src,
			classes: 'border-zinc-400/30 bg-zinc-500/20 text-zinc-100'
		},
		xbox: {
			label: 'Game Pass',
			icon: PLATFORM_ICONS.xbox.src,
			classes: 'border-emerald-400/30 bg-emerald-500/15 text-emerald-200'
		},
		import: {
			label: 'Import',
			classes: 'border-amber-400/30 bg-amber-500/15 text-amber-200'
		}
	};

	let info = $derived(META[platform]);
</script>

<span
	class="inline-flex items-center gap-1 rounded-full border px-1.5 py-0.5 text-[10px] font-medium {info.classes}"
	title={info.label}
>
	{#if info.icon}
		<img src={info.icon} alt={info.label} class="h-3.5 w-3.5" />
	{:else}
		<span>{info.label}</span>
	{/if}
</span>
