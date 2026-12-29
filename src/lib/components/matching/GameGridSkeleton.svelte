<script lang="ts">
	import LoadingRegion from '$lib/components/LoadingRegion.svelte';

	let { label, count = 15 }: { label: string; count?: number } = $props();
</script>

<!-- Same columns and card layout as the grid it stands for. -->
<LoadingRegion
	{label}
	class="grid grid-cols-2 gap-3 sm:gap-4 sm:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5"
>
	{#each Array.from({ length: count }) as _, index (index)}
		<div
			class="tile-shape overflow-hidden bg-surface-raised"
			style:--i={(index % 5) + Math.floor(index / 5)}
		>
			<span class="skeleton aspect-[460/215] w-full rounded-none"></span>
			<div class="flex h-18.5 items-center justify-between gap-3 px-3.5">
				<div class="flex flex-1 flex-col gap-2">
					<span class="skeleton h-4" style:width="{85 - ((index * 17) % 40)}%"></span>
					<span class="skeleton h-3 w-20"></span>
				</div>
				<div class="flex flex-col items-end gap-2">
					<span class="skeleton h-6 w-9"></span>
					<span class="skeleton h-3 w-12"></span>
				</div>
			</div>
		</div>
	{/each}
</LoadingRegion>
