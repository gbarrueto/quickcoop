<script lang="ts">
	import type { Snippet } from 'svelte';

	/** How long a notice that closes by itself stays, unless the pointer or focus is on it. */
	const TIMED_NOTICE_MS = 5000;

	let {
		onexpire,
		duration = TIMED_NOTICE_MS,
		class: className = '',
		children
	}: {
		/** Called when the countdown ends; the caller removes the notice. */
		onexpire: () => void;
		duration?: number;
		class?: string;
		children: Snippet;
	} = $props();

	let hovered = $state(false);
	let focused = $state(false);
</script>

<div
	role="status"
	aria-live="polite"
	class="relative overflow-hidden {className}"
	onpointerenter={() => (hovered = true)}
	onpointerleave={() => (hovered = false)}
	onfocusin={() => (focused = true)}
	onfocusout={() => (focused = false)}
>
	{@render children()}
	<span
		aria-hidden="true"
		class="timed-notice-bar"
		style:animation-duration="{duration}ms"
		style:animation-play-state={hovered || focused ? 'paused' : 'running'}
		onanimationend={onexpire}
	></span>
</div>
