<script lang="ts">
	import { untrack } from 'svelte';
	import { Gamepad2, Loader2, Plus, Search, Trash2, Upload, X } from '@lucide/svelte';
	import Modal from '$lib/components/Modal.svelte';
	import { apiClient } from '$lib/api-client';
	import * as m from '$lib/paraglide/messages.js';
	import { sessionStore } from '$lib/stores/session.svelte';
	import type { ImportedGame } from '$lib/types';

	let { open = $bindable(false) }: { open: boolean } = $props();

	let query = $state('');
	let results = $state<Array<{ appId: number; name: string; imageUrl: string; tags: string[] }>>([]);
	let searching = $state(false);
	let searchError = $state<string | null>(null);
	let selected = $state<ImportedGame[]>([]);

	let debounceTimer: ReturnType<typeof setTimeout> | null = null;
	let searchSeq = 0;
	let wasOpen = false;

	$effect(() => {
		const isOpen = open;
		if (isOpen && !wasOpen) {
			selected = untrack(() => sessionStore.importedGames.map((g) => ({ ...g })));
			query = '';
			results = [];
			searchError = null;
		}
		wasOpen = isOpen;
	});

	$effect(() => {
		const term = query.trim();
		if (debounceTimer) clearTimeout(debounceTimer);

		if (term.length < 2) {
			results = [];
			searching = false;
			searchError = null;
			return;
		}

		searching = true;
		searchError = null;
		const reqId = ++searchSeq;

		debounceTimer = setTimeout(async () => {
			try {
				const res = await apiClient.steamSearch(term, 8);
				if (reqId !== searchSeq) return;
				results = res.results;
			} catch (err) {
				if (reqId !== searchSeq) return;
				results = [];
				searchError = err instanceof Error ? err.message : m.import_search_failed();
			} finally {
				if (reqId === searchSeq) searching = false;
			}
		}, 300);

		return () => {
			if (debounceTimer) clearTimeout(debounceTimer);
		};
	});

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
		results = [];
	}

	function removeGame(index: number) {
		selected = selected.filter((_, i) => i !== index);
	}

	function saveAndClose() {
		sessionStore.setImportedGames(selected);
		open = false;
	}
</script>

<Modal bind:open maxWidthClass="max-w-2xl">
	<div class="bg-primary/20 px-6 py-5 text-center">
		<div
			class="mx-auto mb-2 flex h-12 w-12 items-center justify-center rounded-xl bg-tertiary/60 text-secondary"
		>
			<Upload class="h-6 w-6" />
		</div>
		<h2 class="text-lg font-semibold">{m.import_title()}</h2>
		<p class="mt-1 text-xs text-muted-foreground">
			{m.import_subtitle()}
		</p>
	</div>

	<div class="space-y-5 p-6">
		<div class="relative">
			<Search
				class="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-muted-foreground"
			/>
			<input
				type="text"
				bind:value={query}
				placeholder={m.import_search_placeholder()}
				onkeydown={(e) => {
					if (e.key === 'Enter' && query.trim() && results.length === 0 && !searching) {
						e.preventDefault();
						addCustomGame();
					}
				}}
				class="w-full rounded-xl border border-border bg-input py-2.5 pr-9 pl-9 text-sm text-foreground outline-none focus:border-primary focus:ring-2 focus:ring-primary/30"
			/>
			{#if searching}
				<Loader2
					class="absolute top-1/2 right-3 h-4 w-4 -translate-y-1/2 animate-spin text-primary"
				/>
			{:else if query}
				<button
					type="button"
					onclick={() => (query = '')}
					aria-label={m.common_clear_search()}
					class="absolute top-1/2 right-2.5 -translate-y-1/2 cursor-pointer rounded p-0.5 text-muted-foreground hover:text-foreground"
				>
					<X class="h-4 w-4" />
				</button>
			{/if}
		</div>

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
													{item.tags.slice(0, 3).join(' • ')}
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
				{:else if !searching}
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
								{#if game.imageUrl}
									<img
										src={game.imageUrl}
										alt={game.title}
										class="h-10 w-16 shrink-0 rounded-md object-cover"
									/>
								{:else}
									<div
										class="flex h-10 w-16 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground"
									>
										<Gamepad2 class="h-4 w-4" />
									</div>
								{/if}
								<div class="min-w-0">
									<p class="truncate text-xs font-medium">{game.title}</p>
									{#if game.tags && game.tags.length > 0}
										<div class="mt-1 flex flex-wrap gap-1">
											{#each game.tags.slice(0, 2) as tag (tag)}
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
