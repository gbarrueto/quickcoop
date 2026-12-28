<script lang="ts">
	import { browser } from '$app/environment';
	import { createQuery } from '@tanstack/svelte-query';
	import AlertTriangle from '@lucide/svelte/icons/triangle-alert';
	import CheckCircle2 from '@lucide/svelte/icons/circle-check';
	import Cpu from '@lucide/svelte/icons/cpu';
	import EyeOff from '@lucide/svelte/icons/eye-off';
	import Layers from '@lucide/svelte/icons/layers';
	import SlidersHorizontal from '@lucide/svelte/icons/sliders-horizontal';
	import Star from '@lucide/svelte/icons/star';
	import XCircle from '@lucide/svelte/icons/circle-x';
	import { api, unwrap } from '$lib/api-client';
	import { errorMessage } from '$lib/api-errors';
	import LoadingRegion from '$lib/components/LoadingRegion.svelte';
	import GameCover from '$lib/components/GameCover.svelte';
	import Modal from '$lib/components/Modal.svelte';
	import { coverImageUrl } from '$lib/domain/covers';
	import GameOwners from './GameOwners.svelte';
	import PlatformBadge from '$lib/components/PlatformBadge.svelte';
	import StoreLink from './StoreLink.svelte';
	import SpecsFields from '$lib/components/matching/SpecsFields.svelte';
	import { gameMatchKey } from '$lib/domain/matching';
	import { storePageUrl } from '$lib/domain/store-links';
	import type { StoreId } from '$lib/platforms';
	import { storePricesStore } from '$lib/stores/store-prices.svelte';
	import {
		evaluateParticipantCompatibility,
		hasRequirementDetails,
		inferCpuTier,
		inferGpuTier
	} from '$lib/domain/specs';
	import { getProfileDisplayName } from '$lib/domain/friends';
	import * as m from '$lib/paraglide/messages.js';
	import { friendsStore } from '$lib/stores/friends.svelte';
	import { gameVisibilityStore } from '$lib/stores/game-visibility.svelte';
	import { matchingStore } from '$lib/stores/matching.svelte';
	import { sessionStore } from '$lib/stores/session.svelte';
	import type { GameCard } from '$lib/types';

	let {
		game = null,
		onClose
	}: {
		game: GameCard | null;
		onClose: () => void;
	} = $props();

	let editingParticipantId = $state<string | null>(null);
	let bannerBroken = $state(false);

	let embeddedRequirements = $derived(
		game && hasRequirementDetails(game.requirements) ? game.requirements : null
	);
	let needsFetch = $derived(Boolean(game && !embeddedRequirements));
	const requirementsQuery = createQuery(() => {
		const current = game;
		const steamAppId = current?.platform === 'steam' ? current.appId : 0;
		return {
			queryKey: ['requirements', current?.storeGameId ?? ''],
			queryFn: () =>
				unwrap(
					api.steam.requirements.$get({
						query: {
							appId: String(steamAppId),
							...(current?.name ? { searchName: current.name } : {})
						}
					})
				),
			enabled: browser && Boolean(current && !hasRequirementDetails(current.requirements)),
			staleTime: 30 * 60_000
		};
	});

	$effect(() => {
		if (!game) return;
		bannerBroken = false;
		editingParticipantId = null;
	});

	let canHide = $derived(
		game && sessionStore.user
			? matchingStore.playableGames.some((owned) => gameMatchKey(owned) === gameMatchKey(game))
			: false
	);

	function hide() {
		if (!game) return;
		gameVisibilityStore.hide(game);
		onClose();
	}

	/** The page of the game in each store where the player has it; an imported game goes to Steam. */
	let storePages = $derived.by(() => {
		if (!game) return [];
		const own: StoreId = game.platform === 'import' ? 'steam' : game.platform;
		const { name, storeSlug } = game;
		const others = matchingStore.otherStoresOf(game).filter((store) => store !== own);
		return [
			{ store: own, href: storePageUrl(game) },
			...others.map((store) => ({ store, href: storePageUrl({ platform: store, name, storeSlug }) }))
		];
	});

	let displayTags = $derived(
		game ? [...new Set([...game.tags, ...(game.coopModes ?? [])])].slice(0, 6) : []
	);

	let requirements = $derived(
		embeddedRequirements ?? (needsFetch ? (requirementsQuery.data?.requirements ?? null) : null)
	);
	let isLoadingRequirements = $derived(needsFetch && requirementsQuery.isPending);
	let requirementsError = $derived(
		needsFetch && requirementsQuery.error
			? errorMessage(requirementsQuery.error, m.store_err_requirements())
			: null
	);
	let formattedPrice = $derived(
		game
			? storePricesStore.formattedPrice(game.platform === 'steam' ? game.appId : null, game.price)
			: null
	);
	let dlcCount = $derived(game?.dlcs?.length ?? 0);

	let participants = $derived<{ id: string; name: string }[]>([
		{ id: 'self', name: m.common_you() },
		...friendsStore.selectedProfiles.map((profile) => ({
			id: profile.profileId,
			name: getProfileDisplayName(profile)
		}))
	]);

	let specRows = $derived.by(() => {
		if (!requirements) return [];
		const cpuTierReq = inferCpuTier(requirements.processor);
		const gpuTierReq = inferGpuTier(requirements.graphics);
		return [
			requirements.os && { label: m.reqs_os(), value: requirements.os },
			requirements.processor && {
				label: cpuTierReq
					? `${m.reqs_processor()} ${m.reqs_est_tier({ tier: cpuTierReq })}`
					: m.reqs_processor(),
				value: requirements.processor
			},
			requirements.graphics && {
				label: gpuTierReq
					? `${m.reqs_graphics()} ${m.reqs_est_tier({ tier: gpuTierReq })}`
					: m.reqs_graphics(),
				value: requirements.graphics
			},
			requirements.memoryGb && { label: m.reqs_memory(), value: `${requirements.memoryGb} GB RAM` },
			requirements.vramGb && { label: m.reqs_vram(), value: `${requirements.vramGb} GB VRAM` },
			requirements.storageGb && {
				label: m.reqs_storage(),
				value: m.reqs_storage_space({ gb: requirements.storageGb })
			}
		].filter((row): row is { label: string; value: string } => Boolean(row));
	});
