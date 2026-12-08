<script lang="ts">
	import { Cpu, Gauge, HardDrive, MemoryStick, Monitor, Save } from '@lucide/svelte';
	import Modal from '$lib/components/Modal.svelte';
	import { DEFAULT_PLAYER_SPECS, HARDWARE_TIER_PRESETS } from '$lib/domain/specs';
	import { matchingStore } from '$lib/stores/matching.svelte';
	import type { PlayerSystemSpecs } from '$lib/types';

	let {
		open = $bindable(false),
		participantId = 'self',
		participantName = 'Your PC'
	}: {
		open: boolean;
		participantId?: string;
		participantName?: string;
	} = $props();

	const OS_OPTIONS = [
		'Windows 11 64-bit',
		'Windows 10 64-bit',
		'macOS 14 Sonoma',
		'Linux (Ubuntu / SteamOS)'
	];

	const CPU_TIER_LABELS: Record<number, string> = {
		1: 'Tier 1 · Entry / Dual-Core',
		2: 'Tier 2 · Budget (i3 / Ryzen 3)',
		3: 'Tier 3 · Mid-Range (i5 / Ryzen 5)',
		4: 'Tier 4 · High-End (i7 / Ryzen 7)',
		5: 'Tier 5 · Enthusiast (i9 / Ryzen 9)'
	};

	const GPU_TIER_LABELS: Record<number, string> = {
		1: 'Tier 1 · Integrated / GT',
		2: 'Tier 2 · Entry (GTX 1050 / 1650)',
		3: 'Tier 3 · Mid-Range (RTX 3060 / RX 6600)',
		4: 'Tier 4 · High-End (RTX 4070 / RX 7700)',
		5: 'Tier 5 · Flagship (RTX 4080+ / RX 7900)'
	};

	const PRESET_CARDS: Array<{
		id: 'low' | 'mid' | 'high';
		label: string;
		summary: string;
	}> = [
		{ id: 'low', label: 'Low-end', summary: 'Tier 2 · 8 GB RAM · 4 GB VRAM' },
		{ id: 'mid', label: 'Mid-range', summary: 'Tier 3 · 16 GB RAM · 8 GB VRAM' },
		{ id: 'high', label: 'High-end', summary: 'Tier 5 · 32 GB RAM · 16 GB VRAM' }
	];

	let draft = $state<PlayerSystemSpecs>({ ...DEFAULT_PLAYER_SPECS });

	$effect(() => {
		if (open) {
			draft = { ...matchingStore.getSpecs(participantId) };
		}
	});

	function matchesPreset(tier: 'low' | 'mid' | 'high'): boolean {
		const p = HARDWARE_TIER_PRESETS[tier];
		return (
			draft.os === p.os &&
			draft.cpuTier === p.cpuTier &&
			draft.gpuTier === p.gpuTier &&
			draft.ramGb === p.ramGb &&
			draft.vramGb === p.vramGb &&
			draft.storageGb === p.storageGb
		);
	}

	function selectPreset(tier: 'low' | 'mid' | 'high') {
		draft = { ...HARDWARE_TIER_PRESETS[tier] };
	}

	function handleSave(event: SubmitEvent) {
		event.preventDefault();
		const matchingTier = PRESET_CARDS.find((preset) => matchesPreset(preset.id))?.id;
		if (matchingTier) {
			matchingStore.applyHardwarePreset(matchingTier, participantId);
		} else {
			matchingStore.updateParticipantSpecs(participantId, draft);
		}
		open = false;
	}
</script>

