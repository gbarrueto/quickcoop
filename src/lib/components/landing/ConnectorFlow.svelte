<script lang="ts">
	import Gamepad2 from '~icons/ph/game-controller-fill';
	import Puzzle from '~icons/ph/puzzle-piece-fill';

	let { stores }: { stores: ReadonlyArray<{ name: string; icon: string }> } = $props();

	const TILE = 48;
	const TILE_GAP = 16;
	const NODE = 68;
	const INBOUND = 68;
	const OUTBOUND = 48;
	/** How far the cables go under the tiles, so that no gap shows at their rounded corners. */
	const OVERLAP = 14;

	const nodeX = TILE + INBOUND;
	const appX = nodeX + NODE + OUTBOUND;
	const width = appX + NODE;

	let height = $derived(Math.max(NODE, stores.length * (TILE + TILE_GAP) - TILE_GAP));
	let middle = $derived(height / 2);
	let top = $derived((height - (stores.length * (TILE + TILE_GAP) - TILE_GAP)) / 2);

	function inbound(index: number) {
		const y = top + index * (TILE + TILE_GAP) + TILE / 2;
		const bend = TILE + INBOUND / 2;
		return `M${TILE - OVERLAP} ${y}H${TILE}C${bend} ${y} ${bend} ${middle} ${nodeX} ${middle}H${nodeX + OVERLAP}`;
	}
	let outbound = $derived(`M${nodeX + NODE - OVERLAP} ${middle}H${appX + OVERLAP}`);
</script>

{#snippet cable(d: string, kind: 'in' | 'out')}
	<path {d} class="cable" />
	<path {d} class="stripes" />
	<path {d} pathLength="100" class="packet is-{kind}" />
{/snippet}

<div class="relative shrink-0" style:width="{width}px" style:height="{height}px" aria-hidden="true">
	<svg {width} {height} class="absolute inset-0 overflow-visible" fill="none">
		{#each stores as store, index (store.name)}
			{@render cable(inbound(index), 'in')}
		{/each}
		{@render cable(outbound, 'out')}
	</svg>

	{#each stores as store, index (store.name)}
		<span
			class="absolute left-0 grid place-items-center rounded-2xl bg-foreground shadow-lg shadow-background/40"
			style:width="{TILE}px"
			style:height="{TILE}px"
			style:top="{top + index * (TILE + TILE_GAP)}px"
		>
			<img src={store.icon} alt="" class="h-7.5 w-7.5" />
		</span>
	{/each}
	<span
		class="connector absolute grid place-items-center rounded-2xl text-background"
		style:width="{NODE}px"
		style:height="{NODE}px"
		style:left="{nodeX}px"
		style:top="{middle - NODE / 2}px"
	>
		<Puzzle class="h-8.5 w-8.5" />
	</span>
	<span
		class="app absolute grid place-items-center rounded-2xl bg-background text-secondary"
		style:width="{NODE}px"
		style:height="{NODE}px"
		style:left="{appX}px"
		style:top="{middle - NODE / 2}px"
	>
		<Gamepad2 class="h-8.5 w-8.5" />
	</span>
</div>

<style>
	/* One beat: the data leaves the stores, lights the connector and reaches the app. */
	div {
		--beat: 3.8s;
	}
	.cable {
		stroke: var(--color-secondary);
		stroke-width: 12;
	}
	.stripes {
		stroke: oklch(0% 0 0 / 0.2);
		stroke-width: 12;
		stroke-dasharray: 5 11;
		animation: stripes 0.7s linear infinite;
	}
	.packet {
		stroke: oklch(97% 0.07 105);
		stroke-width: 12;
		stroke-dasharray: 26 200;
		stroke-dashoffset: 26;
		filter: drop-shadow(0 0 6px var(--color-secondary));
	}
	.packet.is-in {
		animation: packet-in var(--beat) linear infinite;
	}
	.packet.is-out {
		animation: packet-out var(--beat) linear infinite;
	}
	.connector {
		background: var(--color-secondary);
		box-shadow: 0 8px 20px oklch(10% 0.03 270 / 0.4);
		animation: connector-lit var(--beat) ease-out infinite;
	}
	.app {
		box-shadow: 0 8px 20px oklch(10% 0.03 270 / 0.4);
		animation: app-lit var(--beat) ease-out infinite;
	}

	@keyframes stripes {
		to {
			stroke-dashoffset: -16;
		}
	}
	@keyframes packet-in {
		0% {
			stroke-dashoffset: 26;
		}
		25%,
		100% {
			stroke-dashoffset: -101;
		}
	}
	@keyframes packet-out {
		0%,
		33% {
			stroke-dashoffset: 26;
		}
		51%,
		100% {
			stroke-dashoffset: -101;
		}
	}
	@keyframes connector-lit {
		0%,
		19%,
		58%,
		100% {
			transform: none;
			background: var(--color-secondary);
			box-shadow: 0 8px 20px oklch(10% 0.03 270 / 0.4);
		}
		28% {
			transform: scale(1.1);
			background: oklch(93% 0.14 105);
			box-shadow:
				0 0 0 5px color-mix(in oklch, var(--color-secondary) 35%, transparent),
				0 0 38px 6px color-mix(in oklch, var(--color-secondary) 75%, transparent);
		}
	}
	@keyframes app-lit {
		0%,
		45%,
		100% {
			transform: none;
			/* The clear inset matches the lit one: without a pair, the browser cannot blend them. */
			box-shadow:
				inset 0 0 0 2px transparent,
				0 8px 20px oklch(10% 0.03 270 / 0.4);
		}
		/* Stays lit for a moment, then fades until the next beat. */
		53%,
		68% {
			transform: scale(1.06);
			box-shadow:
				inset 0 0 0 2px var(--color-secondary),
				0 0 24px color-mix(in oklch, var(--color-secondary) 50%, transparent);
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.stripes,
		.packet,
		.connector,
		.app {
			animation: none;
		}
	}
</style>
