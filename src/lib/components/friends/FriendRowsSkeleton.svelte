<script lang="ts">
	import LoadingRegion from '$lib/components/LoadingRegion.svelte';
	import * as m from '$lib/paraglide/messages.js';

	const NAME_WIDTHS = ['7.5rem', '5rem', '9rem', '6rem', '8rem'];
</script>

<LoadingRegion label={m.friends_loading()} class="flex flex-col gap-0.5">
	{#each NAME_WIDTHS as width, index (width)}
		<div class="flex items-center gap-3 py-2 pr-1 pl-2" style:--i={index}>
			<span class="skeleton h-9 w-9 shrink-0 rounded-full"></span>
			<span class="skeleton h-4" style:width={width}></span>
			<span class="skeleton mr-2 ml-auto h-6 w-6 rounded-full"></span>
		</div>
	{/each}
</LoadingRegion>
