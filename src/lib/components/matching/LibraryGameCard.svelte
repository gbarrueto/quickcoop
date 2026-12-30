<script lang="ts" module>
	import type { CoverSize } from '$lib/cover-loading';

	/** Cover size for one card; `sizes` follows the grid's 2 / 3 / 4 / 5 columns. */
	export const CARD_COVER: CoverSize = {
		width: 480,
		sizes: '(min-width: 1536px) 20vw, (min-width: 1280px) 25vw, (min-width: 640px) 33vw, 50vw'
	};
</script>

<script lang="ts">
	import { genres, playModes } from '$lib/domain/play-modes';
	import { formatPlaytime } from '$lib/format';
	import { matchingStore } from '$lib/stores/matching.svelte';
	import { pricedGame, storePricesStore } from '$lib/stores/store-prices.svelte';
	import type { GameCard } from '$lib/types';
	import GameTile, { type TileEdge } from './GameTile.svelte';

	let {
		game,
		edge,
		borrowers,
		deferCover,
		dimmed = false,
		enterOrder = null,
		onSelectGame
	}: {
		game: GameCard;
		edge?: TileEdge;
		borrowers?: string[];
		deferCover: boolean;
		dimmed?: boolean;
		enterOrder?: number | null;
		onSelectGame: (game: GameCard) => void;
	} = $props();

	/** The player already has these games: their price only helps while it sets the order. */
	let price = $derived(
		matchingStore.sort === 'price'
			? storePricesStore.formattedPrice(pricedGame(game), game.price)
			: null
	);
</script>

<GameTile
	game={{
		...game,
		genres: genres(game),
		modes: playModes(game),
		// Every game is free where the edge shows who has it.
		price: edge?.kind === 'players' ? null : price,
		playtime: formatPlaytime(game.playtimeMinutes),
		stores: [game.platform, ...matchingStore.otherStoresOf(game)],
		family: game.platform === 'steam' && matchingStore.borrowedAppIds.has(game.appId),
		account: matchingStore.secondAccountOf.get(`${game.platform}:${game.appId}`)
	}}
	cover={CARD_COVER}
	{edge}
	{borrowers}
	{deferCover}
	{dimmed}
	{enterOrder}
	onclick={() => onSelectGame(game)}
/>
