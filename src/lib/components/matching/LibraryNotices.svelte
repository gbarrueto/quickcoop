<script lang="ts">
	import { AlertTriangle, EyeOff, Info, Loader2, RefreshCw, X } from '@lucide/svelte';
	import TimedNotice from '$lib/components/TimedNotice.svelte';
	import { friendsStore } from '$lib/stores/friends.svelte';
	import { gameVisibilityStore } from '$lib/stores/game-visibility.svelte';
	import { libraryStore } from '$lib/stores/library.svelte';
</script>

<div class="flex flex-col gap-2 px-4 pt-3 sm:px-5 empty:hidden">
	{#if gameVisibilityStore.lastHidden}
		{@const hidden = gameVisibilityStore.lastHidden}
		{#key hidden.matchKey}
			<TimedNotice
				onexpire={() => (gameVisibilityStore.lastHidden = null)}
				class="flex items-center justify-between gap-2 rounded-xl border border-border/70 bg-background/60 px-3.5 py-2 text-xs text-foreground"
			>
				<span class="flex min-w-0 items-center gap-2">
					<EyeOff class="h-4 w-4 shrink-0 text-muted-foreground" />
					Game hidden.
				</span>
				<span class="flex shrink-0 items-center gap-1">
					<button
						type="button"
						onclick={() => gameVisibilityStore.show(hidden.matchKey)}
						class="pill-btn is-sm"
					>
						Undo
					</button>
					<button
						type="button"
						onclick={() => (gameVisibilityStore.lastHidden = null)}
						aria-label="Dismiss"
						class="pill-btn is-icon size-[2.125rem]"
					>
						<X class="h-3.5 w-3.5" />
					</button>
				</span>
			</TimedNotice>
		{/key}
	{:else if gameVisibilityStore.error}
		<div
			role="alert"
			class="flex items-center gap-2 rounded-xl border border-destructive/40 bg-destructive/15 px-3.5 py-2 text-xs text-red-200"
		>
			<AlertTriangle class="h-4 w-4 shrink-0" />
			<span>{gameVisibilityStore.error}</span>
		</div>
	{/if}

	{#if libraryStore.indexingNotice}
		{@const notice = libraryStore.indexingNotice}
		<div
			role="status"
			aria-live="polite"
			class="flex items-start gap-2.5 rounded-xl border border-primary/40 bg-primary/10 px-3.5 py-2.5 text-xs text-foreground"
		>
			<Loader2 class="mt-0.5 h-4 w-4 shrink-0 animate-spin text-secondary" />
			<div>
				<p class="font-medium text-foreground">
					Some of your games aren't in our catalog yet
				</p>
				<p class="mt-0.5 text-muted-foreground">
					{#if notice.batchSize < notice.newGames}
						Fetching details for {notice.batchSize} of {notice.newGames} new titles — this first load
						can take a few extra seconds. Next time will be faster.
					{:else}
						Fetching details for {notice.newGames} new titles — this first load can take a few extra
						seconds. Next time will be faster.
					{/if}
				</p>
			</div>
		</div>
	{/if}

	{#if libraryStore.ownSteamPrivate}
		<div
			class="flex items-start gap-2.5 rounded-xl border border-amber-400/40 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-200"
		>
			<AlertTriangle class="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
			<div>
				<p class="font-medium text-amber-100">Your Steam game library is set to Private</p>
				<p class="mt-0.5 text-amber-200/85">
					To match Steam games, open
					<strong class="font-semibold">Steam Profile &rarr; Edit Profile &rarr; Privacy Settings</strong>
					and set <strong class="font-semibold">Game details</strong> to
					<strong class="font-semibold">Public</strong>, then refresh.
				</p>
			</div>
		</div>
	{/if}

	{#if libraryStore.loadError}
		<div
			class="flex items-center justify-between gap-2 rounded-xl border border-destructive/40 bg-destructive/15 px-3.5 py-2 text-xs text-red-200"
		>
			<div class="flex items-center gap-2">
				<AlertTriangle class="h-4 w-4 shrink-0" />
				<span>{libraryStore.loadError}</span>
			</div>
			<button
				type="button"
				onclick={() => libraryStore.loadAll(true)}
				class="inline-flex shrink-0 items-center gap-1 rounded-md border border-red-300/30 bg-red-500/20 px-2 py-1 text-[11px] font-medium hover:bg-red-500/30"
			>
				<RefreshCw class="h-3 w-3" />
				Retry
			</button>
		</div>
	{/if}

	{#if friendsStore.selectedFriendNotices.length > 0}
		<div
			class="flex items-start gap-2.5 rounded-xl border border-sky-400/35 bg-sky-500/10 px-3.5 py-2 text-xs text-sky-100"
		>
			<Info class="mt-0.5 h-4 w-4 shrink-0 text-sky-300" />
			<div class="space-y-0.5">
				{#each friendsStore.selectedFriendNotices as notice (`${notice.profileId}-${notice.message}`)}
					<p>
						<span class="font-semibold">{notice.name}:</span>
						{notice.message}
					</p>
				{/each}
			</div>
		</div>
	{/if}
</div>
