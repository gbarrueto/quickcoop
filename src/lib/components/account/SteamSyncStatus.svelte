<script lang="ts">
	import Gamepad2 from '@lucide/svelte/icons/gamepad-2';
	import RefreshCw from '@lucide/svelte/icons/refresh-cw';
	import Users from '@lucide/svelte/icons/users';
	import { formatDateTime, formatDayMonth, formatGameCount } from '$lib/format';
	import * as m from '$lib/paraglide/messages.js';

	let {
		status,
		hidden
	}: {
		/** What the last read saw; `friends` is null when it did not include them. */
		status: { games: number; friends: number | null; at: number } | null;
		/** Steam hides the library and no read is saved. */
		hidden: boolean;
	} = $props();
</script>

{#snippet stat(icon: typeof Gamepad2, value: string, label: string, title: string)}
	{@const Icon = icon}
	<div class="flex min-w-0 flex-col items-center gap-1 px-2 text-center" {title}>
		<Icon class="h-4 w-4 text-secondary" aria-hidden="true" />
		<span class="text-2xl leading-none font-semibold tracking-tight whitespace-nowrap tabular-nums">{value}</span>
		<span class="text-xs text-muted-foreground">{label}</span>
	</div>
{/snippet}

{#if status}
	<div
		class="grid auto-cols-fr grid-flow-col divide-x divide-border/60 rounded-2xl bg-background/50 py-4 shadow-inset-well"
	>
		{@render stat(
			Gamepad2,
			String(status.games),
			status.games === 1 ? m.access_stat_game() : m.access_stat_games(),
			formatGameCount(status.games)
		)}
		{#if status.friends !== null}
			{@render stat(
				Users,
				String(status.friends),
				status.friends === 1 ? m.access_stat_friend() : m.access_stat_friends(),
				status.friends === 1
					? m.library_friend_one()
					: m.library_friend_many({ count: status.friends })
			)}
		{/if}
		{@render stat(
			RefreshCw,
			formatDayMonth(status.at),
			m.access_stat_synced(),
			m.access_status_synced({ date: formatDateTime(status.at) })
		)}
	</div>
{:else if hidden}
	<p class="rounded-2xl bg-background/50 px-4 py-3 text-sm shadow-inset-well text-[oklch(85%_0.12_80)]">
		{m.account_steam_hidden()}
	</p>
{/if}
