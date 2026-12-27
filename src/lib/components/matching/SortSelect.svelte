<script lang="ts">
	import ArrowDownAZ from '@lucide/svelte/icons/arrow-down-a-z';
	import ArrowUpDown from '@lucide/svelte/icons/arrow-up-down';
	import Clock from '@lucide/svelte/icons/clock';
	import Star from '@lucide/svelte/icons/star';
	import Tag from '@lucide/svelte/icons/tag';
	import Select from '$lib/components/Select.svelte';
	import Tooltip from '$lib/components/Tooltip.svelte';
	import { GAME_SORTS, type GameSort } from '$lib/domain/matching';
	import * as m from '$lib/paraglide/messages.js';
	import { matchingStore } from '$lib/stores/matching.svelte';

	const SORTS: Record<GameSort, { label: () => string; icon: typeof Star }> = {
		library: { label: m.library_sort_default, icon: ArrowUpDown },
		name: { label: m.library_sort_name, icon: ArrowDownAZ },
		rating: { label: m.library_sort_rating, icon: Star },
		price: { label: m.library_sort_price, icon: Tag },
		playtime: { label: m.library_sort_playtime, icon: Clock }
	};

	let current = $derived(SORTS[matchingStore.sort]);
	let label = $derived(`${m.library_sort()}: ${current.label()}`);

	let tooltip: Tooltip | undefined;
</script>

<!-- As wide as an IconButton. -->
<span
	role="presentation"
	class="inline-flex w-10.5 shrink-0 justify-center"
	onpointerenter={(event) =>
		event.pointerType === 'mouse' && tooltip?.showSoon(event.currentTarget)}
	onpointerleave={() => tooltip?.hide()}
	onpointerdown={() => tooltip?.hide()}
	onfocusin={(event) => {
		if (event.target instanceof HTMLElement && event.target.matches(':focus-visible')) {
			tooltip?.show(event.currentTarget);
		}
	}}
	onfocusout={() => tooltip?.hide()}
	onkeydown={() => tooltip?.hide()}
>
	<Select
		value={matchingStore.sort}
		options={GAME_SORTS.map((value) => ({ value, label: SORTS[value].label() }))}
		onchange={(value) => (matchingStore.sort = value as GameSort)}
		{label}
		triggerClass="pill-btn is-icon {matchingStore.sort === 'library' ? '' : 'is-selected'}"
	>
		{#snippet trigger()}
			<current.icon class="h-4.5 w-4.5" />
		{/snippet}
	</Select>
	<Tooltip bind:this={tooltip} text={label} />
</span>
