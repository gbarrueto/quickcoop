<script lang="ts" module>
	import type { LibrarySource } from '$lib/domain/matching';

	export type PartyPlatform = 'steam' | 'epic' | 'xbox' | 'import';

	export type PartyMember = {
		id: string;
		name: string;
		initials: string;
		avatarUrl: string | null;
		platforms: PartyPlatform[];
		counts: Partial<Record<LibrarySource, number>>;
		status: 'ready' | 'loading' | 'private' | 'unlinked';
		removable: boolean;
	};

	export const SOURCE_META: Record<LibrarySource, { label: string; color: string }> = {
		steam: { label: 'Steam', color: 'oklch(62% 0.13 255)' },
		epic: { label: 'Epic', color: 'oklch(88% 0.01 270)' },
		gamepass: { label: 'Game Pass', color: 'var(--secondary)' },
		import: { label: 'Imported list', color: 'var(--quaternary)' }
	};

	export const PLATFORM_ICONS: Record<Exclude<PartyPlatform, 'import'>, { src: string; alt: string }> =
		{
			steam: { src: '/steam-svgrepo-com.svg', alt: 'Steam' },
			epic: { src: '/epic-games-svgrepo-com.svg', alt: 'Epic Games' },
			xbox: { src: '/xbox-fill-svgrepo-com.svg', alt: 'Game Pass' }
		};
</script>

<script lang="ts">
	import { untrack } from 'svelte';
	import { ChevronLeft, ChevronRight, List, Loader2, Lock, UserPlus } from '@lucide/svelte';
	import { hashIdFromString } from '$lib/domain/matching';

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
	let brokenAvatars = $state<Record<string, boolean>>({});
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

	function memberStyle(index: number): string {
		const offset = offsetOf(index);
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

	function avatarFill(member: PartyMember): string {
		if (member.status === 'private') return 'var(--muted)';
		if (member.id === 'self') return 'var(--primary)';
		return `oklch(44% 0.13 ${hashIdFromString(member.id) % 360})`;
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
	aria-label="Players in your party"
>
	{#each members as member, index (member.id)}
		{@const isFocus = offsetOf(index) === 0}
		<div
			class="member absolute top-0 left-1/2 -ml-27.5 flex w-55 flex-col items-center gap-2.5"
			style={memberStyle(index)}
			inert={Math.abs(offsetOf(index)) > 2}
		>
			<button
				type="button"
				onclick={() => (focus = index)}
				aria-label={`Show ${member.name}`}
				aria-current={isFocus}
				class="avatar flex h-30 w-30 cursor-pointer items-center justify-center overflow-hidden rounded-full text-4xl font-semibold {member.status ===
				'private'
					? 'text-muted-foreground'
					: 'text-white'} {isFocus ? 'is-focus' : ''}"
				style="background: {avatarFill(member)}"
			>
				{#if member.avatarUrl && !brokenAvatars[member.id]}
					<img
						src={member.avatarUrl}
						alt=""
						class="h-full w-full object-cover"
						onerror={() => (brokenAvatars = { ...brokenAvatars, [member.id]: true })}
					/>
				{:else}
					{member.initials}
				{/if}
			</button>

			<span class="mt-1.5 max-w-full truncate text-xl font-semibold">{member.name}</span>

			<span class="flex min-h-4 items-center justify-center gap-2">
				{#each member.platforms as platform (platform)}
					{#if platform === 'import'}
						<List class="h-4 w-4 text-foreground/80" aria-label="Imported list" />
					{:else}
						<img
							src={PLATFORM_ICONS[platform].src}
							alt={PLATFORM_ICONS[platform].alt}
							title={PLATFORM_ICONS[platform].alt}
							class="h-4 w-4 opacity-85 invert"
						/>
					{/if}
				{/each}
			</span>

			{#if member.status === 'loading'}
				<Loader2 class="h-4 w-4 animate-spin text-foreground/60 motion-reduce:animate-none" aria-label="Loading library" />
			{:else if member.status === 'private'}
				<span class="inline-flex items-center gap-1.5 text-[13px] text-amber-200">
					<Lock class="h-3 w-3" />Private profile
				</span>
			{:else if member.status === 'unlinked'}
				<span class="inline-flex items-center gap-1.5 text-[13px] text-amber-200">
					<UserPlus class="h-3 w-3" />Not on QuickCoop
				</span>
			{:else}
				<span aria-hidden="true" class="flex h-2 w-37.5 gap-0.5 overflow-hidden rounded bg-foreground/10">
					{#each segments(member) as segment (segment.source)}
						<span
							class="h-full"
							style="width: {segment.width}%; background: {SOURCE_META[segment.source].color}"
						></span>
					{/each}
				</span>
			{/if}

			{#if isFocus && member.removable}
				<button
					type="button"
					onclick={() => onRemove(member.id)}
					class="h-8.5 cursor-pointer rounded-full px-3.5 text-[13px] whitespace-nowrap text-foreground/75 transition-colors hover:bg-foreground/10 hover:text-foreground active:bg-foreground/15"
				>
					Remove
				</button>
			{/if}
		</div>
	{/each}

	{#if count > 1}
		<button
			type="button"
			onclick={() => spin(-1)}
			aria-label="Previous player"
			class="spin-btn absolute top-9.5 left-0 z-20 flex h-11 w-11 cursor-pointer items-center justify-center rounded-full"
		>
			<ChevronLeft class="h-4.5 w-4.5" />
		</button>
		<button
			type="button"
			onclick={() => spin(1)}
			aria-label="Next player"
			class="spin-btn absolute top-9.5 right-0 z-20 flex h-11 w-11 cursor-pointer items-center justify-center rounded-full"
		>
			<ChevronRight class="h-4.5 w-4.5" />
		</button>
	{/if}
</div>

<style>
	.member {
		transform-origin: 50% 60px;
		transition:
			transform 0.6s cubic-bezier(0.2, 0.8, 0.2, 1),
			opacity 0.5s,
			filter 0.5s;
	}

	.avatar {
		box-shadow: var(--avatar-shadow);
	}

	.avatar:active {
		filter: brightness(0.92);
	}

	.avatar.is-focus {
		box-shadow:
			var(--avatar-shadow),
			0 0 0 4px var(--background),
			0 0 0 6px color-mix(in oklch, var(--secondary) 70%, transparent);
	}

	.spin-btn {
		background: var(--surface-raised);
		color: color-mix(in oklch, var(--foreground) 88%, transparent);
		transition: background 0.2s;
	}

	.spin-btn:hover {
		background: color-mix(in oklch, var(--border) 85%, transparent);
	}

	.spin-btn:active {
		background: var(--border);
	}

	@media (prefers-reduced-motion: reduce) {
		.member {
			transition: none;
		}
	}
</style>
