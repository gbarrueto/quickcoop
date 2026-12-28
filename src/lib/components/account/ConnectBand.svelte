<script lang="ts">
	import Gamepad2 from '~icons/ph/game-controller-fill';
	import { STORES, type AccountStore } from '$lib/platforms';

	let { store, title, full }: { store: AccountStore; title: string; full: boolean } = $props();
</script>

<div class="brand-band flex flex-col items-center gap-3 px-6 pt-7 pb-5 text-center">
	<div class="flex items-center" aria-hidden="true">
		{#if store === 'steam'}
			<img
				src={STORES.steam.icon}
				alt=""
				class="h-14 w-14 rounded-full bg-foreground shadow-lg shadow-background/40"
			/>
		{:else}
			<span
				class="grid h-14 w-14 place-items-center rounded-2xl bg-foreground shadow-lg shadow-background/40"
			>
				<img src={STORES[store].icon} alt="" class="h-9 w-9" />
			</span>
		{/if}
		<!-- The thick cable stands for everything that can be read. -->
		<span class="grid w-14 items-center"><span class="access-cable" class:is-full={full}></span></span>
		<span class="grid h-14 w-14 place-items-center rounded-2xl bg-background shadow-lg shadow-background/40">
			<Gamepad2 class="h-8 w-8 text-secondary" />
		</span>
	</div>
	<h2 class="text-2xl font-bold tracking-tight">{title}</h2>
</div>
