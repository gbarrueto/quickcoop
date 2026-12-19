<script lang="ts">
	import { tick, type Snippet } from 'svelte';
	import { MediaQuery } from 'svelte/reactivity';
	import { X } from '@lucide/svelte';
	import { setGuidePanel, type SteamGuideTopic } from '$lib/components/help/steam-guide-topics';
	import SteamGuideView from '$lib/components/help/SteamGuideView.svelte';
	import * as m from '$lib/paraglide/messages.js';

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

	/** A guide opened from a "How?" link inside this dialog. */
	let guide = $state<SteamGuideTopic | null>(null);
	/** The element that opened the guide, focused again when the guide closes. */
	let guideOpener: HTMLElement | null = null;
	/** Wide screens show the guide beside the dialog; narrow ones show it in its place. */
	const wide = new MediaQuery('min-width: 64rem', false);

	setGuidePanel({
		show(topic, from) {
			guide = topic;
			guideOpener = from ?? null;
		}
	});

	$effect(() => {
		if (!open) guide = null;
	});

	async function closeGuide() {
		guide = null;
		const opener = guideOpener;
		guideOpener = null;
		// On a narrow screen the opener is inside content that is hidden until this tick.
		await tick();
		if (opener?.isConnected) opener.focus();
	}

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
		if (!open || event.key !== 'Escape') return;
		if (guide) void closeGuide();
		else close();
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
		<!-- Presses between the dialog and its guide fall through to the backdrop. -->
		<div
			role="dialog"
			aria-modal="true"
			tabindex="-1"
			class="pointer-events-none flex w-full items-center justify-center gap-4"
		>
			<div
				class="pointer-events-auto relative w-full {maxWidthClass} max-h-[90vh] overflow-y-auto rounded-2xl border border-border bg-card/95 text-card-foreground shadow-2xl backdrop-blur-xl"
			>
				<button
					type="button"
					onclick={close}
					aria-label={m.common_close_dialog()}
					class="absolute top-3 right-3 z-10 rounded-full p-1.5 text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground"
				>
					<X class="h-4 w-4" />
				</button>
				{#if guide && !wide.current}
					<SteamGuideView
						topic={guide}
						onNavigate={(next) => (guide = next)}
						onBack={closeGuide}
						focusOnShow
					/>
				{/if}
				<!-- Kept mounted while a guide covers it, so nothing typed in it is lost. -->
				<div class={guide && !wide.current ? 'hidden' : 'contents'}>
					{@render children()}
				</div>
			</div>

			{#if guide && wide.current}
				<aside
					aria-label={m.common_guide()}
					class="pointer-events-auto relative max-h-[90vh] w-full max-w-md shrink-0 overflow-y-auto rounded-2xl border border-border bg-card/95 text-card-foreground shadow-2xl backdrop-blur-xl"
				>
					<SteamGuideView
						topic={guide}
						onNavigate={(next) => (guide = next)}
						onClose={closeGuide}
						focusOnShow
					/>
				</aside>
			{/if}
		</div>
	</div>
{/if}
