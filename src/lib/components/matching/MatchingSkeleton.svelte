<script lang="ts">
	import * as m from '$lib/paraglide/messages.js';
	import GameGridSkeleton from './GameGridSkeleton.svelte';
</script>

<!-- Same bar and grid as the page it stands for. -->
<div class="matching-bar" aria-hidden="true">
	<div class="matching-bar-row skeleton-region">
		<span class="flex flex-col gap-2">
			<span class="skeleton h-6 w-40"></span>
			<span class="skeleton h-3.5 w-52"></span>
		</span>
		<span class="skeleton h-11 w-32 rounded-full"></span>
	</div>
</div>
<div class="px-4 pt-5 pb-10 sm:px-6 lg:px-[7%]">
	<GameGridSkeleton label={m.matching_restoring_libraries()} />
</div>
