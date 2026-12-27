<script lang="ts" module>
	import type { LibrarySource } from '$lib/domain/matching';
	import type { Platform } from '$lib/types';

	export type PartyMember = {
		id: string;
		name: string;
		initials: string;
		avatarUrl: string | null;
		platforms: Platform[];
		counts: Partial<Record<LibrarySource, number>>;
		status: 'ready' | 'loading' | 'private' | 'unlinked';
		removable: boolean;
	};
</script>

<script lang="ts">
	import { untrack } from 'svelte';
	import ChevronLeft from '@lucide/svelte/icons/chevron-left';
	import ChevronRight from '@lucide/svelte/icons/chevron-right';
	import List from '@lucide/svelte/icons/list';
	import Lock from '@lucide/svelte/icons/lock';
	import UserPlus from '@lucide/svelte/icons/user-plus';
	import LoadingRegion from '$lib/components/LoadingRegion.svelte';
	import Avatar from '$lib/components/Avatar.svelte';
	import * as m from '$lib/paraglide/messages.js';
	import { SOURCE_META, STORES } from '$lib/platforms';

	let {
		members,
		sharedTotal,
		onRemove
	}: {
		members: PartyMember[];
		sharedTotal: number;
		onRemove: (id: string) => void;
	} = $props();

	// Offset from the focused member (0) to the edges of the visible ring (±2).
	const X = [0, 210, 345];
	const SCALE = [1, 0.7, 0.5];
	const OPACITY = [1, 0.55, 0.22];
	const ROTATE = [0, 26, 36];
	const BLUR = [0, 0, 1.5];

	let focus = $state(0);
	let knownIds: string[] = [];
	let lastWheelAt = 0;

	let count = $derived(members.length);

	// Focus a member as soon as they join; keep the focus in range when someone leaves.
	$effect(() => {
		const ids = members.map((member) => member.id);
		untrack(() => {
			const joined = ids.findIndex((id) => !knownIds.includes(id));
			if (knownIds.length > 0 && joined !== -1) {
				focus = joined;
			} else if (focus >= ids.length) {
				focus = Math.max(0, ids.length - 1);
			}
		});
		knownIds = ids;
	});

	function offsetOf(index: number): number {
		let offset = (index - focus + count) % count;
		if (offset > count / 2) offset -= count;
		return offset;
	}

	function memberStyle(offset: number): string {
		const distance = Math.min(Math.abs(offset), 2);
		const side = Math.sign(offset);
		const visible = Math.abs(offset) <= 2;
		return [
			`transform: translateX(${side * X[distance]}px) scale(${SCALE[distance]}) rotateY(${-side * ROTATE[distance]}deg)`,
			`opacity: ${visible ? OPACITY[distance] : 0}`,
			`filter: blur(${BLUR[distance]}px)`,
			`z-index: ${10 - distance}`,
			`pointer-events: ${visible ? 'auto' : 'none'}`
		].join('; ');
	}

	function avatarFill(member: PartyMember): string | undefined {
		if (member.status === 'private') return 'var(--color-muted)';
		if (member.id === 'self') return 'var(--color-primary)';
		return undefined;
	}

	function spin(step: number) {
		if (count < 2) return;
		focus = (focus + step + count) % count;
	}

	function handleWheel(event: WheelEvent) {
		const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
		const now = Date.now();
		if (count < 2 || Math.abs(delta) < 8 || now - lastWheelAt < 380) return;
		lastWheelAt = now;
		spin(delta > 0 ? 1 : -1);
	}

	function segments(member: PartyMember): Array<{ source: LibrarySource; width: number }> {
		if (sharedTotal === 0) return [];
		return (Object.keys(SOURCE_META) as LibrarySource[])
			.filter((source) => (member.counts[source] ?? 0) > 0)
			.map((source) => ({ source, width: ((member.counts[source] ?? 0) / sharedTotal) * 100 }));
	}
</script>

<div
	class="relative h-75 w-full max-w-215 perspective-[1100px]"
	onwheel={handleWheel}
	role="group"
	aria-roledescription="carousel"
	aria-label={m.party_carousel_aria()}
