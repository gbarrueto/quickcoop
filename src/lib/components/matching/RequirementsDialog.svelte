<script lang="ts">
	import { untrack } from 'svelte';
	import {
		AlertTriangle,
		CheckCircle2,
		Cpu,
		Gamepad2,
		Layers,
		Loader2,
		SlidersHorizontal,
		Star,
		XCircle
	} from '@lucide/svelte';
	import Modal from '$lib/components/Modal.svelte';
	import PlatformBadge from '$lib/components/PlatformBadge.svelte';
	import { formatGamePrice } from '$lib/domain/matching';
	import {
		evaluateParticipantCompatibility,
		HARDWARE_TIER_PRESETS,
		inferCpuTier,
		inferGpuTier,
		OS_OPTIONS,
		SPEC_LIMITS
	} from '$lib/domain/specs';
	import { getProfileDisplayName, matchingStore } from '$lib/stores/matching.svelte';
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
					void matchingStore.loadRequirements(game);
				}
			});
		}
	});

	let displayTags = $derived(
		game ? [...new Set([...game.tags, ...(game.coopModes ?? [])])].slice(0, 6) : []
	);

	let requirements = $derived(game ? matchingStore.getCachedRequirements(game) : null);
	let isLoadingRequirements = $derived(
		Boolean(game && matchingStore.loadingRequirementsFor === game.storeGameId)
	);
	let formattedPrice = $derived(game ? formatGamePrice(game.price) : null);
	let dlcCount = $derived(game?.dlcs?.length ?? 0);

	let participants = $derived.by<RequirementsParticipant[]>(() => [
		{ id: 'self', name: 'You' },
		...matchingStore.selectedProfiles.map((profile) => ({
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

	function patchSpecs(participantId: string, patch: Partial<PlayerSystemSpecs>) {
		const current = matchingStore.getSpecs(participantId);
		matchingStore.updateParticipantSpecs(participantId, { ...current, ...patch });
	}
</script>

<Modal open={Boolean(game)} {onClose} maxWidthClass="max-w-2xl">
	{#if game}
		<div class="flex flex-col">
			<!-- Blurred game banner header -->
			<div class="relative overflow-hidden rounded-t-2xl border-b border-border/60">
				{#if game.imageUrl && !bannerBroken}
					<img
						src={game.imageUrl}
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
						{#if game.imageUrl && !bannerBroken}
							<img src={game.imageUrl} alt={game.name} class="h-full w-full object-cover" />
						{:else}
							<div class="flex h-full w-full items-center justify-center text-muted-foreground">
								<Gamepad2 class="h-7 w-7 opacity-60" />
							</div>
						{/if}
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
									{dlcCount} {dlcCount === 1 ? 'DLC' : 'DLCs'}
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
						<h3 class="text-sm font-semibold text-foreground">Minimum PC Requirements</h3>
					</div>

					{#if isLoadingRequirements}
						<div
							class="flex items-center gap-2 rounded-xl border border-border/70 bg-background/40 px-4 py-5 text-xs text-muted-foreground"
						>
							<Loader2 class="h-4 w-4 animate-spin text-primary" />
							<span>Loading PC requirements...</span>
						</div>
					{:else if matchingStore.requirementsError}
						<div
							class="flex items-center gap-2 rounded-xl border border-amber-400/35 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-200"
						>
							<AlertTriangle class="h-4 w-4 shrink-0" />
							<span>{matchingStore.requirementsError}</span>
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
										OS
									</dt>
									<dd class="mt-0.5 text-foreground">{requirements.os}</dd>
								</div>
							{/if}
							{#if requirements.processor}
								<div>
									<dt class="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
										Processor {cpuTierReq ? `(Est. Tier ${cpuTierReq})` : ''}
									</dt>
									<dd class="mt-0.5 text-foreground">{requirements.processor}</dd>
								</div>
							{/if}
							{#if requirements.graphics}
								<div>
									<dt class="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
										Graphics {gpuTierReq ? `(Est. Tier ${gpuTierReq})` : ''}
									</dt>
									<dd class="mt-0.5 text-foreground">{requirements.graphics}</dd>
								</div>
							{/if}
							{#if requirements.memoryGb}
								<div>
									<dt class="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
										Memory
									</dt>
									<dd class="mt-0.5 text-foreground">{requirements.memoryGb} GB RAM</dd>
								</div>
							{/if}
							{#if requirements.vramGb}
								<div>
									<dt class="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
										Video Memory
									</dt>
									<dd class="mt-0.5 text-foreground">{requirements.vramGb} GB VRAM</dd>
								</div>
							{/if}
							{#if requirements.storageGb}
								<div>
									<dt class="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
										Storage
									</dt>
									<dd class="mt-0.5 text-foreground">{requirements.storageGb} GB available space</dd>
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
							No published PC minimum requirements were found for this title.
						</p>
					{/if}
				</section>

				<!-- Participant Compatibility Breakdown -->
				<section class="space-y-2.5">
					<h3 class="text-sm font-semibold text-foreground">
						Compatibility check ({participants.length}
						{participants.length === 1 ? 'player' : 'players'})
					</h3>

					<div class="space-y-2.5">
						{#each participants as participant (participant.id)}
							{@const specs = matchingStore.getSpecs(participant.id)}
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
													? 'Ready to play'
													: `Below min: ${evaluation.failedLabels.join(', ')}`}
											</span>
										{:else if !isLoadingRequirements}
											<span class="text-[11px] text-muted-foreground">No checkable specs</span>
										{/if}
									</div>

									<button
										type="button"
										onclick={() =>
											(editingParticipantId = isEditing ? null : participant.id)}
										class="inline-flex items-center gap-1 rounded-md border border-border/80 bg-card/60 px-2 py-1 text-[11px] font-medium text-muted-foreground transition-colors hover:border-primary/50 hover:text-foreground"
									>
										<SlidersHorizontal class="h-3 w-3" />
										{isEditing ? 'Hide specs' : 'Edit specs'}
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
									<div class="mt-3 space-y-3 border-t border-border/60 pt-3">
										<div class="flex flex-wrap items-center gap-1.5">
											<span class="text-[11px] text-muted-foreground">Quick tier:</span>
											{#each ['low', 'mid', 'high'] as tier (tier)}
												{@const presetKey = tier as 'low' | 'mid' | 'high'}
												<button
													type="button"
													onclick={() =>
														matchingStore.applyHardwarePreset(presetKey, participant.id)}
													class="rounded-md border border-border/80 bg-card/70 px-2 py-0.5 text-[11px] font-medium capitalize text-foreground hover:border-secondary hover:text-secondary"
												>
													{tier === 'low' ? 'Low-end' : tier === 'mid' ? 'Mid-range' : 'High-end'}
												</button>
											{/each}
										</div>

										<div class="grid grid-cols-2 gap-2.5 text-xs sm:grid-cols-3">
											<label class="col-span-2 space-y-1 sm:col-span-3">
												<span class="text-[11px] text-muted-foreground">OS</span>
												<select
													value={specs.os}
													onchange={(e) =>
														patchSpecs(participant.id, { os: e.currentTarget.value })}
													class="w-full rounded-md border border-border bg-input px-2 py-1 text-xs text-foreground"
												>
													{#each OS_OPTIONS as opt (opt)}
														<option value={opt}>{opt}</option>
													{/each}
													{#if !OS_OPTIONS.includes(specs.os)}
														<option value={specs.os}>{specs.os}</option>
													{/if}
												</select>
											</label>

											<label class="space-y-1">
												<span class="text-[11px] text-muted-foreground">CPU Tier (1-5)</span>
												<input
													type="number"
													min={SPEC_LIMITS.tier.min}
													max={SPEC_LIMITS.tier.max}
													value={specs.cpuTier}
													onchange={(e) =>
														patchSpecs(participant.id, {
															cpuTier: Number(e.currentTarget.value) || 1
														})}
													class="w-full rounded-md border border-border bg-input px-2 py-1 text-xs text-foreground"
												/>
											</label>

											<label class="space-y-1">
												<span class="text-[11px] text-muted-foreground">GPU Tier (1-5)</span>
												<input
													type="number"
													min={SPEC_LIMITS.tier.min}
													max={SPEC_LIMITS.tier.max}
													value={specs.gpuTier}
													onchange={(e) =>
														patchSpecs(participant.id, {
															gpuTier: Number(e.currentTarget.value) || 1
														})}
													class="w-full rounded-md border border-border bg-input px-2 py-1 text-xs text-foreground"
												/>
											</label>

											<label class="space-y-1">
												<span class="text-[11px] text-muted-foreground">RAM (GB)</span>
												<input
													type="number"
													min={SPEC_LIMITS.ramGb.min}
													max={SPEC_LIMITS.ramGb.max}
													value={specs.ramGb}
													onchange={(e) =>
														patchSpecs(participant.id, {
															ramGb: Number(e.currentTarget.value) || HARDWARE_TIER_PRESETS.low.ramGb
														})}
													class="w-full rounded-md border border-border bg-input px-2 py-1 text-xs text-foreground"
												/>
											</label>

											<label class="space-y-1">
												<span class="text-[11px] text-muted-foreground">VRAM (GB)</span>
												<input
													type="number"
													min={SPEC_LIMITS.vramGb.min}
													max={SPEC_LIMITS.vramGb.max}
													value={specs.vramGb}
													onchange={(e) =>
														patchSpecs(participant.id, {
															vramGb: Number(e.currentTarget.value) || 1
														})}
													class="w-full rounded-md border border-border bg-input px-2 py-1 text-xs text-foreground"
												/>
											</label>

											<label class="space-y-1">
												<span class="text-[11px] text-muted-foreground">Storage (GB)</span>
												<input
													type="number"
													min={SPEC_LIMITS.storageGb.min}
													max={SPEC_LIMITS.storageGb.max}
													value={specs.storageGb}
													onchange={(e) =>
														patchSpecs(participant.id, {
															storageGb: Number(e.currentTarget.value) || 10
														})}
													class="w-full rounded-md border border-border bg-input px-2 py-1 text-xs text-foreground"
												/>
											</label>
										</div>
									</div>
								{/if}
							</div>
						{/each}
					</div>
				</section>
			</div>
		</div>
	{/if}
</Modal>