</script>

<Modal open={Boolean(game)} {onClose} maxWidthClass="max-w-2xl">
	{#if game}
		<div class="flex flex-col">
			<div class="relative overflow-hidden rounded-t-2xl border-b border-border/60">
				{#if game.imageUrl && !bannerBroken}
					<img
						src={coverImageUrl(game.imageUrl, 480)}
						alt=""
						aria-hidden="true"
						onerror={() => {
							bannerBroken = true;
						}}
						class="absolute inset-0 h-full w-full scale-110 object-cover opacity-40 blur-md"
					/>
				{/if}
				<div class="absolute inset-0 bg-gradient-to-t from-card via-card/75 to-black/50"></div>

				<div class="relative flex flex-col gap-3 p-5 pr-12 sm:flex-row sm:items-end">
					<div
						class="h-20 w-36 shrink-0 overflow-hidden rounded-xl border border-border/70 bg-muted/40 shadow-lg"
					>
						<GameCover
							url={game.imageUrl}
							alt={game.name}
							width={144}
							lazy={false}
							iconClass="h-7 w-7"
						/>
					</div>

					<div class="min-w-0 flex-1 space-y-2">
						<div class="flex flex-wrap items-center gap-1.5">
							<PlatformBadge platform={game.platform} alsoOn={matchingStore.otherStoresOf(game)} />
							{#if game.rating !== null}
								<span
									class="inline-flex items-center gap-1 rounded-full border border-secondary/40 bg-secondary/15 px-2 py-0.5 text-[11px] font-semibold text-secondary"
								>
									<Star class="h-3 w-3 fill-secondary text-secondary" />
									{Math.round(game.rating)}%
								</span>
							{/if}
							{#if formattedPrice}
								<span
									class="rounded-full border border-border/70 bg-background/70 px-2 py-0.5 text-[11px] font-medium text-foreground"
								>
									{formattedPrice}
								</span>
							{/if}
							{#if dlcCount > 0}
								<span
									class="inline-flex items-center gap-1 rounded-full border border-primary/40 bg-primary/15 px-2 py-0.5 text-[11px] font-medium text-foreground"
								>
									<Layers class="h-3 w-3" />
									{dlcCount === 1 ? m.reqs_dlc_one() : m.reqs_dlc_many({ count: dlcCount })}
								</span>
							{/if}
						</div>

						<h2 class="text-xl font-bold leading-tight text-foreground">{game.name}</h2>

						{#if displayTags.length > 0}
							<div class="flex flex-wrap gap-1">
								{#each displayTags as tag (tag)}
									<span
										class="rounded-md border border-border/60 bg-background/60 px-1.5 py-0.5 text-[10px] text-muted-foreground"
									>
										{tag}
									</span>
								{/each}
							</div>
						{/if}

						<div class="flex flex-wrap gap-2 pt-1">
							{#each storePages as page (page.store)}
								<StoreLink {...page} game={game.name} />
							{/each}
						</div>
					</div>
				</div>
			</div>

			<div class="space-y-5 p-5 sm:p-6">
				{#if matchingStore.freeGames.includes(game)}
					<GameOwners {game} />
				{/if}

				{#if game.description}
					<p class="text-xs leading-relaxed text-muted-foreground sm:text-sm">
						{game.description}
					</p>
				{/if}

				<section class="space-y-2.5">
					<div class="flex items-center gap-2">
						<Cpu class="h-4 w-4 text-secondary" />
						<h3 class="text-sm font-semibold text-foreground">{m.reqs_min_heading()}</h3>
					</div>

					{#if isLoadingRequirements}
						<LoadingRegion
							label={m.reqs_loading()}
							class="grid grid-cols-1 gap-2 rounded-xl border border-border/70 bg-background/45 p-3.5 sm:grid-cols-2"
						>
							{#each ['60%', '85%', '75%', '40%', '45%', '55%'] as width, index (index)}
								<div class="flex h-8 flex-col gap-1.5" style:--i={index}>
									<span class="skeleton h-2.5 w-16"></span>
									<span class="skeleton h-3.5" style:width={width}></span>
								</div>
							{/each}
						</LoadingRegion>
					{:else if requirementsError}
						<div
							class="flex items-center gap-2 rounded-xl border border-amber-400/35 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-200"
						>
							<AlertTriangle class="h-4 w-4 shrink-0" />
							<span>{requirementsError}</span>
						</div>
					{:else if specRows.length > 0}
						<dl
							class="grid grid-cols-1 gap-2 rounded-xl border border-border/70 bg-background/45 p-3.5 text-xs sm:grid-cols-2"
						>
							{#each specRows as row (row.label)}
								<div>
									<dt class="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
										{row.label}
									</dt>
									<dd class="mt-0.5 text-foreground">{row.value}</dd>
								</div>
							{/each}
						</dl>
					{:else}
						<p
							class="rounded-xl border border-border/70 bg-background/45 text-xs text-muted-foreground {requirements?.rawText
								? 'p-3.5 whitespace-pre-line'
								: 'px-4 py-3'}"
						>
							{requirements?.rawText ?? m.reqs_none_found()}
						</p>
					{/if}
				</section>

				<section class="space-y-2.5">
					<h3 class="text-sm font-semibold text-foreground">
						{participants.length === 1
							? m.reqs_compat_one()
							: m.reqs_compat_many({ count: participants.length })}
					</h3>

					<div class="space-y-2.5">
						{#each participants as participant (participant.id)}
							{@const specs = sessionStore.getSpecs(participant.id)}
							{@const evaluation = requirements
								? evaluateParticipantCompatibility(specs, requirements)
								: null}
							{@const isEditing = editingParticipantId === participant.id}

							<div class="rounded-xl border border-border/70 bg-background/45 p-3.5">
								<div class="flex flex-wrap items-center justify-between gap-2">
									<div class="flex items-center gap-2">
										{#if evaluation && evaluation.checks.length > 0}
											{@const StatusIcon = evaluation.allChecksPass ? CheckCircle2 : XCircle}
											<StatusIcon
												class="h-4 w-4 {evaluation.allChecksPass
													? 'text-emerald-400'
													: 'text-red-400'}"
											/>
										{/if}
										<span class="text-xs font-semibold text-foreground sm:text-sm">
											{participant.name}
										</span>
										{#if evaluation && evaluation.checks.length > 0}
											<span
												class="rounded-full px-2 py-0.5 text-[10px] font-semibold {evaluation.allChecksPass
													? 'bg-emerald-500/15 text-emerald-300'
													: 'bg-red-500/15 text-red-300'}"
											>
												{evaluation.allChecksPass
													? m.reqs_ready()
													: m.reqs_below_min({ labels: evaluation.failedLabels.join(', ') })}
											</span>
										{:else if !isLoadingRequirements}
											<span class="text-[11px] text-muted-foreground">
												{m.reqs_no_checkable()}
											</span>
										{/if}
									</div>

									<button
										type="button"
										onclick={() =>
											(editingParticipantId = isEditing ? null : participant.id)}
										class="inline-flex items-center gap-1 rounded-md border border-border/80 bg-card/60 px-2 py-1 text-[11px] font-medium text-muted-foreground transition-colors hover:border-primary/50 hover:text-foreground"
									>
										<SlidersHorizontal class="h-3 w-3" />
										{isEditing ? m.reqs_hide_specs() : m.reqs_edit_specs()}
									</button>
								</div>

								{#if evaluation && evaluation.checks.length > 0}
									<div class="mt-2.5 flex flex-wrap gap-1.5">
										{#each evaluation.checks as check (check.key)}
											{@const CheckIcon = check.pass ? CheckCircle2 : XCircle}
											<span
												class="inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium {check.pass
													? 'border-emerald-400/30 bg-emerald-500/10 text-emerald-200'
													: 'border-red-400/35 bg-red-500/15 text-red-200'}"
											>
												<CheckIcon
													class="h-3 w-3 {check.pass ? 'text-emerald-400' : 'text-red-400'}"
												/>
												{check.label}
											</span>
										{/each}
									</div>
								{/if}

								{#if isEditing}
									<div class="mt-3 border-t border-border/60 pt-3">
										<SpecsFields
											compact
											{specs}
											onChange={(next) => sessionStore.setSpecs(participant.id, next)}
										/>
									</div>
								{/if}
							</div>
						{/each}
					</div>
				</section>

				{#if canHide}
					<div
						class="flex flex-wrap items-center justify-between gap-3 border-t border-border/60 pt-5"
					>
						<p class="text-sm text-muted-foreground">
							{m.reqs_hide_game_note()}
						</p>
						<button type="button" onclick={hide} class="pill-btn is-sm is-ghost gap-1.5">
							<EyeOff class="h-3.5 w-3.5" />
							{m.reqs_hide_game()}
						</button>
					</div>
				{/if}
			</div>
		</div>
	{/if}
</Modal>
