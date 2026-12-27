<script lang="ts">
	import * as m from '$lib/paraglide/messages.js';
	import GameGridSkeleton from './GameGridSkeleton.svelte';
</script>

<div
	class="flex h-full min-h-0 flex-col overflow-hidden rounded-2xl border border-border/70 bg-card/85 shadow-xl"
>
	<div
		class="skeleton-region flex items-center justify-between gap-3 border-b border-border/60 px-4 py-3 sm:px-5"
		aria-hidden="true"
	>
		<span class="flex flex-col gap-2 pl-11">
			<span class="skeleton h-5 w-32"></span>
			<span class="skeleton h-3.5 w-52"></span>
		</span>
		<span class="skeleton h-9 w-44 max-sm:hidden"></span>
	</div>
	<div class="min-h-0 flex-1 overflow-hidden p-4 sm:p-5">
		<GameGridSkeleton label={m.matching_restoring_libraries()} />
	</div>
</div>
