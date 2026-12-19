<script lang="ts">
	import { untrack } from 'svelte';
	import {
		AlertTriangle,
		CheckCircle2,
		Cpu,
		EyeOff,
		Layers,
		Loader2,
		SlidersHorizontal,
		Star,
		XCircle
	} from '@lucide/svelte';
	import GameCover from '$lib/components/GameCover.svelte';
	import Modal from '$lib/components/Modal.svelte';
	import { coverImageUrl } from '$lib/domain/covers';
	import PlatformBadge from '$lib/components/PlatformBadge.svelte';
	import SpecsFields from '$lib/components/matching/SpecsFields.svelte';
	import { formatGamePrice, gameMatchKey } from '$lib/domain/matching';
	import { storePricesStore } from '$lib/stores/store-prices.svelte';
	import {
		evaluateParticipantCompatibility,
		inferCpuTier,
		inferGpuTier
	} from '$lib/domain/specs';
	import { getProfileDisplayName } from '$lib/domain/friends';
	import * as m from '$lib/paraglide/messages.js';
	import { familyStore } from '$lib/stores/family.svelte';
	import { friendsStore } from '$lib/stores/friends.svelte';
	import { gameVisibilityStore } from '$lib/stores/game-visibility.svelte';
	import { libraryStore } from '$lib/stores/library.svelte';
	import { sessionStore } from '$lib/stores/session.svelte';
	import { requirementsStore } from '$lib/stores/requirements.svelte';
	import type { GameCard, PlayerSystemSpecs, RequirementsParticipant } from '$lib/types';

	let {
		game = null,
		onClose
	}: {
		game: GameCard | null;
		onClose: () => void;
	} = $props();

	let editingParticipantId = $state<string | null>(null);
	let bannerBroken = $state(false);

	let isOpen = $derived(Boolean(game));
	let activeGameId = $derived(game?.storeGameId ?? null);

	$effect(() => {
		if (isOpen && activeGameId) {
			bannerBroken = false;
			editingParticipantId = null;
			untrack(() => {
				if (game) {
					void requirementsStore.loadRequirements(game);
				}
			});
		}
	});

	/** Only a signed-in player can hide a game, and only one counted as theirs. */
	let canHide = $derived.by(() => {
		if (!game || !sessionStore.user) return false;
		const key = gameMatchKey(game);
		return [...libraryStore.allUserGames, ...familyStore.lendableGames].some(
			(owned) => gameMatchKey(owned) === key
		);
	});

	function hide() {
		if (!game) return;
		gameVisibilityStore.hide(game);
		onClose();
	}

	let displayTags = $derived(
		game ? [...new Set([...game.tags, ...(game.coopModes ?? [])])].slice(0, 6) : []
	);

	let requirements = $derived(game ? requirementsStore.getCachedRequirements(game) : null);
	let isLoadingRequirements = $derived(
		Boolean(game && requirementsStore.loadingRequirementsFor === game.storeGameId)
	);
	let formattedPrice = $derived(
		game
			? formatGamePrice(
					storePricesStore.priceFor(game.platform === 'steam' ? game.appId : null, game.price)
				)
			: null
	);
	let dlcCount = $derived(game?.dlcs?.length ?? 0);

	let participants = $derived.by<RequirementsParticipant[]>(() => [
		{ id: 'self', name: m.common_you() },
		...friendsStore.selectedProfiles.map((profile) => ({
			id: profile.profileId,
			name: getProfileDisplayName(profile)
		}))
	]);

	let hasStructuredSpecs = $derived(
		Boolean(
			requirements &&
				(requirements.os ||
					requirements.processor ||
					requirements.graphics ||
					requirements.memoryGb ||
					requirements.vramGb ||
					requirements.storageGb)
		)
	);
</script>

