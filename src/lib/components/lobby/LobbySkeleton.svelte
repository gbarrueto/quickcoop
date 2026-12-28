<script lang="ts">
	import LoadingRegion from '$lib/components/LoadingRegion.svelte';
	import FriendRowsSkeleton from '$lib/components/friends/FriendRowsSkeleton.svelte';
	import * as m from '$lib/paraglide/messages.js';
</script>

<!-- Same areas as the lobby, on a phone and on a wide screen. -->
<LoadingRegion
	label={m.common_loading()}
	class="flex min-h-0 flex-1 flex-col gap-3 xl:flex-row xl:items-stretch xl:gap-12"
>
	<span class="skeleton h-10 w-24 shrink-0 rounded-full xl:hidden"></span>

	<div class="hidden flex-[999_1_640px] flex-col items-center justify-between pt-2 xl:flex">
		<span class="skeleton h-14 w-96 rounded-2xl"></span>
		<div class="flex flex-col items-center gap-4" style:--i="1">
			<span class="skeleton h-30 w-30 rounded-full ring-2 ring-foreground/10 ring-offset-4 ring-offset-background"></span>
			<span class="skeleton mt-1.5 h-6 w-28"></span>
			<span class="skeleton h-4 w-12"></span>
			<span class="skeleton h-2 w-37.5 rounded"></span>
		</div>
		<div class="flex items-center gap-12" style:--i="2">
			<span class="skeleton h-6 w-72"></span>
			<span class="skeleton h-16 w-70 rounded-full"></span>
		</div>
	</div>

	<div
		class="flex min-h-0 flex-1 flex-col gap-4 overflow-hidden rounded-3xl bg-surface-raised p-4 shadow-panel xl:max-w-100 xl:flex-[1_1_340px] xl:gap-8 xl:p-6"
	>
		<div class="flex flex-col gap-2 px-1">
			<span class="skeleton mb-1 h-5 w-28"></span>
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
			<span class="skeleton ml-1 h-5 w-20"></span>
			<span class="skeleton h-11 w-full rounded-full"></span>
			<FriendRowsSkeleton />
		</div>
	</div>

	<div class="flex shrink-0 items-center justify-between gap-3 xl:hidden">
		<span class="skeleton h-9 w-36"></span>
		<span class="skeleton h-12 w-44 rounded-full"></span>
	</div>
</LoadingRegion>
