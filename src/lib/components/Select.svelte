<script lang="ts">
	import type { Snippet } from 'svelte';
	import Check from '@lucide/svelte/icons/check';
	import ChevronDown from '@lucide/svelte/icons/chevron-down';

	type Option = { value: string; label: string };

	let {
		value,
		options,
		onchange,
		id,
		label,
		disabled = false,
		size = 'md',
		class: className = '',
		triggerClass,
		trigger
	}: {
		value: string;
		options: Option[];
		onchange: (value: string) => void;
		/** Lets a `<label for>` name the control. */
		id?: string;
		/** Accessible name when no `<label for>` points at `id`. */
		label?: string;
		disabled?: boolean;
		size?: 'sm' | 'md';
		/** Extra classes on the default field-styled trigger, such as its width. */
		class?: string;
		/** Replaces the field styling of the trigger, for a control that is not a form field. */
		triggerClass?: string;
		/** Replaces the trigger's content (the current label and chevron). */
		trigger?: Snippet<[{ selected: Option | undefined; open: boolean }]>;
	} = $props();

	const listId = $props.id();
	const GAP_PX = 6;
	const VIEWPORT_MARGIN_PX = 8;
	const MAX_LIST_HEIGHT_PX = 288;
	const TYPEAHEAD_RESET_MS = 500;

	let button = $state<HTMLButtonElement>();
	let list = $state<HTMLUListElement>();
	let open = $state(false);
	let activeIndex = $state(-1);
	let typed = '';
	let typedTimer: ReturnType<typeof setTimeout> | undefined;

	let selectedIndex = $derived(options.findIndex((option) => option.value === value));
	let selected = $derived(options[selectedIndex]);

	function optionId(index: number) {
		return `${listId}-${index}`;
	}

	function place() {
		if (!button || !list) return;
		const anchor = button.getBoundingClientRect();
		list.style.minWidth = `${anchor.width}px`;
		const below = innerHeight - anchor.bottom - GAP_PX - VIEWPORT_MARGIN_PX;
		const above = anchor.top - GAP_PX - VIEWPORT_MARGIN_PX;
		// scrollHeight leaves out the borders, which max-height includes.
		const borders = list.offsetHeight - list.clientHeight;
		const natural = Math.min(list.scrollHeight + borders, MAX_LIST_HEIGHT_PX);
		const flip = below < natural && above > below;
		const height = Math.min(natural, flip ? above : below);
		list.style.maxHeight = `${height}px`;
		list.style.top = `${flip ? anchor.top - GAP_PX - height : anchor.bottom + GAP_PX}px`;
		const width = list.getBoundingClientRect().width;
		const left = Math.max(
			VIEWPORT_MARGIN_PX,
			Math.min(anchor.left, innerWidth - width - VIEWPORT_MARGIN_PX)
		);
		list.style.left = `${left}px`;
	}

	function scrollActiveIntoView() {
		if (activeIndex < 0) return;
		document.getElementById(optionId(activeIndex))?.scrollIntoView({ block: 'nearest' });
	}

	function show(index = selectedIndex >= 0 ? selectedIndex : 0) {
		if (disabled || open || !list) return;
		activeIndex = index;
		open = true;
		list.showPopover();
		place();
		scrollActiveIntoView();
	}

	function hide() {
		if (!open) return;
		open = false;
		if (list?.matches(':popover-open')) list.hidePopover();
	}

	function choose(index: number) {
		const option = options[index];
		hide();
		button?.focus();
		if (option && option.value !== value) onchange(option.value);
	}

	function move(index: number) {
		activeIndex = Math.max(0, Math.min(options.length - 1, index));
		scrollActiveIntoView();
	}

	function typeahead(char: string) {
		clearTimeout(typedTimer);
		typed += char.toLowerCase();
		typedTimer = setTimeout(() => (typed = ''), TYPEAHEAD_RESET_MS);
		// A repeated single letter cycles through the options that start with it.
		const cycling = typed.length > 1 && [...typed].every((c) => c === typed[0]);
		const needle = cycling ? typed[0] : typed;
		const start = Math.max(0, open ? activeIndex : selectedIndex) + (cycling || typed.length === 1 ? 1 : 0);
		for (let step = 0; step < options.length; step++) {
			const index = (start + step) % options.length;
			if (options[index].label.toLowerCase().startsWith(needle)) {
				if (open) move(index);
				else show(index);
				return;
			}
		}
	}

	function handleKeydown(event: KeyboardEvent) {
		const page = Math.max(1, Math.floor((list?.clientHeight ?? 0) / 32));
		if (!open) {
			if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(event.key)) {
				event.preventDefault();
				show();
			} else if (event.key === 'Home' || event.key === 'End') {
				event.preventDefault();
				show(event.key === 'Home' ? 0 : options.length - 1);
			} else if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
				typeahead(event.key);
			}
			return;
		}
		switch (event.key) {
			case 'ArrowDown':
				event.preventDefault();
				if (event.altKey) choose(activeIndex);
				else move(activeIndex + 1);
				break;
			case 'ArrowUp':
				event.preventDefault();
				if (event.altKey) choose(activeIndex);
				else move(activeIndex - 1);
				break;
			case 'Home':
				event.preventDefault();
				move(0);
				break;
			case 'End':
				event.preventDefault();
				move(options.length - 1);
				break;
			case 'PageDown':
				event.preventDefault();
				move(activeIndex + page);
				break;
			case 'PageUp':
				event.preventDefault();
				move(activeIndex - page);
				break;
			case 'Enter':
				event.preventDefault();
				choose(activeIndex);
				break;
			case ' ':
				event.preventDefault();
				if (typed) typeahead(' ');
				else choose(activeIndex);
				break;
			case 'Escape':
				event.preventDefault();
				// Keeps a surrounding dialog open: this Escape only closes the list.
				event.stopPropagation();
				hide();
				break;
			case 'Tab':
				hide();
				break;
			default:
				if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
					typeahead(event.key);
				}
		}
	}

	function handleWindowPointerdown(event: PointerEvent) {
		const target = event.target as Node;
		if (open && !button?.contains(target) && !list?.contains(target)) hide();
	}

	function handleWindowScroll(event: Event) {
		if (open && !list?.contains(event.target as Node)) hide();
	}

	$effect(() => () => {
		clearTimeout(typedTimer);
		hide();
	});