<Modal bind:open maxWidthClass="max-w-xl">
	<form onsubmit={handleSave} class="space-y-5 p-5 sm:p-6">
		<header class="space-y-1 pr-6">
			<div class="flex items-center gap-2 text-secondary">
				<Cpu class="h-5 w-5" />
				<h2 class="text-lg font-semibold text-foreground">{participantName} Specs</h2>
			</div>
			<p class="text-xs text-muted-foreground">
				Pick a quick hardware tier or customize your PC specs to check minimum game requirements.
			</p>
		</header>

		<div class="space-y-2">
			<span class="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
				Quick tier presets
			</span>
			<div class="grid grid-cols-1 gap-2 sm:grid-cols-3">
				{#each PRESET_CARDS as preset (preset.id)}
					{@const active = matchesPreset(preset.id)}
					<button
						type="button"
						onclick={() => selectPreset(preset.id)}
						class="flex flex-col items-start rounded-xl border px-3 py-2.5 text-left transition-colors {active
							? 'border-secondary bg-secondary/15 text-foreground'
							: 'border-border/80 bg-background/50 text-foreground/85 hover:border-primary/60 hover:bg-primary/10'}"
					>
						<span class="text-xs font-semibold {active ? 'text-secondary' : 'text-foreground'}">
							{preset.label}
						</span>
						<span class="mt-0.5 text-[11px] text-muted-foreground">{preset.summary}</span>
					</button>
				{/each}
			</div>
		</div>

		<div class="space-y-4 border-t border-border/60 pt-4">
			<label class="block space-y-1.5">
				<span class="flex items-center gap-1.5 text-xs font-medium text-foreground">
					<Monitor class="h-3.5 w-3.5 text-muted-foreground" />
					Operating System
				</span>
				<select
					bind:value={draft.os}
					class="w-full rounded-lg border border-border bg-input px-3 py-2 text-sm text-foreground focus:border-primary focus:outline-none"
				>
					{#each OS_OPTIONS as option (option)}
						<option value={option}>{option}</option>
					{/each}
					{#if !OS_OPTIONS.includes(draft.os)}
						<option value={draft.os}>{draft.os}</option>
					{/if}
				</select>
			</label>

			<div class="space-y-1.5">
				<div class="flex items-center justify-between text-xs">
					<span class="flex items-center gap-1.5 font-medium text-foreground">
						<Cpu class="h-3.5 w-3.5 text-muted-foreground" />
						CPU Tier
					</span>
					<span class="text-secondary">{CPU_TIER_LABELS[draft.cpuTier]}</span>
				</div>
				<div class="grid grid-cols-5 gap-1.5">
					{#each [1, 2, 3, 4, 5] as tier (tier)}
						<button
							type="button"
							onclick={() => (draft.cpuTier = tier)}
							class="rounded-lg border py-1.5 text-xs font-semibold transition-colors {draft.cpuTier ===
							tier
								? 'border-primary bg-primary text-foreground'
								: 'border-border/80 bg-background/50 text-muted-foreground hover:border-primary/50 hover:text-foreground'}"
						>
							{tier}
						</button>
					{/each}
				</div>
			</div>

			<div class="space-y-1.5">
				<div class="flex items-center justify-between text-xs">
					<span class="flex items-center gap-1.5 font-medium text-foreground">
						<Gauge class="h-3.5 w-3.5 text-muted-foreground" />
						GPU Tier
					</span>
					<span class="text-secondary">{GPU_TIER_LABELS[draft.gpuTier]}</span>
				</div>
				<div class="grid grid-cols-5 gap-1.5">
					{#each [1, 2, 3, 4, 5] as tier (tier)}
						<button
							type="button"
							onclick={() => (draft.gpuTier = tier)}
							class="rounded-lg border py-1.5 text-xs font-semibold transition-colors {draft.gpuTier ===
							tier
								? 'border-primary bg-primary text-foreground'
								: 'border-border/80 bg-background/50 text-muted-foreground hover:border-primary/50 hover:text-foreground'}"
						>
							{tier}
						</button>
					{/each}
				</div>
			</div>

			<div class="grid grid-cols-1 gap-3 sm:grid-cols-3">
				<label class="space-y-1.5">
					<span class="flex items-center gap-1.5 text-xs font-medium text-foreground">
						<MemoryStick class="h-3.5 w-3.5 text-muted-foreground" />
						RAM (GB)
					</span>
					<input
						type="number"
						min="2"
						max="256"
						step="2"
						bind:value={draft.ramGb}
						class="w-full rounded-lg border border-border bg-input px-3 py-1.5 text-sm text-foreground focus:border-primary focus:outline-none"
					/>
				</label>

				<label class="space-y-1.5">
					<span class="flex items-center gap-1.5 text-xs font-medium text-foreground">
						<Gauge class="h-3.5 w-3.5 text-muted-foreground" />
						VRAM (GB)
					</span>
					<input
						type="number"
						min="1"
						max="64"
						step="1"
						bind:value={draft.vramGb}
						class="w-full rounded-lg border border-border bg-input px-3 py-1.5 text-sm text-foreground focus:border-primary focus:outline-none"
					/>
				</label>

				<label class="space-y-1.5">
					<span class="flex items-center gap-1.5 text-xs font-medium text-foreground">
						<HardDrive class="h-3.5 w-3.5 text-muted-foreground" />
						Free Storage (GB)
					</span>
					<input
						type="number"
						min="10"
						max="8000"
						step="10"
						bind:value={draft.storageGb}
						class="w-full rounded-lg border border-border bg-input px-3 py-1.5 text-sm text-foreground focus:border-primary focus:outline-none"
					/>
				</label>
			</div>
		</div>

		<footer class="flex items-center justify-end gap-2 border-t border-border/60 pt-4">
			<button
				type="button"
				onclick={() => (open = false)}
				class="rounded-lg border border-border px-3.5 py-2 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground"
			>
				Cancel
			</button>
			<button
				type="submit"
				class="inline-flex items-center gap-1.5 rounded-lg bg-primary px-4 py-2 text-xs font-semibold text-foreground transition-colors hover:bg-primary/85"
			>
				<Save class="h-3.5 w-3.5" />
				Save specs
			</button>
		</footer>
	</form>
</Modal>
