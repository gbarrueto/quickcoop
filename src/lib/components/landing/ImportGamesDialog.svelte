<script lang="ts">
	import { untrack } from 'svelte';
	import { createQuery } from '@tanstack/svelte-query';
	import Plus from '~icons/ph/plus-bold';
	import Trash2 from '~icons/ph/trash-fill';
	import Upload from '~icons/ph/upload-simple-bold';
	import X from '~icons/ph/x-bold';
	import LoadingRegion from '$lib/components/LoadingRegion.svelte';
	import GameCover from '$lib/components/GameCover.svelte';
	import Modal from '$lib/components/Modal.svelte';
	import SearchField from '$lib/components/SearchField.svelte';
	import { api, unwrap } from '$lib/api-client';
	import * as m from '$lib/paraglide/messages.js';
	import { sessionStore } from '$lib/stores/session.svelte';
	import { tagNames } from '$lib/tag-labels';
	import type { ImportedGame } from '$lib/types';

	let { open = $bindable(false) }: { open: boolean } = $props();

	let query = $state('');
	let debouncedTerm = $state('');
	let selected = $state<ImportedGame[]>([]);

	$effect(() => {
		if (!open) return;
		selected = untrack(() => sessionStore.importedGames.map((g) => ({ ...g })));
		query = '';
		debouncedTerm = '';
	});

	$effect(() => {
		const term = query.trim();
		if (term.length < 2) {
			debouncedTerm = '';
			return;
		}
		const timer = setTimeout(() => {
			debouncedTerm = term;
		}, 300);
		return () => clearTimeout(timer);
	});

	const searchQuery = createQuery(() => ({
		queryKey: ['steam', 'search', debouncedTerm],
		queryFn: () => unwrap(api.steam.search.$get({ query: { term: debouncedTerm, limit: '8' } })),
		enabled: open && debouncedTerm.length >= 2
	}));

	let results = $derived(debouncedTerm.length >= 2 ? (searchQuery.data?.results ?? []) : []);
	let searching = $derived(
		(query.trim().length >= 2 && debouncedTerm !== query.trim()) ||
			(debouncedTerm.length >= 2 && searchQuery.isFetching)
	);
	let searchError = $derived(
		searchQuery.error instanceof Error
			? searchQuery.error.message
			: searchQuery.isError
				? m.import_search_failed()
				: null
	);

	function isSelected(title: string, appId?: number | null): boolean {
		const key = title.trim().toLowerCase();
		return selected.some(
			(g) => (appId != null && g.appId === appId) || g.title.trim().toLowerCase() === key
		);
	}

	function addGame(game: ImportedGame) {
		if (isSelected(game.title, game.appId)) return;
		selected = [...selected, game];
	}

	function addCustomGame() {
		const title = query.trim();
		if (!title) return;
		addGame({ title, appId: null, imageUrl: null, tags: [] });
		query = '';
		debouncedTerm = '';
	}

	function removeGame(index: number) {
		selected = selected.filter((_, i) => i !== index);
	}

	function saveAndClose() {
		sessionStore.setImportedGames(selected);
		open = false;
	}
</script>

<Modal
	bind:open
	maxWidthClass="max-w-2xl"
	headerStyle="banner"
	title={m.import_title()}
	subtitle={m.import_subtitle()}
