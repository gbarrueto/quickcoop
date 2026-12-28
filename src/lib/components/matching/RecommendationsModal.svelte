<script lang="ts">
	import type { Snippet } from 'svelte';
	import ExternalLink from '@lucide/svelte/icons/external-link';
	import Gamepad2 from '@lucide/svelte/icons/gamepad-2';
	import Sparkles from '@lucide/svelte/icons/sparkles';
	import LoadingRegion from '$lib/components/LoadingRegion.svelte';
	import GameCover from '$lib/components/GameCover.svelte';
	import Modal from '$lib/components/Modal.svelte';
	import { gameMatchKey, mergeUniqueStrings } from '$lib/domain/matching';
	import * as m from '$lib/paraglide/messages.js';
	import { libraryStore } from '$lib/stores/library.svelte';
	import { matchingStore } from '$lib/stores/matching.svelte';
	import { storePricesStore } from '$lib/stores/store-prices.svelte';
	import { storePageUrl } from '$lib/domain/store-links';
	import { STORES, type StoreId } from '$lib/platforms';
	import type { GameCard, RecommendedGame } from '$lib/types';
	import OwnershipBar from './OwnershipBar.svelte';
	import PartyLegend from './PartyLegend.svelte';
	import WishedChip from './WishedChip.svelte';

	let highlighted = $state<string | null>(null);

	let {
		open = $bindable(false)
	}: {
		open: boolean;
	} = $props();

	let memberNames = $derived(
		new Map(matchingStore.partyMembers.map((member) => [member.id, member.name]))
	);

	type StorePage = { store: StoreId; href: string };

	const pageOf = (game: GameCard): StorePage => ({
		store: game.platform === 'import' ? 'steam' : game.platform,
		href: storePageUrl(game)
	});
	const steamPageOf = (game: RecommendedGame): StorePage => ({
		store: 'steam',
		href: storePageUrl({ platform: 'steam', name: game.name, appId: game.steamAppId })
	});

	/** Without the games already shown in the sections about the group. */
	let recommended = $derived.by(() => {
		const shown = new Set(
			[
				...matchingStore.almostOwnedGames,
				...matchingStore.wishedGames.map((entry) => entry.game)
			].map(gameMatchKey)
		);
		return matchingStore.recommendedGames.filter((game) => !shown.has(gameMatchKey(game)));
	});
</script>

