<script lang="ts">
	import { Download, Plus, Search } from '@lucide/svelte';
	import Avatar from '$lib/components/Avatar.svelte';
	import Modal from '$lib/components/Modal.svelte';
	import SearchField from '$lib/components/SearchField.svelte';
	import type { SteamProfile } from '$lib/api-client';
	import SteamAccessDialog from '$lib/components/account/SteamAccessDialog.svelte';
	import { getInitials } from '$lib/domain/friends';
	import * as m from '$lib/paraglide/messages.js';
	import { getLocale } from '$lib/paraglide/runtime.js';
	import { familyStore } from '$lib/stores/family.svelte';
	import { friendsStore } from '$lib/stores/friends.svelte';
	import { sessionStore } from '$lib/stores/session.svelte';

	let { open = $bindable(false) }: { open: boolean } = $props();

	/** Steam Families hold six accounts. */
	const MAX_MEMBERS = 6;

	/** Reading the family from Steam is the same read as Steam access, in its own dialog. */
	let accessOpen = $state(false);
	let others = $state<SteamProfile[]>([]);
	let query = $state('');
	let looking = $state(false);
	let notice = $state<string | null>(null);
	/** A family read from Steam is shown as Steam reported it until the player edits it by hand. */
	let editingByHand = $state(false);

	// Start from the saved family each time the dialog opens.
	$effect(() => {
		if (!open) return;
		resetMembers();
		query = '';
		notice = null;
		editingByHand = false;
		familyStore.error = null;
	});

	function resetMembers() {
		others = (familyStore.own?.members ?? []).filter(
			(item) => item.steamId !== sessionStore.steamId
		);
	}

	let synced = $derived(familyStore.own?.source === 'steam_sync' && !editingByHand);
	let syncedOn = $derived(
		familyStore.own?.syncedAt
			? new Date(familyStore.own.syncedAt).toLocaleDateString(getLocale(), {
					day: 'numeric',
					month: 'short',
					year: 'numeric'
				})
			: null
	);
	let full = $derived(others.length + 1 >= MAX_MEMBERS);
	let memberIds = $derived(new Set(others.map((item) => item.steamId)));
	let ownMember = $derived(
		sessionStore.steamId
			? (familyStore.own?.members.find((item) => item.steamId === sessionStore.steamId) ?? {
					steamId: sessionStore.steamId,
					name: sessionStore.user?.name ?? m.family_your_account(),
					avatar: null,
					isPrivate: false
				})
			: null
	);

	/** Steam friends that can be added, filtered by name. */
	let steamFriends = $derived.by(() => {
		const q = query.trim().toLowerCase();
		return friendsStore.friends
			.flatMap((profile) => profile.identities.filter((id) => id.platform === 'steam'))
			.filter((id) => !memberIds.has(id.accountId) && id.accountId !== sessionStore.steamId)
			.filter((id) => !q || id.displayName.toLowerCase().includes(q));
	});

	function add(profile: SteamProfile) {
		if (full || memberIds.has(profile.steamId) || profile.steamId === sessionStore.steamId) return;
		others = [...others, profile];
		query = '';
		notice = null;
	}

	function remove(steamId: string) {
		others = others.filter((item) => item.steamId !== steamId);
	}

	/** Looks the search text up on Steam as a profile link, custom URL or SteamID. */
	async function findOnSteam() {
		const value = query.trim();
		if (!value || looking) return;
		looking = true;
		notice = null;
		try {
			const profile = await familyStore.findAccount(value);
			if (!profile) notice = m.family_err_not_found();
			else if (profile.steamId === sessionStore.steamId) notice = m.family_err_own_account();
			else if (memberIds.has(profile.steamId))
				notice = m.family_err_already_member({ name: profile.name });
			else add(profile);
		} catch (err: unknown) {
			notice = err instanceof Error ? err.message : m.family_err_lookup();
		} finally {
			looking = false;
		}
	}

	async function save() {
		if (await familyStore.save(others.map((item) => item.steamId))) open = false;
	}

	async function removeFamily() {
		if (await familyStore.remove()) open = false;
	}

	function openImport() {
		open = false;
		accessOpen = true;
	}
</script>

