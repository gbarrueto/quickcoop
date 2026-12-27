<script lang="ts">
	import LoadingRegion from '$lib/components/LoadingRegion.svelte';

	let { label, count = 15 }: { label: string; count?: number } = $props();
</script>

<!-- Same columns and card layout as the grid it stands for. -->
<LoadingRegion
	{label}
	class="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5"
>
	{#each Array.from({ length: count }) as _, index (index)}
		<div
			class="overflow-hidden rounded-xl border border-border/50 bg-background/40"
			style:--i={(index % 5) + Math.floor(index / 5)}
		>
			<span class="skeleton aspect-[16/9] w-full rounded-none"></span>
			<div class="flex flex-col gap-2 p-2.5">
				<div class="flex min-h-[2lh] flex-col gap-1.5 text-xs leading-snug sm:text-sm">
					<span class="skeleton h-3.5" style:width="{85 - ((index * 17) % 40)}%"></span>
				</div>
				<div class="flex h-5 gap-1">
					<span class="skeleton h-5 w-14 rounded-md"></span>
					<span class="skeleton h-5 w-18 rounded-md"></span>
				</div>
			</div>
		</div>
	{/each}
</LoadingRegion>
