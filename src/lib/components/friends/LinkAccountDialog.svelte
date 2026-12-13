<script lang="ts">
	import { Search } from '@lucide/svelte';
	import Modal from '$lib/components/Modal.svelte';
	import FriendAvatar from '$lib/components/friends/FriendAvatar.svelte';
	import { PLATFORM_ICONS } from '$lib/components/lobby/PartyCarousel.svelte';
	import { normalizeGameName } from '$lib/domain/matching';
	import { getProfileDisplayName, matchingStore } from '$lib/stores/matching.svelte';
	import type { FriendProfile } from '$lib/types';

	let {
		profile = $bindable(null)
	}: {
		/** The friend to link; the dialog is open while this is set. */
		profile: FriendProfile | null;
	} = $props();

	let open = $state(false);
	let query = $state('');

	$effect(() => {
		open = profile !== null;
		if (profile) query = '';
	});

	let name = $derived(profile ? getProfileDisplayName(profile) : '');
	let otherPlatform = $derived(
		profile?.identities[0]?.platform === 'steam' ? ('epic' as const) : ('steam' as const)
	);

	/** Friends with only an account on the other store; similar names come first. */
	let candidates = $derived.by(() => {
		if (!profile) return [];
		const own = normalizeGameName(name);
		const q = query.trim().toLowerCase();
		const similar = (candidate: FriendProfile) => {
			const other = normalizeGameName(getProfileDisplayName(candidate));
			return own.length >= 3 && other.length >= 3 && (own.includes(other) || other.includes(own));
		};
		return matchingStore.friends
			.filter(
				(candidate) =>
					candidate.identities.length === 1 &&
					candidate.identities[0].platform === otherPlatform &&
					(!q || getProfileDisplayName(candidate).toLowerCase().includes(q))
			)
			.sort((a, b) => Number(similar(b)) - Number(similar(a)));
	});

	function close() {
		profile = null;
	}

	function link(candidate: FriendProfile) {
		if (!profile) return;
		if (matchingStore.mergeFriends(candidate.profileId, profile.profileId)) close();
	}
</script>

<Modal bind:open onClose={close} maxWidthClass="max-w-md">
	<div class="flex max-h-[80vh] flex-col gap-4 p-5 sm:p-6">
		<h2 class="pr-8 text-lg font-semibold">
			Link {PLATFORM_ICONS[otherPlatform].alt} account for {name}
		</h2>

		<label class="relative flex">
			<span class="sr-only">Search {PLATFORM_ICONS[otherPlatform].alt} friends</span>
			<Search
				class="pointer-events-none absolute top-1/2 left-4 h-4 w-4 -translate-y-1/2 text-muted-foreground"
			/>
			<!-- svelte-ignore a11y_autofocus -->
			<input
				type="search"
				bind:value={query}
				autofocus
				placeholder="Search by name"
				class="h-11 flex-1 rounded-full bg-background/70 pr-4 pl-10 text-sm text-foreground shadow-inset-well placeholder:text-muted-foreground focus:ring-2 focus:ring-ring/50 focus:outline-none"
			/>
		</label>

		<ul class="-mx-2 flex min-h-0 flex-col gap-0.5 overflow-y-auto px-2">
			{#each candidates as candidate (candidate.profileId)}
				<li>
					<button
						type="button"
						onclick={() => link(candidate)}
						class="flex w-full cursor-pointer items-center gap-3 rounded-2xl py-2 pr-3 pl-2 text-left transition-colors hover:bg-foreground/5 active:bg-foreground/10"
					>
						<FriendAvatar profile={candidate} />
						<span class="truncate text-[15px] font-medium">{getProfileDisplayName(candidate)}</span>
					</button>
				</li>
			{:else}
				<li class="py-8 text-center text-[13px] text-muted-foreground">
					{query ? 'No friends match that name.' : `No ${PLATFORM_ICONS[otherPlatform].alt} friends left to link.`}
				</li>
			{/each}
		</ul>
	</div>
</Modal>