<Modal open={Boolean(game)} {onClose} maxWidthClass="max-w-2xl">
	{#if game}
		<div class="flex flex-col">
			<!-- Blurred game banner header -->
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
						<GameCover url={game.imageUrl} alt={game.name} width={144} lazy={false} iconClass="h-7 w-7" />
					</div>

					<div class="min-w-0 flex-1 space-y-2">
						<div class="flex flex-wrap items-center gap-1.5">
							<PlatformBadge platform={game.platform} />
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
					</div>
				</div>
			</div>

			<div class="space-y-5 p-5 sm:p-6">
				{#if game.description}
					<p class="text-xs leading-relaxed text-muted-foreground sm:text-sm">
						{game.description}
					</p>
				{/if}

				<!-- PC Minimum Requirements -->
				<section class="space-y-2.5">
					<div class="flex items-center gap-2">
						<Cpu class="h-4 w-4 text-secondary" />
						<h3 class="text-sm font-semibold text-foreground">{m.reqs_min_heading()}</h3>
					</div>

					{#if isLoadingRequirements}
						<div
							class="flex items-center gap-2 rounded-xl border border-border/70 bg-background/40 px-4 py-5 text-xs text-muted-foreground"
						>
							<Loader2 class="h-4 w-4 animate-spin text-primary" />
							<span>{m.reqs_loading()}</span>
						</div>
					{:else if requirementsStore.requirementsError}
						<div
							class="flex items-center gap-2 rounded-xl border border-amber-400/35 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-200"
						>
							<AlertTriangle class="h-4 w-4 shrink-0" />
							<span>{requirementsStore.requirementsError}</span>
						</div>
					{:else if requirements && hasStructuredSpecs}
						{@const cpuTierReq = inferCpuTier(requirements.processor)}
						{@const gpuTierReq = inferGpuTier(requirements.graphics)}
						<dl
							class="grid grid-cols-1 gap-2 rounded-xl border border-border/70 bg-background/45 p-3.5 text-xs sm:grid-cols-2"
						>
							{#if requirements.os}
								<div>
									<dt class="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
										{m.reqs_os()}
									</dt>
									<dd class="mt-0.5 text-foreground">{requirements.os}</dd>
								</div>
							{/if}
							{#if requirements.processor}
								<div>
									<dt class="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
										{m.reqs_processor()}
										{cpuTierReq ? m.reqs_est_tier({ tier: cpuTierReq }) : ''}
									</dt>
									<dd class="mt-0.5 text-foreground">{requirements.processor}</dd>
								</div>
							{/if}
							{#if requirements.graphics}
								<div>
									<dt class="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
										{m.reqs_graphics()}
										{gpuTierReq ? m.reqs_est_tier({ tier: gpuTierReq }) : ''}
									</dt>
									<dd class="mt-0.5 text-foreground">{requirements.graphics}</dd>
								</div>
							{/if}
							{#if requirements.memoryGb}
								<div>
									<dt class="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
										{m.reqs_memory()}
									</dt>
									<dd class="mt-0.5 text-foreground">{requirements.memoryGb} GB RAM</dd>
								</div>
							{/if}
							{#if requirements.vramGb}
								<div>
									<dt class="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
										{m.reqs_vram()}
									</dt>
									<dd class="mt-0.5 text-foreground">{requirements.vramGb} GB VRAM</dd>
								</div>
							{/if}
							{#if requirements.storageGb}
								<div>
									<dt class="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
										{m.reqs_storage()}
									</dt>
									<dd class="mt-0.5 text-foreground">
										{m.reqs_storage_space({ gb: requirements.storageGb })}
									</dd>
								</div>
							{/if}
						</dl>
					{:else if requirements?.rawText}
						<p
							class="rounded-xl border border-border/70 bg-background/45 p-3.5 text-xs whitespace-pre-line text-muted-foreground"
						>
							{requirements.rawText}
						</p>
					{:else}
						<p
							class="rounded-xl border border-border/70 bg-background/45 px-4 py-3 text-xs text-muted-foreground"
						>
							{m.reqs_none_found()}
						</p>
					{/if}
				</section>

				<!-- Participant Compatibility Breakdown -->
				<section class="space-y-2.5">
					<h3 class="text-sm font-semibold text-foreground">
						{participants.length === 1
							? m.reqs_compat_one()
							: m.reqs_compat_many({ count: participants.length })}
					</h3>

					<div class="space-y-2.5">
						{#each participants as participant (participant.id)}
							{@const specs = requirementsStore.getSpecs(participant.id)}
							{@const evaluation = requirements
								? evaluateParticipantCompatibility(specs, requirements)
								: null}
							{@const isEditing = editingParticipantId === participant.id}

							<div class="rounded-xl border border-border/70 bg-background/45 p-3.5">
								<div class="flex flex-wrap items-center justify-between gap-2">
									<div class="flex items-center gap-2">
										{#if evaluation && evaluation.checks.length > 0}
											{#if evaluation.allChecksPass}
												<CheckCircle2 class="h-4 w-4 text-emerald-400" />
											{:else}
												<XCircle class="h-4 w-4 text-red-400" />
											{/if}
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
											<span
												class="inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium {check.pass
													? 'border-emerald-400/30 bg-emerald-500/10 text-emerald-200'
													: 'border-red-400/35 bg-red-500/15 text-red-200'}"
											>
												{#if check.pass}
													<CheckCircle2 class="h-3 w-3 text-emerald-400" />
												{:else}
													<XCircle class="h-3 w-3 text-red-400" />
												{/if}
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
											onChange={(next) => requirementsStore.updateParticipantSpecs(participant.id, next)}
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
						<button
							type="button"
							onclick={hide}
							class="pill-btn is-sm is-ghost gap-1.5"
						>
							<EyeOff class="h-3.5 w-3.5" />
							{m.reqs_hide_game()}
						</button>
					</div>
				{/if}
			</div>
		</div>
	{/if}
</Modal>