</script>

<svelte:window
	onpointerdown={handleWindowPointerdown}
	onresize={() => open && place()}
	onscrollcapture={handleWindowScroll}
/>

<button
	bind:this={button}
	{id}
	type="button"
	role="combobox"
	aria-label={label}
	aria-haspopup="listbox"
	aria-expanded={open}
	aria-controls={listId}
	aria-activedescendant={open && activeIndex >= 0 ? optionId(activeIndex) : undefined}
	{disabled}
	onclick={() => (open ? hide() : show())}
	onkeydown={handleKeydown}
	onblur={hide}
	class={triggerClass ??
		`flex items-center justify-between gap-2 rounded-lg border border-border bg-input text-left text-foreground transition-colors outline-none hover:border-foreground/25 focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/30 disabled:cursor-not-allowed disabled:opacity-50 aria-expanded:border-primary ${
			size === 'sm' ? 'px-2.5 py-1.5 text-xs' : 'px-3 py-2 text-sm'
		} ${className}`}
>
	{#if trigger}
		{@render trigger({ selected, open })}
	{:else}
		<span class="min-w-0 truncate">{selected?.label ?? ''}</span>
		<ChevronDown
			class="h-4 w-4 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none {open
				? 'rotate-180'
				: ''}"
			aria-hidden="true"
		/>
	{/if}
</button>

<ul
	bind:this={list}
	id={listId}
	role="listbox"
	popover="manual"
	tabindex="-1"
	aria-label={label}
	onpointerdown={(event) => event.preventDefault()}
	class="fixed inset-auto m-0 overflow-y-auto overscroll-contain rounded-xl border border-border bg-popover p-1 text-popover-foreground shadow-panel {size ===
	'sm'
		? 'text-xs'
		: 'text-sm'}"
>
	{#each options as option, index (option.value)}
		<!-- Keys are handled on the combobox, which keeps focus while the list is open. -->
		<!-- svelte-ignore a11y_click_events_have_key_events -->
		<li
			id={optionId(index)}
			role="option"
			aria-selected={index === selectedIndex}
			onpointermove={() => (activeIndex = index)}
			onclick={() => choose(index)}
			class="flex cursor-pointer items-center justify-between gap-3 rounded-lg px-2.5 py-1.5 whitespace-nowrap {index ===
			activeIndex
				? 'bg-foreground/10'
				: ''} {index === selectedIndex ? 'font-medium text-secondary' : ''}"
		>
			<span>{option.label}</span>
			{#if index === selectedIndex}
				<Check class="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
			{:else}
				<span class="w-3.5 shrink-0" aria-hidden="true"></span>
			{/if}
		</li>
	{/each}
</ul>
