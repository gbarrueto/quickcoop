<script lang="ts">
	import { ArrowLeft, ExternalLink, X } from '@lucide/svelte';
	import * as m from '$lib/paraglide/messages.js';
	import { STEAM_GUIDES } from './steam-guides';
	import { setGuideNavigator, steamGuidePath, type SteamGuideTopic } from './steam-guide-topics';

	let {
		topic,
		onNavigate,
		onBack,
		onClose,
		pageLink = false,
		focusOnShow = false
	}: {
		topic: SteamGuideTopic;
		/** Shows another guide in place of this one. */
		onNavigate: (topic: SteamGuideTopic) => void;
		/** Returns to the dialog this guide covers. */
		onBack?: () => void;
		/** Closes the guide beside a dialog. */
		onClose?: () => void;
		/** Offers the guide's own page, in a new tab so the dialog stays open. */
		pageLink?: boolean;
		/** Moves the focus to the title whenever the topic changes. */
		focusOnShow?: boolean;
	} = $props();

	setGuideNavigator((next) => onNavigate(next));

	let guide = $derived(STEAM_GUIDES[topic]);
	let Body = $derived(guide.body);

	function focusTitle(node: HTMLElement) {
		if (focusOnShow) node.focus();
	}
</script>

<article class="flex flex-col gap-4 p-5 sm:p-6" aria-labelledby="steam-guide-{topic}">
	<div class="flex items-center gap-2 {onClose ? 'pr-8' : ''}">
		{#if onBack}
			<button
				type="button"
				onclick={onBack}
				aria-label={m.help_back()}
				class="pill-btn is-icon size-[2.125rem] shrink-0"
			>
				<ArrowLeft class="h-4 w-4" />
			</button>
		{/if}
		{#key topic}
			<h2
				id="steam-guide-{topic}"
				tabindex="-1"
				{@attach focusTitle}
				class="text-lg font-semibold focus:outline-none"
			>
				{guide.title()}
			</h2>
		{/key}
	</div>
	{#if onClose}
		<button
			type="button"
			onclick={onClose}
			aria-label={m.help_close_guide()}
			class="absolute top-3 right-3 rounded-full p-1.5 text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground"
		>
			<X class="h-4 w-4" />
		</button>
	{/if}

	<div class="flex flex-col gap-3 text-sm text-muted-foreground">
		<Body level="h3" />
	</div>

	{#if pageLink}
		<a
			href={steamGuidePath(topic)}
			target="_blank"
			rel="noopener noreferrer"
			class="pill-btn is-sm is-ghost gap-1.5 self-start"
		>
			<ExternalLink class="h-3.5 w-3.5" />
			{m.help_open_as_page()}
		</a>
	{/if}
</article>