{#snippet member(profile: SteamProfile, removable: boolean)}
	<li class="flex min-h-11 items-center gap-3 px-1">
		<Avatar
			seed={profile.steamId}
			initials={getInitials(profile.name)}
			url={profile.avatar}
			class="h-8 w-8 text-xs"
		/>
		<span class="flex min-w-0 flex-1 flex-col">
			<span class="truncate text-[15px]">{profile.name}</span>
			{#if profile.isPrivate && !synced}
				<span class="text-[13px] text-amber-200">{m.family_private_lends_nothing()}</span>
			{/if}
		</span>
		{#if profile.steamId === sessionStore.steamId}
			<span class="px-3 text-[13px] text-muted-foreground">{m.common_you()}</span>
		{:else if removable}
			<button
				type="button"
				onclick={() => remove(profile.steamId)}
				class="h-8 cursor-pointer rounded-full px-3 text-[13px] whitespace-nowrap text-foreground/80 transition-colors hover:bg-foreground/10 hover:text-foreground active:bg-foreground/15"
			>
				{m.common_remove()}
			</button>
		{/if}
	</li>
{/snippet}

<Modal bind:open maxWidthClass="max-w-md">
		<div class="flex flex-col gap-5 p-5 sm:p-6">
			<div class="flex flex-col gap-3 pr-8">
				<div class="flex flex-wrap items-center justify-between gap-3">
					<h2 class="text-lg font-semibold">{m.family_title()}</h2>
					<button type="button" onclick={openImport} class="pill-btn is-sm gap-1.5">
						<Download class="h-3.5 w-3.5" />
						{synced ? m.family_update_from_steam() : m.family_import_from_steam()}
					</button>
				</div>
				<p class="text-sm text-muted-foreground">
					{#if synced}
						{@const familyName = familyStore.own?.name ?? m.family_default_name()}
						{syncedOn
							? m.family_synced_desc_dated({ name: familyName, date: syncedOn })
							: m.family_synced_desc({ name: familyName })}
					{:else}
						{m.family_manual_desc()}
					{/if}
				</p>
			</div>

			<section aria-labelledby="family-members" class="flex flex-col gap-1">
				<h3 id="family-members" class="px-1 text-[13px] text-muted-foreground">
					{m.family_members_heading({ count: others.length + 1, max: MAX_MEMBERS })}
				</h3>
				<ul>
					{#if ownMember}
						{@render member(ownMember, false)}
					{/if}
					{#each others as profile (profile.steamId)}
						{@render member(profile, !synced)}
					{/each}
				</ul>
			</section>

			{#if !synced && !full}
				<section aria-label={m.family_add_members_aria()} class="flex shrink-0 flex-col gap-2">
					<SearchField
						bind:value={query}
						label={m.family_search_label()}
						placeholder={m.family_search_placeholder()}
					/>
					<ul class="-mx-2 flex max-h-56 shrink-0 flex-col gap-0.5 overflow-y-auto px-2">
						{#each steamFriends as identity (identity.accountId)}
							<li>
								<button
									type="button"
									onclick={() =>
										add({
											steamId: identity.accountId,
											name: identity.displayName,
											avatar: identity.avatar ?? null,
											isPrivate: identity.isPrivate ?? false
										})}
									class="flex w-full cursor-pointer items-center gap-3 rounded-2xl py-2 pr-3 pl-2 text-left transition-colors hover:bg-foreground/5 active:bg-foreground/10"
								>
									<Avatar
										seed={identity.accountId}
										initials={getInitials(identity.displayName)}
										url={identity.avatar}
										class="h-8 w-8 text-xs"
									/>
									<span class="min-w-0 flex-1 truncate text-[15px]">{identity.displayName}</span>
									<Plus aria-hidden="true" class="h-4 w-4 shrink-0 text-foreground/60" />
								</button>
							</li>
						{/each}
						{#if query.trim()}
							<li>
								<button
									type="button"
									onclick={findOnSteam}
									disabled={looking}
									class="flex w-full cursor-pointer items-center gap-3 rounded-2xl py-2 pr-3 pl-2 text-left transition-colors hover:bg-foreground/5 active:bg-foreground/10 disabled:cursor-wait"
								>
									<span
										class="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-foreground/10"
									>
										<Search class="h-4 w-4 text-foreground/70" />
									</span>
									<span class="min-w-0 flex-1 truncate text-[15px]">
										{looking ? m.family_looking_up() : m.family_find_on_steam({ query: query.trim() })}
									</span>
								</button>
							</li>
						{:else if steamFriends.length === 0}
							<li class="py-6 text-center text-[13px] text-muted-foreground">
								{m.family_no_friends()}
							</li>
						{/if}
					</ul>
				</section>
			{/if}

			{#if familyStore.error}
				<p role="alert" class="px-1 text-[13px] text-red-300">{familyStore.error}</p>
			{:else if notice}
				<p role="status" class="px-1 text-[13px] text-muted-foreground">{notice}</p>
			{:else if full && !synced}
				<p class="px-1 text-[13px] text-muted-foreground">
					{m.family_max_notice({ max: MAX_MEMBERS })}
				</p>
			{/if}

			<div class="flex flex-wrap items-center justify-end gap-2">
				{#if familyStore.own}
					<button
						type="button"
						onclick={removeFamily}
						disabled={familyStore.saving}
						class="pill-btn is-danger is-ghost mr-auto"
					>
						{m.family_remove()}
					</button>
				{/if}
				{#if synced}
					<button type="button" onclick={() => (editingByHand = true)} class="pill-btn is-ghost">
						{m.family_edit_by_hand()}
					</button>
				{:else}
					<button
						type="button"
						onclick={save}
						disabled={familyStore.saving || others.length === 0}
						class="h-11 shrink-0 cursor-pointer rounded-full bg-secondary px-5 text-[15px] font-semibold text-background transition-[filter] hover:brightness-110 active:brightness-95 disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:brightness-100"
					>
						{familyStore.saving ? m.family_saving() : m.family_save()}
					</button>
				{/if}
			</div>
		</div>
</Modal>

<SteamAccessDialog bind:open={accessOpen} />
