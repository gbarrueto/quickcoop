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
		title,
		subtitle,
		icon,
		headerStyle = 'inline',
		children
	}: {
		open: boolean;
		onClose?: () => void;
		maxWidthClass?: string;
		title?: string;
		subtitle?: string;
		icon?: Snippet;
		headerStyle?: 'inline' | 'banner';
		children: Snippet;
	} = $props();

	let dialogEl = $state<HTMLDialogElement | null>(null);
	let guide = $state<SteamGuideTopic | null>(null);
	let guideOpener: HTMLElement | null = null;
	let previousFocus: HTMLElement | null = null;
	const wide = new MediaQuery('min-width: 64rem', false);

	setGuidePanel({
		show(topic, from) {
			guide = topic;
			guideOpener = from ?? null;
		}
	});

	// Before the content renders, so a parent's own focus effect runs after `showModal()` moved focus.
	$effect.pre(() => {
		const el = dialogEl;
		if (!el) return;
		if (open) {
			if (!el.open) {
				previousFocus =
					document.activeElement instanceof HTMLElement ? document.activeElement : null;
				el.showModal();
			}
		} else {
			guide = null;
			if (el.open) el.close();
			const target = previousFocus;
			previousFocus = null;
			if (target?.isConnected) target.focus();
		}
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

	function handleCancel(event: Event) {
		event.preventDefault();
		if (guide) void closeGuide();
		else close();
	}
</script>

<dialog
	bind:this={dialogEl}
	oncancel={handleCancel}
	onclose={() => {
		// The browser can close the dialog without `cancel`, as on a second Escape in a row.
		if (open) close();
	}}
	onpointerdown={(e) => {
		pressedOutside = e.target === dialogEl;
	}}
	onclick={(e) => {
		if (pressedOutside && e.target === dialogEl) close();
		pressedOutside = false;
	}}
	class="fixed inset-0 z-50 m-0 h-dvh max-h-none w-dvw max-w-none border-0 bg-transparent p-4 text-inherit backdrop:bg-black/65 backdrop:backdrop-blur-xs open:flex open:items-center open:justify-center"
>
	{#if open}
		<!-- Presses between the dialog and its guide fall through to the backdrop. -->
		<div class="pointer-events-none flex w-full items-center justify-center gap-4">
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
					/>
				{/if}
				<!-- Kept mounted while a guide covers it, so nothing typed in it is lost. -->
				<div class={guide && !wide.current ? 'hidden' : 'contents'}>
					{#if title}
						{#if headerStyle === 'banner'}
							<div class="bg-primary/20 pt-6 pb-6 text-center">
								<div class="flex flex-col items-center gap-2">
									{#if icon}
										<div class="flex h-14 w-14 items-center justify-center rounded-2xl">
											{@render icon()}
										</div>
									{/if}
									<h2 class="text-lg font-semibold">{title}</h2>
									{#if subtitle}
										<p class="text-xs text-muted-foreground">{subtitle}</p>
									{/if}
								</div>
							</div>
						{:else}
							<header class="space-y-1 px-5 pt-5 pr-11 sm:px-6 sm:pt-6">
								<div class="flex items-center gap-2">
									{@render icon?.()}
									<h2 class="text-lg font-semibold text-foreground">{title}</h2>
								</div>
								{#if subtitle}
									<p class="text-xs text-muted-foreground">{subtitle}</p>
								{/if}
							</header>
						{/if}
					{/if}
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
					/>
				</aside>
			{/if}
		</div>
	{/if}
</dialog>
