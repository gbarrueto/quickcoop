<script lang="ts">
	import LoadingRegion from '$lib/components/LoadingRegion.svelte';
	import FriendRowsSkeleton from '$lib/components/friends/FriendRowsSkeleton.svelte';
	import * as m from '$lib/paraglide/messages.js';
</script>

<!-- Same areas as the lobby, on a phone and on a wide screen. -->
<LoadingRegion
	label={m.common_loading()}
	class="flex flex-col xl:grid xl:grid-cols-[minmax(0,1fr)_25rem] xl:gap-16"
>
	<div class="py-2.5 xl:hidden"><span class="skeleton h-10 w-24 rounded-full"></span></div>

	<div
		class="hidden h-[calc(100dvh-var(--app-header-h))] min-h-150 flex-col items-center justify-between py-10 pr-16 xl:flex"
	>
		<span class="skeleton h-14 w-96 rounded-2xl"></span>
		<div class="flex flex-col items-center gap-4" style:--i="1">
			<span class="skeleton h-30 w-30 rounded-full"></span>
			<span class="skeleton mt-1.5 h-6 w-28"></span>
			<span class="skeleton h-4 w-12"></span>
			<span class="skeleton h-2 w-37.5 rounded"></span>
		</div>
		<div class="flex items-center gap-12" style:--i="2">
			<span class="skeleton h-6 w-72"></span>
			<span class="skeleton h-16 w-70 rounded-full"></span>
		</div>
	</div>

	<div class="flex flex-col gap-6 py-6 xl:gap-10 xl:py-10">
		<div class="flex flex-col gap-2 px-1">
			<span class="skeleton mb-1 h-6 w-32"></span>
			{#each ['w-24', 'w-28', 'w-20'] as width, index (width)}
				<div class="hidden min-h-11 items-center gap-3 xl:flex" style:--i={index + 1}>
					<span class="skeleton h-6 w-6 rounded-full"></span>
					<span class="flex flex-col gap-1.5">
						<span class="skeleton h-3.5 w-14"></span>
						<span class="skeleton h-3 {width}"></span>
					</span>
					<span class="skeleton mr-2 ml-auto h-6 w-6 rounded-full"></span>
				</div>
			{/each}
		</div>
		<div class="flex flex-col gap-3">
			<span class="skeleton ml-1 h-6 w-20"></span>
			<span class="skeleton h-11 w-full rounded-full"></span>
			<FriendRowsSkeleton />
		</div>
	</div>
</LoadingRegion>