>
	{#each members as member, index (member.id)}
		{@const offset = offsetOf(index)}
		{@const isFocus = offset === 0}
		<div
			class="absolute top-0 left-1/2 -ml-27.5 flex w-55 origin-[50%_60px] flex-col items-center gap-2.5 [transition:transform_0.6s_cubic-bezier(0.2,0.8,0.2,1),opacity_0.5s,filter_0.5s] motion-reduce:transition-none"
			style={memberStyle(offset)}
			inert={Math.abs(offset) > 2}
		>
			<button
				type="button"
				onclick={() => (focus = index)}
				aria-label={m.party_show_member_aria({ name: member.name })}
				aria-current={isFocus}
				class="h-30 w-30 cursor-pointer rounded-full active:brightness-92 [&>span]:shadow-[inset_0_2px_0_oklch(97%_0.01_268/0.22),inset_0_-14px_28px_oklch(10%_0.03_270/0.28),0_10px_22px_oklch(8%_0.03_270/0.32)] {isFocus
					? 'ring-2 ring-secondary/70 ring-offset-4 ring-offset-background'
					: ''}"
			>
				<Avatar
					seed={member.id}
					initials={member.initials}
					url={member.avatarUrl}
					background={avatarFill(member)}
					class="h-full w-full text-4xl {member.status === 'private'
						? 'text-muted-foreground'
						: 'text-white'}"
				/>
			</button>

			<span class="mt-1.5 max-w-full truncate text-xl font-semibold">{member.name}</span>

			<span class="flex min-h-4 items-center justify-center gap-2">
				{#each member.platforms as platform (platform)}
					{#if platform === 'import'}
						<List class="h-4 w-4 text-foreground/80" aria-label={m.source_import()} />
					{:else}
						<img
							src={STORES[platform].icon}
							alt={STORES[platform].name}
							title={STORES[platform].name}
							class="h-4 w-4 opacity-85 invert"
						/>
					{/if}
				{/each}
			</span>

			{#if member.status === 'loading'}
				<LoadingRegion label={m.party_loading_library_aria()}>
					<span class="skeleton h-2 w-37.5 rounded"></span>
				</LoadingRegion>
			{:else if member.status === 'private' || member.status === 'unlinked'}
				{@const StatusIcon = member.status === 'private' ? Lock : UserPlus}
				<span class="inline-flex items-center gap-1.5 text-[13px] text-amber-200">
					<StatusIcon class="h-3 w-3" />
					{member.status === 'private' ? m.friends_status_private() : m.friends_status_unlinked()}
				</span>
			{:else}
				<span aria-hidden="true" class="flex h-2 w-37.5 gap-0.5 overflow-hidden rounded bg-foreground/10">
					{#each segments(member) as segment (segment.source)}
						<span
							class="reveal-bar h-full"
							style="width: {segment.width}%; background: {SOURCE_META[segment.source].color}"
						></span>
					{/each}
				</span>
			{/if}

			{#if isFocus && member.removable}
				<button
					type="button"
					onclick={() => onRemove(member.id)}
					class="pill-btn is-sm is-ghost text-foreground/75 hover:text-foreground"
				>
					{m.common_remove()}
				</button>
			{/if}
		</div>
	{/each}

	{#if count > 1}
		{#each [{ step: -1, label: m.party_prev_aria(), side: 'left-0', Icon: ChevronLeft }, { step: 1, label: m.party_next_aria(), side: 'right-0', Icon: ChevronRight }] as btn (btn.step)}
			<button
				type="button"
				onclick={() => spin(btn.step)}
				aria-label={btn.label}
				class="absolute top-9.5 {btn.side} z-20 flex h-11 w-11 cursor-pointer items-center justify-center rounded-full bg-surface-raised text-foreground/88 transition-colors duration-200 hover:bg-border/85 active:bg-border"
			>
				<btn.Icon class="h-4.5 w-4.5" />
			</button>
		{/each}
	{/if}
</div>
