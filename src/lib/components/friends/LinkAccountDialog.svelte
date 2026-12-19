<script lang="ts">
	import { Check } from '@lucide/svelte';
	import Modal from '$lib/components/Modal.svelte';
	import SearchField from '$lib/components/SearchField.svelte';
	import FriendIdentity from './FriendIdentity.svelte';
	import { isAccountStore, STORES } from '$lib/platforms';
	import { identityKey, isLocalIdentity, isSimilarName, profileOwner } from '$lib/domain/matching';
	import { getProfileDisplayName } from '$lib/domain/friends';
	import * as m from '$lib/paraglide/messages.js';
	import { friendsStore } from '$lib/stores/friends.svelte';
	import type { FriendProfile, IdentityRef } from '$lib/types';

	let {
		accountKey = $bindable(null)
	}: {
		/**
		 * One account of the friend whose accounts are shown; the dialog is open while this is set.
		 * An account, not the row id, because a friend's id changes as accounts load or get linked.
		 */
		accountKey: string | null;
	} = $props();

	let open = $state(false);
	let query = $state('');
	let picked = $state<string[]>([]);
	let searchInput = $state<HTMLInputElement | null>(null);

	$effect(() => {
		open = accountKey !== null;
	});

	// Start clean each time the dialog opens.
	$effect(() => {
		if (!open) {
			query = '';
			picked = [];
		}
	});

	// The dialog mounts after page load, where `autofocus` is ignored.
	$effect(() => {
		if (open) searchInput?.focus();
	});

	let profile = $derived(
		friendsStore.friends.find((f) => f.identities.some((id) => identityKey(id) === accountKey)) ??
			null
	);
	let name = $derived(profile ? getProfileDisplayName(profile) : '');
	let owner = $derived(profile ? profileOwner(profile) : null);
	let fixedAccounts = $derived(
		profile ? profile.identities.filter((id) => !isLocalIdentity(profile, id)) : []
	);
	let localAccounts = $derived(
		profile ? profile.identities.filter((id) => isLocalIdentity(profile, id)) : []
	);

	/** Every other friend that can be the same person; similar names come first. */
	let candidates = $derived.by(() => {
		if (!profile) return [];
		const q = query.trim().toLowerCase();
		return friendsStore.friends
			.filter((candidate) => {
				if (candidate.profileId === profile.profileId) return false;
				const candidateOwner = profileOwner(candidate);
				if (owner && candidateOwner && candidateOwner !== owner) return false;
				return (
					!q ||
					candidate.identities.some((id) => id.displayName.toLowerCase().includes(q))
				);
			})
			.toSorted((a, b) => Number(isSimilarTo(b)) - Number(isSimilarTo(a)));
	});

	function isSimilarTo(candidate: FriendProfile) {
		return isSimilarName(name, getProfileDisplayName(candidate));
	}

	function storeIcon(identity: IdentityRef) {
		if (!isAccountStore(identity.platform)) return null;
		const store = STORES[identity.platform];
		return { src: store.icon, alt: store.name };
	}

	function togglePicked(id: string) {
		picked = picked.includes(id) ? picked.filter((p) => p !== id) : [...picked, id];
	}

	function close() {
		accountKey = null;
	}

	function unlink(target: FriendProfile, identity: IdentityRef) {
		const key = identityKey(identity);
		const stays = target.identities.find((id) => identityKey(id) !== key);
		friendsStore.unlinkAccount(target.profileId, key);
		if (key === accountKey && stays) accountKey = identityKey(stays);
	}

	function link() {
		if (!profile || picked.length === 0) return;
		if (friendsStore.linkAccounts(profile.profileId, picked)) close();
	}
</script>

{#snippet account(identity: IdentityRef, removable: boolean)}
	{@const icon = storeIcon(identity)}
	<li class="flex min-h-11 items-center gap-3 px-1">
		{#if icon}
			<img src={icon.src} alt={icon.alt} title={icon.alt} class="h-4 w-4 shrink-0 invert" />
		{/if}
		<span class="min-w-0 flex-1 truncate text-[15px]">{identity.displayName}</span>
		{#if removable && profile}
			<button
				type="button"
				onclick={() => profile && unlink(profile, identity)}
				class="h-8 cursor-pointer rounded-full px-3 text-[13px] whitespace-nowrap text-foreground/80 transition-colors hover:bg-foreground/10 hover:text-foreground active:bg-foreground/15"
			>
				{m.friends_unlink()}
			</button>
		{/if}
	</li>
{/snippet}

<Modal bind:open onClose={close} maxWidthClass="max-w-md">
	{#if profile}
		<div class="flex max-h-[85vh] flex-col gap-5 p-5 sm:p-6">
			<h2 class="pr-8 text-lg font-semibold">{m.friends_accounts_for({ name })}</h2>

			{#if owner}
				<section aria-labelledby="link-fixed" class="flex flex-col gap-1">
					<h3 id="link-fixed" class="px-1 text-[13px] text-muted-foreground">
						{m.friends_connected_to_qcoop()}
					</h3>
					<ul>
						{#each fixedAccounts as identity (identityKey(identity))}
							{@render account(identity, false)}
						{/each}
					</ul>
				</section>
			{/if}

			{#if localAccounts.length > 0}
				<section aria-labelledby="link-local" class="flex flex-col gap-1">
					<h3 id="link-local" class="px-1 text-[13px] text-muted-foreground">
						{owner ? m.friends_linked_by_you() : m.friends_accounts_heading()}
					</h3>
					<ul>
						{#each localAccounts as identity (identityKey(identity))}
							{@render account(identity, profile.identities.length > 1)}
						{/each}
					</ul>
				</section>
			{/if}

			<section aria-labelledby="link-add" class="flex min-h-0 flex-col gap-3">
				<h3 id="link-add" class="px-1 text-[13px] text-muted-foreground">
					{m.friends_link_more({ name })}
				</h3>
				<SearchField bind:value={query} bind:input={searchInput} label={m.friends_search_label()} />

				<ul class="-mx-2 flex min-h-0 flex-col gap-0.5 overflow-y-auto px-2">
					{#each candidates as candidate (candidate.profileId)}
						{@const isPicked = picked.includes(candidate.profileId)}
						<li>
							<button
								type="button"
								role="checkbox"
								aria-checked={isPicked}
								onclick={() => togglePicked(candidate.profileId)}
								class="flex w-full cursor-pointer items-center gap-3 rounded-2xl py-2 pr-3 pl-2 text-left transition-colors hover:bg-foreground/5 active:bg-foreground/10 {isPicked
									? 'bg-foreground/5'
									: ''}"
							>
								<FriendIdentity profile={candidate} />
								<span
									aria-hidden="true"
									class="flex h-5 w-5 shrink-0 items-center justify-center rounded-full transition-colors {isPicked
										? 'bg-secondary text-background'
										: 'bg-foreground/10 text-transparent'}"
								>
									<Check class="h-3.5 w-3.5" />
								</span>
							</button>
						</li>
					{:else}
						<li class="py-8 text-center text-[13px] text-muted-foreground">
							{query ? m.friends_empty_search() : m.friends_no_other_to_link()}
						</li>
					{/each}
				</ul>
			</section>

			<button
				type="button"
				onclick={link}
				disabled={picked.length === 0}
				class="h-11 shrink-0 cursor-pointer rounded-full bg-secondary px-5 text-[15px] font-semibold text-background transition-[filter] hover:brightness-110 active:brightness-95 disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:brightness-100"
			>
				{picked.length > 1 ? m.friends_link_many({ count: picked.length }) : m.friends_link_one()}
			</button>
		</div>
	{/if}
</Modal>
