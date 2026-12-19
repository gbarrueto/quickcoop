<script lang="ts">
	import * as m from '$lib/paraglide/messages.js';

	let {
		waiting = false,
		onclick
	}: {
		waiting?: boolean;
		onclick: () => void;
	} = $props();
</script>

<div class="flex flex-col items-center gap-3">
	<button
		type="button"
		{onclick}
		disabled={waiting}
		class="inline-flex cursor-pointer items-center justify-center overflow-hidden rounded-md border border-border bg-[#171a21] transition-opacity hover:opacity-90 disabled:opacity-60"
	>
		<img
			src="/sits_01.png"
			alt={m.steam_sign_in_heading()}
			width="180"
			height="42"
			class="block h-auto w-auto"
		/>
	</button>
	{#if waiting}
		<p class="text-sm text-primary">{m.steam_waiting()}</p>
	{/if}
</div>
