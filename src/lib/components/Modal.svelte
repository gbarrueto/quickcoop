<script lang="ts">
	import type { Snippet } from 'svelte';
	import { X } from '@lucide/svelte';

	let {
		open = $bindable(false),
		onClose,
		maxWidthClass = 'max-w-xl',
		children
	}: {
		open: boolean;
		onClose?: () => void;
		maxWidthClass?: string;
		children: Snippet;
	} = $props();

	function close() {
		open = false;
		onClose?.();
	}

	/**
	 * Whether the press began on the backdrop. A press that begins inside the dialog, such as
	 * selecting text, does not close it when released outside.
	 */
	let pressedOutside = false;

	/**
	 * Moves the dialog to the end of `body`, so no stacking context of the page that opened it
	 * can draw over it.
	 */
	function toBody(node: HTMLElement) {
		document.body.append(node);
		return () => node.remove();
	}

	function handleKeydown(event: KeyboardEvent) {
		if (open && event.key === 'Escape') {
			close();
		}
	}
</script>

<svelte:window onkeydown={handleKeydown} />

{#if open}
	<div
		{@attach toBody}
		class="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-xs"
		role="presentation"
		onpointerdown={(e) => {
			pressedOutside = e.target === e.currentTarget;
		}}
		onclick={(e) => {
			if (pressedOutside && e.target === e.currentTarget) close();
			pressedOutside = false;
		}}
	>
		<div
			role="dialog"
			aria-modal="true"
			tabindex="-1"
			class="relative w-full {maxWidthClass} max-h-[90vh] overflow-y-auto rounded-2xl border border-border bg-card/95 text-card-foreground shadow-2xl backdrop-blur-xl"
		>
			<button
				type="button"
				onclick={close}
				aria-label="Close dialog"
				class="absolute top-3 right-3 z-10 rounded-full p-1.5 text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground"
			>
				<X class="h-4 w-4" />
			</button>
			{@render children()}
		</div>
	</div>
{/if}
