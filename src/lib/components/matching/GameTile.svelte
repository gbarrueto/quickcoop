<script lang="ts" module>
	import type { CoverSize } from '$lib/cover-loading';
	import type { GameTag } from '$lib/domain/game-tags';
	import type { StoreId } from '$lib/platforms';

	/** What the slanted edge of a tile shows: the main fact of the section it is in. */
	export type TileEdge =
		| { kind: 'rating' }
		/** One stretch per player, in the order of `PartyLegend`. */
		| { kind: 'players'; party: PartyOwnership[] }
		/** One stretch per copy the group needs. */
		| { kind: 'copies'; copies: number; needed: number };

	type PartyOwnership = {
		member: { id: string; name: string; initials: string; avatar: string | null };
		has: boolean;
	};

	export type TileGame = {
		name: string;
		imageUrl: string;
		rating: number | null;
		description?: string | null;
		tags: GameTag[];
		price: string | null;
		/** How long the player has played it; shown when there is no price. */
		playtime?: string | null;
		stores: Array<StoreId | 'import'>;
		/** Borrowed from the player's own Steam family. */
		family?: boolean;
		/** The player's second account the game comes from. */
		account?: string | null;
	};
</script>

<script lang="ts">
	import Clock from '~icons/ph/clock-fill';
	import Copy from '~icons/ph/copy-fill';
	import Devices from '~icons/ph/devices-fill';
	import Globe from '~icons/ph/globe-bold';
	import Heart from '~icons/ph/heart-fill';
	import House from '~icons/ph/house-fill';
	import List from '~icons/ph/list-bullets-bold';
	import Sofa from '~icons/ph/couch-fill';
	import Split from '~icons/ph/square-split-horizontal-fill';
	import Sword from '~icons/ph/sword-fill';
	import Users from '~icons/ph/users-fill';
	import UsersThree from '~icons/ph/users-three-fill';
	import Avatar from '$lib/components/Avatar.svelte';
	import GameCover from '$lib/components/GameCover.svelte';
	import PlayerRating from './PlayerRating.svelte';
	import * as m from '$lib/paraglide/messages.js';
	import { genres, playModes, type PlayMode } from '$lib/domain/game-tags';
	import { ratingLevel } from '$lib/domain/rating';
	import { STORES } from '$lib/platforms';
	import { TAG_LABEL } from '$lib/tag-labels';

	let {
		game,
		cover,
		edge = { kind: 'rating' },
		borrowers = [],
		wishers = [],
		deferCover = false,
		dimmed = false,
		enterOrder = null,
		href,
		hint,
		onclick
	}: {
		game: TileGame;
		cover: CoverSize;
		edge?: TileEdge;
		/** Players who have it on loan from an owner QuickCoop does not know. */
		borrowers?: string[];
		/** Players who want it. */
		wishers?: string[];
		/** Leaves a cover that was never loaded as a placeholder. */
		deferCover?: boolean;
		/** Fades the tile so that others stand out. */
		dimmed?: boolean;
		/** Its place in the entrance of the grid, or null to show at once. */
		enterOrder?: number | null;
		/** Makes the tile a link to this address, in a new tab. */
		href?: string;
		/** What a click does, for whoever cannot see the page. */
		hint?: string;
		onclick?: () => void;
	} = $props();

	const MODE_ICON: Record<PlayMode, typeof Globe> = {
		'online-coop': Globe,
		'local-coop': Sofa,
		'split-screen': Split,
		pvp: Sword,
		'cross-platform': Devices,
		multiplayer: UsersThree
	};
	const MAX_MODES = 3;

	/** The details wait for the first visit of the pointer or the keyboard: most tiles only pass by. */
	let visited = $state(false);

	/** Half of each round trip is spent still, at the ends. */
	const SLIDE_PX_PER_S = 45;

	/** How many pixels of the last line do not fit: it slides from end to end to show them. */
	let hidden = $state(0);

	function measureLine(box: HTMLElement) {
		hidden = Math.max(0, (box.firstElementChild?.scrollWidth ?? 0) - box.clientWidth);
	}

	let nameBox = $state<HTMLElement>();
	/** The same, for a title longer than its row. */
	let cutName = $state(0);

	const trip = (cut: number) => `${Math.max(3, (cut / SLIDE_PX_PER_S) * 4)}s`;

	function visit() {
		visited = true;
		// Read before the row starts to slide, which would change it.
		if (nameBox && cutName === 0) cutName = nameBox.scrollWidth - nameBox.clientWidth;
	}

	let modes = $derived(
		playModes(game.tags)
			.slice(0, MAX_MODES)
			.map((mode) => ({ icon: MODE_ICON[mode], label: TAG_LABEL[mode] }))
	);
	let genreNames = $derived(genres(game.tags).map((tag) => TAG_LABEL[tag]()));
	let price = $derived(
		game.price === 'Free'
			? m.tile_free()
			: game.price === 'Owned'
				? m.tile_owned()
				: game.price
	);
	let owners = $derived(edge.kind === 'players' ? edge.party.filter((entry) => entry.has).length : 0);
	let lacking = $derived(
		edge.kind === 'players'
			? edge.party.flatMap((entry) => (entry.has ? [] : [entry.member.name])).join(', ')
			: ''
	);
