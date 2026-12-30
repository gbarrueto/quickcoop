<script lang="ts">
	import ThumbsDown from '~icons/ph/thumbs-down-fill';
	import ThumbsUp from '~icons/ph/thumbs-up-fill';
	import { ratingLevel } from '$lib/domain/rating';
	import * as m from '$lib/paraglide/messages.js';

	/** What players think of a game, from 0 to 100. It takes the size of the text around it. */
	let { rating }: { rating: number } = $props();

	let level = $derived(ratingLevel(rating));
	let Thumb = $derived(level === 'poor' ? ThumbsDown : ThumbsUp);
</script>

<span
	title={m.common_review_score()}
	class="rating-{level} inline-flex items-center gap-[0.2em] leading-none font-extrabold tracking-tight text-(--rating) tabular-nums"
>
	<span class="sr-only">{m.common_review_score()}</span>
	<Thumb class="size-[0.64em]! shrink-0" aria-hidden="true" />
	<span>{Math.round(rating)}<span class="ml-px text-[0.58em]">%</span></span>
</span>
