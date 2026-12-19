<script lang="ts">
	import type { Snippet } from 'svelte';

	let {
		onexpire,
		timed = true,
		role = 'status',
		class: className = '',
		children
	}: {
		/** Called when the countdown ends; the caller removes the notice. */
		onexpire?: () => void;
		timed?: boolean;
		role?: 'status' | 'alert';
		class?: string;
		children: Snippet;
	} = $props();
</script>

<div
	{role}
	aria-live={role === 'status' ? 'polite' : undefined}
	class="group relative overflow-hidden {className}"
>
	{@render children()}
	{#if timed}
		<span
			aria-hidden="true"
			class="timed-notice-bar group-hover:[animation-play-state:paused] group-focus-within:[animation-play-state:paused]"
			style:animation-duration="5000ms"
			onanimationend={onexpire}
		></span>
	{/if}
</div>