</script>

{#snippet logo(store: StoreId)}
	<span
		aria-hidden="true"
		class="logo"
		style="mask-image: url({STORES[store].icon})"
	></span>
{/snippet}

<svelte:element
	this={href ? 'a' : 'button'}
	type={href ? undefined : 'button'}
	{href}
	target={href ? '_blank' : undefined}
	rel={href ? 'noopener noreferrer' : undefined}
	role={href ? 'link' : 'button'}
	{onclick}
	onpointerenter={visit}
	onfocus={visit}
	style:--i={enterOrder}
	class="tile {enterOrder === null ? '' : 'reveal is-entering'} {dimmed ? 'is-dimmed' : ''} {game.rating === null
		? ''
		: `rating-${ratingLevel(game.rating)}`}"
>
	<span class="cover">
		<GameCover url={game.imageUrl} alt="" {...cover} lazy={false} deferred={deferCover} />
	</span>

	<span class="tab" class:is-family={game.family}>
		{#each game.stores as store, index (store)}
			<span class="store">
				{#if store === 'import'}
					<List aria-hidden="true" />
				{:else}
					{@render logo(store)}
				{/if}
				<span class="store-name" class:is-open={index === 0 && game.account}>
					{index === 0 && game.account
						? game.account
						: store === 'import'
							? m.badge_import()
							: STORES[store].shortName}
				</span>
			</span>
		{/each}
		{#if game.family}
			<span class="store">
				<House aria-hidden="true" />
				<span class="store-name">{m.badge_family()}</span>
			</span>
		{/if}
	</span>

	<span class="slab">
		{#if edge.kind === 'rating'}
			<span class="edge">
				<span class="fill" style:width="{game.rating ?? 0}%"></span>
			</span>
		{:else}
			<span class="edge is-split" class:is-copies={edge.kind === 'copies'}>
				{#if edge.kind === 'players'}
					{#each edge.party as { member, has } (member.id)}
						<span class="stretch" class:is-full={has}></span>
					{/each}
				{:else}
					{#each Array.from({ length: edge.needed }) as _, index (index)}
						<span class="stretch" class:is-full={index < edge.copies}></span>
					{/each}
				{/if}
			</span>
		{/if}

		<span class="panel">
			<span
				bind:this={nameBox}
				class="name"
				class:is-cut={cutName > 1}
				style:--hidden="{cutName}px"
				style:--trip={trip(cutName)}
			>
				<span class="name-text">{game.name}</span>
			</span>

			<span class="meta">
				{#if borrowers.length > 0}
					<span class="loan"><House aria-hidden="true" />{borrowers.join(', ')}</span>
				{/if}
				{#if wishers.length > 0}
					<span class="wish"><Heart aria-hidden="true" />{wishers.length}</span>
				{/if}
				{#each modes as mode (mode.label)}
					<mode.icon role="img" aria-label={mode.label()} />
				{/each}
				<span class="genre">{genreNames[0] ?? ''}</span>
			</span>

			{#if game.rating !== null}
				<span class="rating">
					<PlayerRating rating={game.rating} />
				</span>
			{/if}

			{#if edge.kind === 'copies'}
				<span class="slot is-copies">
					<Copy aria-hidden="true" />{edge.copies}/{edge.needed}
				</span>
			{:else if edge.kind === 'players' && price === null}
				<span class="slot">
					<Users aria-hidden="true" />{owners}/{edge.party.length}
				</span>
			{:else if price === null && game.playtime}
				<span class="slot is-playtime">
					<Clock role="img" aria-label={m.library_sort_playtime()} />{game.playtime}
				</span>
			{:else}
				<span class="slot" class:is-free={game.price === 'Free'}>{price ?? ''}</span>
			{/if}

			{#if lacking}
				<span class="sr-only">{m.matching_not_owned()}: {lacking}</span>
			{/if}
			{#if hint}<span class="sr-only">{hint}</span>{/if}

			<span class="more">
				{#if visited}
					{#if edge.kind === 'players'}
						<span class="party">
							{#each edge.party as { member, has } (member.id)}
								<span class="player" class:has>
									<Avatar
										seed={member.id}
										initials={member.initials}
										url={member.avatar}
										background={member.id === 'self' ? 'var(--color-primary)' : undefined}
										class="h-8 w-8 text-xs text-white"
									/>
									<span class="w-full truncate text-center">{member.name}</span>
								</span>
							{/each}
						</span>
					{:else}
						<span class="text">
							{edge.kind === 'copies'
								? m.matching_copies_of({ copies: edge.copies, needed: edge.needed })
								: game.description || genreNames.slice(0, 5).join(' · ')}
						</span>
						<span
							class="facts"
							class:is-cut={hidden > 1}
							style:--hidden="{hidden}px"
							style:--trip={trip(hidden)}
							{@attach measureLine}
						>
							<span class="line">
							{#if borrowers.length > 0}
								<span class="loan">
									<House aria-hidden="true" />
									{m.matching_borrowed_by({ names: borrowers.join(', ') })}
								</span>
							{:else if wishers.length > 0}
								<span class="wish"><Heart aria-hidden="true" />{wishers.join(', ')}</span>
							{:else}
								{#if game.rating !== null}
									<span class="score-note">{m.tile_rating({ rating: Math.round(game.rating) })}</span>
								{/if}
								{#each modes as mode (mode.label)}
									<span><mode.icon aria-hidden="true" />{mode.label()}</span>
								{/each}
							{/if}
							</span>
						</span>
					{/if}
				{/if}
			</span>
		</span>
	</span>
</svelte:element>

<style>
	.tile {
		/* How much the slab rises to its right, and how far it moves up to show the details. */
		--cut: 20px;
		--more: 70px;
		--ease: cubic-bezier(0.2, 0.8, 0.2, 1);
		--stage: color-mix(in oklch, var(--color-primary) 42%, var(--color-background));

		position: relative;
		display: block;
		width: 100%;
		overflow: hidden;
		isolation: isolate;
		contain: layout paint style;
		cursor: pointer;
		text-align: left;
		border-radius: 5px;
		clip-path: polygon(
			0 0,
			100% 0,
			100% calc(100% - 20px),
			calc(100% - 12px) 100%,
			0 100%
		);
		transition: opacity 250ms ease-out;
	}
	.tile.is-dimmed {
		opacity: 0.22;
	}
	.tile:focus-visible {
		outline: none;
	}
	.tile:focus-visible .panel {
		box-shadow: inset 0 -4px 0 var(--color-foreground);
	}
	.tile :global(svg) {
		width: 1em;
		height: 1em;
		flex-shrink: 0;
	}

	.cover {
		display: block;
		aspect-ratio: 460 / 215;
		overflow: hidden;
		transition: transform 600ms var(--ease);
	}

	.tab {
		position: absolute;
		top: 0;
		left: 0;
		z-index: 3;
		display: flex;
		align-items: center;
		gap: 8px;
		height: 30px;
		padding: 0 20px 0 10px;
		background: var(--color-background);
		clip-path: polygon(0 0, 100% 0, calc(100% - 12px) 100%, 0 100%);
		font-size: 16px;

		&.is-family {
			color: oklch(84% 0.08 235);
		}
	}
	.store {
		display: flex;
		align-items: center;
	}
	.logo {
		width: 17px;
		height: 17px;
		background: currentColor;
		mask: center / contain no-repeat;
	}
	.store-name {
		max-width: 0;
		overflow: hidden;
		opacity: 0;
		font-size: 12px;
		font-weight: 600;
		text-overflow: ellipsis;
		white-space: nowrap;
		transition:
			max-width 420ms var(--ease),
			margin 420ms var(--ease),
			opacity 200ms;

		&.is-open {
			max-width: 96px;
			margin-left: 6px;
			opacity: 1;
		}
	}

	.slab {
		position: relative;
		z-index: 2;
		display: block;
		margin-top: calc(var(--cut) * -1);
		margin-bottom: calc(var(--more) * -1);
		transition: transform 420ms var(--ease);
	}
	.panel {
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto;
		/* As tall without a rating as with one, so every tile of a row lines up. */
		grid-template-rows: 30px 23px auto;
		column-gap: 12px;
		align-items: end;
		padding: calc(var(--cut) + 7px) 16px 0 14px;
		background: var(--color-surface-raised)
			repeating-linear-gradient(135deg, oklch(100% 0 0 / 0.024) 0 2px, transparent 2px 14px);
		clip-path: polygon(0 var(--cut), 100% 0, 100% 100%, 0 100%);
		transition: background-color 300ms;
	}

	.edge {
		position: absolute;
		inset: -4px 0 auto;
		z-index: 3;
		display: flex;
		height: calc(var(--cut) + 5px);
		background: oklch(100% 0 0 / 0.26);
		clip-path: polygon(0 var(--cut), 100% 0, 100% 5px, 0 100%);

		&.is-split {
			top: -7px;
			gap: 5px;
			height: calc(var(--cut) + 8px);
			background: var(--color-surface-raised);
			clip-path: polygon(0 var(--cut), 100% 0, 100% 8px, 0 100%);
			transition: background-color 300ms;
		}
		/* The glint sits off the left side and only crosses on the way in. */
		&::after {
			content: '';
			position: absolute;
			inset: 0;
			background: linear-gradient(
				100deg,
				transparent 30%,
				oklch(100% 0 0 / 0.85) 50%,
				transparent 70%
			);
			transform: translateX(-101%);
		}
	}
	.fill {
		background: var(--rating);
		transform-origin: left;
	}
	.stretch {
		flex: 1;
		background: oklch(100% 0 0 / 0.24);
		transform: skewX(-25deg);

		&.is-full {
			background: var(--color-secondary);
		}
		&:first-child {
			margin-left: -8px;
		}
		&:last-child {
			margin-right: -8px;
		}
		.is-copies > &.is-full {
			background: oklch(80% 0.14 75);
		}
	}

	.name {
		grid-area: 1 / 1;
		overflow: hidden;
		font-size: 17px;
		font-weight: 700;
		line-height: 1.3;
		letter-spacing: -0.012em;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.rating {
		grid-area: 1 / 2;
		justify-self: end;
		margin-bottom: 1px;
		color: var(--rating);
		font-size: 29px;
		font-weight: 800;
		font-variant-numeric: tabular-nums;
		line-height: 1;
		letter-spacing: -0.03em;
		transform-origin: bottom right;
		transition: transform 420ms var(--ease);
	}
	.meta {
		grid-area: 2 / 1;
		display: flex;
		align-items: center;
		gap: 7px;
		height: 20px;
		margin-top: 3px;
		color: oklch(74% 0.02 268);
		font-size: 15px;
	}
	.genre {
		overflow: hidden;
		font-size: 13px;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.loan,
	.wish {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		min-width: 0;
		color: oklch(88% 0.12 85);
		font-size: 13px;
		font-weight: 600;
		white-space: nowrap;
	}
	.wish {
		color: oklch(80% 0.11 56);
	}
	.slot {
		grid-area: 2 / 2;
		display: flex;
		align-items: center;
		align-self: center;
		justify-self: end;
		gap: 5px;
		margin-top: 3px;
		font-size: 14px;
		font-weight: 600;
		font-variant-numeric: tabular-nums;
		line-height: 1;

		&.is-free {
			color: oklch(83% 0.1 165);
		}
		&.is-copies {
			color: oklch(86% 0.12 80);
		}
		&.is-playtime {
			color: oklch(82% 0.03 268);
		}
	}

	.more {
		grid-area: 3 / 1 / 4 / 3;
		display: block;
		height: calc(var(--more) + 13px);
		padding-top: 16px;
		opacity: 0;
		transform: translateY(8px);
		transition:
			opacity 200ms,
			transform 420ms var(--ease);
	}
	.text {
		display: -webkit-box;
		overflow: hidden;
		-webkit-box-orient: vertical;
		-webkit-line-clamp: 2;
		line-clamp: 2;
		color: oklch(87% 0.015 290);
		font-size: 13px;
		line-height: 1.35;
	}
	.facts {
		display: block;
		overflow: hidden;
		margin-top: 7px;
		color: oklch(80% 0.07 305);
		font-size: 12px;
		white-space: nowrap;

		&.is-cut {
			margin-right: -16px;
			mask-image: linear-gradient(90deg, black calc(100% - 28px), transparent);
		}
	}
	.line {
		display: flex;
		gap: 14px;
		width: max-content;

		& > span {
			display: flex;
			align-items: center;
			gap: 5px;
			font-size: 12px;
		}
		.is-cut > & {
			padding-right: 28px;
		}
	}
	@media (hover: hover) {
		.tile:hover .is-cut > .line {
			animation: slide var(--trip) ease-in-out 700ms infinite;
		}
	}
	.tile:focus-visible .is-cut > .line {
		animation: slide var(--trip) ease-in-out 700ms infinite;
	}
	@keyframes slide {
		0%,
		12% {
			transform: none;
		}
		46%,
		62% {
			transform: translateX(calc(var(--hidden) * -1 - 12px));
		}
		96%,
		100% {
			transform: none;
		}
	}
	.party {
		display: flex;
		gap: 10px;
		overflow: hidden;
		margin: -4px;
		padding: 4px;
	}
	.player {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 5px;
		width: 44px;
		color: var(--color-muted-foreground);
		font-size: 11px;
		filter: grayscale(1);
		opacity: 0.45;

		&.has {
			color: inherit;
			filter: none;
			opacity: 1;

			& > :global(:first-child) {
				box-shadow:
					0 0 0 2px var(--stage),
					0 0 0 4px var(--color-secondary);
			}
		}
	}

	/* A finger has no hover: there the tile opens the game at once. */
	@media (hover: hover) {
		.tile:hover {
			& .slab {
				transform: translateY(calc(var(--more) * -1));
			}
			& .panel,
			& .edge.is-split {
				background-color: var(--stage);
			}
			& .cover {
				transform: scale(1.08) translateY(-3%);
			}
			& .rating {
				transform: scale(1.12);
			}
			& .more {
				opacity: 1;
				transform: none;
				transition-delay: 80ms;
			}
			& .store-name {
				max-width: 96px;
				margin-left: 6px;
				opacity: 1;
			}
			& .edge::after {
				transform: translateX(101%);
				transition: transform 800ms ease-out 120ms;
			}
		}
	}
	.tile:focus-visible {
		& .slab {
			transform: translateY(calc(var(--more) * -1));
		}
		& .panel,
		& .edge.is-split {
			background-color: var(--stage);
		}
		& .more {
			opacity: 1;
			transform: none;
		}
	}

	.name-text {
		.is-cut > & {
			display: inline-block;
			min-width: max-content;
		}
	}
	@media (hover: hover) {
		.tile:hover .name.is-cut {
			mask-image: linear-gradient(90deg, black calc(100% - 10px), transparent);
			text-overflow: clip;

			& > .name-text {
				padding-right: 20px;
				animation: slide var(--trip) ease-in-out 700ms infinite;
			}
		}
	}
	.score-note {
		color: var(--rating);
		font-weight: 600;
	}

	.is-entering .fill {
		animation: fill 900ms var(--ease) both;
		animation-delay: calc(var(--i) * 45ms + 250ms);
	}
	.is-entering .stretch {
		animation: fade-in 400ms ease-out both;
		animation-delay: calc(var(--i) * 45ms + 250ms);
	}
	@keyframes fill {
		from {
			transform: scaleX(0);
		}
	}

	@media (width < 40rem) {
		.panel {
			grid-template-rows: 34px 23px auto;
			column-gap: 8px;
			align-items: start;
			padding-inline: 10px 12px;
		}
		.name {
			display: -webkit-box;
			height: 2.4em;
			-webkit-box-orient: vertical;
			-webkit-line-clamp: 2;
			line-clamp: 2;
			font-size: 14px;
			line-height: 1.2;
			white-space: normal;
		}
		.rating {
			font-size: 22px;
		}
		.slot {
			font-size: 12px;
		}
		.genre {
			display: none;
		}
		.tab {
			gap: 6px;
			height: 25px;
			padding: 0 15px 0 7px;
			font-size: 13px;
		}
		.logo {
			width: 14px;
			height: 14px;
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.tile,
		.tile * {
			animation: none;
			transition: none;
		}
		.tile:hover .edge::after {
			display: none;
		}
	}
</style>