>
	{#snippet icon()}
		<div
			class="flex h-12 w-12 items-center justify-center rounded-xl bg-tertiary/60 text-secondary"
		>
			<Upload class="h-6 w-6" />
		</div>
	{/snippet}

	<div class="space-y-5 p-6">
		<SearchField
			bind:value={query}
			label={m.import_search_placeholder()}
			placeholder={m.import_search_placeholder()}
			loading={searching}
			clearable
			onkeydown={(e) => {
				if (e.key === 'Enter' && query.trim() && results.length === 0 && !searching) {
					e.preventDefault();
					addCustomGame();
				}
			}}
		/>

		{#if query.trim().length >= 2}
			<div class="space-y-2">
				{#if searchError}
					<p class="text-xs text-red-400">{searchError}</p>
				{/if}

				{#if results.length > 0}
					<ul class="max-h-56 space-y-1.5 overflow-y-auto pr-1">
						{#each results as item (item.appId)}
							{@const alreadyAdded = isSelected(item.name, item.appId)}
							<li>
								<button
									type="button"
									disabled={alreadyAdded}
									onclick={() =>
										addGame({
											title: item.name,
											appId: item.appId,
											imageUrl: item.imageUrl,
											tags: item.tags
										})}
									class="flex w-full cursor-pointer items-center justify-between gap-3 rounded-xl border border-border/70 bg-background/40 p-2 text-left transition-colors hover:border-primary/50 hover:bg-primary/10 disabled:cursor-default disabled:opacity-55"
								>
									<div class="flex min-w-0 items-center gap-3">
										<img
											src={item.imageUrl}
											alt={item.name}
											class="h-10 w-20 shrink-0 rounded-md object-cover"
											loading="lazy"
										/>
										<div class="min-w-0">
											<p class="truncate text-sm font-medium">{item.name}</p>
											{#if item.tags.length > 0}
												<p class="truncate text-[11px] text-muted-foreground">
													{tagNames(item.tags, 2).join(' • ')}
												</p>
											{/if}
										</div>
									</div>
									<span
										class="shrink-0 rounded-full px-2.5 py-1 text-xs font-medium {alreadyAdded
											? 'bg-emerald-500/20 text-emerald-300'
											: 'bg-primary/20 text-primary'}"
									>
										{alreadyAdded ? m.import_added() : m.import_add()}
									</span>
								</button>
							</li>
						{/each}
					</ul>
				{:else if searching}
					<LoadingRegion label={m.common_loading()} class="flex flex-col gap-1.5">
						{#each ['w-40', 'w-56', 'w-32'] as width, index (width)}
							<div
								class="flex items-center gap-3 rounded-xl border border-border/50 bg-background/40 p-2"
								style:--i={index}
							>
								<span class="skeleton h-10 w-20 shrink-0 rounded-md"></span>
								<span class="skeleton h-4 {width}"></span>
							</div>
						{/each}
					</LoadingRegion>
				{:else}
					<p class="text-xs text-muted-foreground">
						{m.import_no_matches({ query: query.trim() })}
					</p>
				{/if}

				{#if !isSelected(query.trim())}
					<button
						type="button"
						onclick={addCustomGame}
						class="flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-dashed border-border px-3 py-2 text-xs font-medium text-muted-foreground transition-colors hover:border-primary hover:text-foreground"
					>
						<Plus class="h-3.5 w-3.5" />
						{m.import_add_custom({ query: query.trim() })}
					</button>
				{/if}
			</div>
		{/if}

		<div class="space-y-2">
			<div class="flex items-center justify-between">
				<h3 class="text-xs font-semibold tracking-wider text-muted-foreground uppercase">
					{m.import_selected_heading({ count: selected.length })}
				</h3>
				{#if selected.length > 0}
					<button
						type="button"
						onclick={() => (selected = [])}
						class="inline-flex cursor-pointer items-center gap-1 text-xs text-muted-foreground transition-colors hover:text-red-400"
					>
						<Trash2 class="h-3.5 w-3.5" />
						{m.import_clear_all()}
					</button>
				{/if}
			</div>

			{#if selected.length === 0}
				<div
					class="rounded-xl border border-dashed border-border bg-background/30 py-6 text-center text-xs text-muted-foreground"
				>
					{m.import_empty()}
				</div>
			{:else}
				<div class="grid max-h-56 grid-cols-1 gap-2 overflow-y-auto pr-1 sm:grid-cols-2">
					{#each selected as game, index (`${game.appId ?? game.title}-${index}`)}
						<div
							class="flex items-center justify-between gap-2 rounded-xl border border-border bg-background/50 p-2"
						>
							<div class="flex min-w-0 items-center gap-2.5">
								<div class="h-10 w-16 shrink-0 overflow-hidden rounded-md">
									<GameCover url={game.imageUrl} alt={game.title} width={64} iconClass="h-4 w-4" />
								</div>
								<div class="min-w-0">
									<p class="truncate text-xs font-medium">{game.title}</p>
									{#if game.tags && game.tags.length > 0}
										<div class="mt-1 flex flex-wrap gap-1">
											{#each tagNames(game.tags, 1).slice(0, 2) as tag (tag)}
												<span class="rounded bg-primary/15 px-1.5 py-0.5 text-[10px] text-primary">
													{tag}
												</span>
											{/each}
										</div>
									{:else if !game.appId}
										<span class="text-[10px] text-muted-foreground">{m.import_custom_title()}</span>
									{/if}
								</div>
							</div>
							<button
								type="button"
								onclick={() => removeGame(index)}
								aria-label={m.import_remove_aria({ title: game.title })}
								class="shrink-0 cursor-pointer rounded-full p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-red-400"
							>
								<X class="h-3.5 w-3.5" />
							</button>
						</div>
					{/each}
				</div>
			{/if}
		</div>

		<div class="flex justify-end gap-2 border-t border-border pt-4">
			<button
				type="button"
				onclick={() => (open = false)}
				class="cursor-pointer rounded-lg border border-border px-4 py-2 text-sm font-medium transition-colors hover:bg-muted"
			>
				{m.common_cancel()}
			</button>
			<button
				type="button"
				onclick={saveAndClose}
				class="cursor-pointer rounded-lg bg-primary px-5 py-2 text-sm font-semibold text-primary-foreground transition-opacity hover:opacity-90"
			>
				{m.common_save_count({ count: selected.length })}
			</button>
		</div>
	</div>
</Modal>
