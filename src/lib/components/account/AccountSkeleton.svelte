<script lang="ts">
	import LoadingRegion from '$lib/components/LoadingRegion.svelte';
	import * as m from '$lib/paraglide/messages.js';
</script>

{#snippet section(rows: number, order: number)}
	<div class="flex flex-wrap gap-x-12 gap-y-5 py-10 sm:py-12" style:--i={order}>
		<div class="flex flex-[1_1_220px] flex-col gap-2.5">
			<span class="skeleton h-5 w-24"></span>
			<span class="skeleton h-3.5 w-44"></span>
		</div>
		<div class="flex flex-[999_1_420px] flex-col gap-6">
			{#each Array.from({ length: rows }) as _, index (index)}
				<div class="flex items-center gap-3.5" style:--i={order + index}>
					<span class="skeleton h-7 w-7 rounded-full"></span>
					<span class="flex flex-1 flex-col gap-2">
						<span class="skeleton h-4 w-28"></span>
						<span class="skeleton h-3.5 w-52 max-w-full"></span>
					</span>
					<span class="skeleton h-7 w-7 rounded-full"></span>
				</div>
			{/each}
		</div>
	</div>
{/snippet}

<LoadingRegion label={m.account_loading_aria()} class="account-sections">
	{@render section(1, 0)}
	{@render section(4, 1)}
	{@render section(2, 4)}
</LoadingRegion>
