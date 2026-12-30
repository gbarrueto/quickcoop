<script lang="ts">
	import type { ComponentProps } from 'svelte';
	import Gamepad2 from '~icons/ph/game-controller-fill';
	import Sparkles from '~icons/ph/sparkle-fill';
	import LoadingRegion from '$lib/components/LoadingRegion.svelte';
	import Modal from '$lib/components/Modal.svelte';
	import { gameMatchKey } from '$lib/domain/matching';
	import { genres, playModes } from '$lib/domain/play-modes';
	import * as m from '$lib/paraglide/messages.js';
	import { libraryStore } from '$lib/stores/library.svelte';
	import { matchingStore } from '$lib/stores/matching.svelte';
	import { pricedGame, storePricesStore } from '$lib/stores/store-prices.svelte';
	import { storePageUrl } from '$lib/domain/store-links';
	import { STORES, type StoreId } from '$lib/platforms';
	import type { GameCard, RecommendedGame } from '$lib/types';
	import GameTile, { type TileGame } from './GameTile.svelte';
	import PartyLegend from './PartyLegend.svelte';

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

	/** With a player highlighted, only the games they lack keep their full strength. */
	const hasHighlighted = (game: GameCard) =>
		matchingStore.partyFor(game).some(({ member, has }) => has && member.id === highlighted);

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

{#snippet tile(
	game: Pick<TileGame, 'name' | 'imageUrl' | 'rating' | 'description'> & {
		tags: string[];
		coopModes?: string[];
	},
	price: string | null,
	page: StorePage,
	extra: Pick<ComponentProps<typeof GameTile>, 'edge' | 'wishers' | 'dimmed'> = {}
)}
	<GameTile
		game={{ ...game, genres: genres(game), modes: playModes(game), price, stores: [page.store] }}
		cover={{ width: 480, sizes: '(min-width: 640px) 360px, 100vw' }}
		href={page.href}
		hint={m.store_open_game({ game: game.name, store: STORES[page.store].name })}
		{...extra}
	/>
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
						{@render tile(
							game,
							storePricesStore.formattedPrice(pricedGame(game), game.price),
							pageOf(game),
							{
								edge: { kind: 'players', party: matchingStore.partyFor(game) },
								dimmed: hasHighlighted(game)
							}
						)}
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
						{@render tile(
							game,
							storePricesStore.formattedPrice(pricedGame(game), game.price),
							pageOf(game),
							{ wishers: interestedMemberIds.flatMap((id) => memberNames.get(id) ?? []) }
						)}
					{/each}
				</div>
			</section>
		{/if}
		{#if libraryStore.loadingRecommendations && matchingStore.recommendedGames.length === 0}
			<LoadingRegion label={m.recs_loading()} class="grid grid-cols-1 gap-3 sm:grid-cols-2">
				{#each Array.from({ length: 4 }) as _, index (index)}
					<div
						class="tile-shape overflow-hidden bg-surface-raised"
						style:--i={index}
					>
						<span class="skeleton aspect-[460/215] w-full rounded-none"></span>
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
					{@render tile({ ...game, tags: game.categories }, storePricesStore.formattedPrice(
						game.steamAppId ? { store: 'steam', id: String(game.steamAppId) } : null,
						game.price
					), steamPageOf(game))}
				{/each}
			</div>
		{/if}
	</div>
</Modal>