{#snippet card(
	game: Pick<RecommendedGame, 'name' | 'imageUrl' | 'rating'> & { description?: string | null },
	categories: string[],
	price: string | null,
	page: StorePage,
	overlay?: Snippet
)}
	<article
		class="group relative flex flex-col overflow-hidden rounded-xl border border-border/70 bg-background/55 transition-colors focus-within:border-quaternary hover:border-quaternary"
	>
		<div class="relative aspect-[16/9] w-full overflow-hidden bg-muted/40">
			<GameCover
				url={game.imageUrl}
				alt={game.name}
				width={480}
				sizes="(min-width: 640px) 360px, 100vw"
				iconClass="h-7 w-7"
				rating={game.rating}
				price={overlay ? null : price}
				priceHighlight={price === 'Owned'}
			/>
			{@render overlay?.()}
		</div>

		<div class="flex flex-1 flex-col gap-2 p-3.5">
			<div class="flex items-baseline justify-between gap-3">
				<h3 class="text-sm font-semibold text-foreground">
					<!-- The whole card opens the store. -->
					<a
						href={page.href}
						target="_blank"
						rel="noopener noreferrer"
						aria-label={m.store_open_game({ game: game.name, store: STORES[page.store].name })}
						class="after:absolute after:inset-0 group-hover:text-secondary focus-visible:outline-none"
					>
						{game.name}
						<ExternalLink
							class="ml-1 inline h-3.5 w-3.5 align-[-2px] opacity-50 group-hover:opacity-100"
							aria-hidden="true"
						/>
					</a>
				</h3>
				{#if overlay && price}
					<span class="shrink-0 text-xs text-muted-foreground tabular-nums">{price}</span>
				{/if}
			</div>

			{#if categories.length > 0}
				<div class="flex flex-wrap gap-1">
					{#each categories.slice(0, 4) as category (category)}
						<span
							class="rounded-md border border-border/60 bg-muted/45 px-1.5 py-0.5 text-[10px] text-muted-foreground"
						>
							{category}
						</span>
					{/each}
				</div>
			{/if}

			{#if game.description}
				<p class="line-clamp-3 text-xs leading-relaxed text-muted-foreground">
					{game.description}
				</p>
			{/if}
		</div>
	</article>
{/snippet}

<Modal
	bind:open
	maxWidthClass="max-w-3xl"
	title={m.recs_title()}
>
	{#snippet icon()}
		<Sparkles class="h-5 w-5 text-quaternary" />
	{/snippet}

	<div class="p-5 pt-4 sm:p-6 sm:pt-4">
		{#if matchingStore.almostOwnedGames.length > 0}
			<section
				aria-labelledby="almost-owned-title"
				class="mb-5 flex flex-col gap-3 border-b border-border/60 pb-5"
			>
				<div class="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
					<h3 id="almost-owned-title" class="text-sm font-semibold">{m.recs_almost_owned()}</h3>
					<PartyLegend bind:highlighted />
				</div>
				<div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
					{#each matchingStore.almostOwnedGames as game (`${game.platform}:${game.appId}`)}
						{#snippet owners()}
							<OwnershipBar {game} />
						{/snippet}
						<div
							class="grid transition-opacity {highlighted &&
							matchingStore.partyFor(game).some(({ member, has }) => has && member.id === highlighted)
								? 'opacity-25'
								: ''}"
						>
							{@render card(
								game,
								mergeUniqueStrings(game.tags, game.coopModes),
								storePricesStore.formattedPrice(
									game.platform === 'steam' ? game.appId : null,
									game.price
								),
								pageOf(game),
								owners
							)}
						</div>
					{/each}
				</div>
			</section>
		{/if}
		{#if matchingStore.wishedGames.length > 0}
			<section
				aria-labelledby="wished-title"
				class="mb-5 flex flex-col gap-3 border-b border-border/60 pb-5"
			>
				<h3 id="wished-title" class="text-sm font-semibold">{m.recs_wished()}</h3>
				<div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
					{#each matchingStore.wishedGames as { game, interestedMemberIds } (game.appId)}
						{#snippet wishedBy()}
							<WishedChip
								names={interestedMemberIds.flatMap((id) => memberNames.get(id) ?? [])}
							/>
						{/snippet}
						{@render card(
							game,
							mergeUniqueStrings(game.tags, game.coopModes),
							storePricesStore.formattedPrice(game.appId, game.price),
							pageOf(game),
						wishedBy
						)}
					{/each}
				</div>
			</section>
		{/if}
		{#if libraryStore.loadingRecommendations && matchingStore.recommendedGames.length === 0}
			<LoadingRegion label={m.recs_loading()} class="grid grid-cols-1 gap-3 sm:grid-cols-2">
				{#each Array.from({ length: 4 }) as _, index (index)}
					<div
						class="overflow-hidden rounded-xl border border-border/50 bg-background/40"
						style:--i={index}
					>
						<span class="skeleton aspect-[16/9] w-full rounded-none"></span>
						<div class="flex flex-col gap-2.5 p-3.5">
							<span class="skeleton h-4 w-2/3"></span>
							<span class="flex gap-1">
								<span class="skeleton h-5 w-14 rounded-md"></span>
								<span class="skeleton h-5 w-20 rounded-md"></span>
							</span>
							<span class="skeleton h-3 w-full"></span>
							<span class="skeleton h-3 w-4/5"></span>
						</div>
					</div>
				{/each}
			</LoadingRegion>
		{:else if recommended.length === 0 && matchingStore.almostOwnedGames.length === 0 && matchingStore.wishedGames.length === 0}
			<div class="flex flex-col items-center justify-center gap-2 py-14 text-center">
				<Gamepad2 class="h-7 w-7 text-muted-foreground/70" />
				<p class="text-sm font-medium text-foreground">{m.recs_empty_title()}</p>
			</div>
		{:else}
			<div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
				{#each recommended as game (`${game.appId}-${game.name}`)}
					{@render card(game, game.categories, storePricesStore.formattedPrice(game.steamAppId, game.price), steamPageOf(game))}
				{/each}
			</div>
		{/if}
	</div>
</Modal>
