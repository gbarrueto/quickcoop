<script lang="ts">
	import { Cpu, Gauge, HardDrive, MemoryStick, Monitor } from '@lucide/svelte';
	import { HARDWARE_TIER_PRESETS, OS_OPTIONS, SPEC_LIMITS } from '$lib/domain/specs';
	import type { PlayerSystemSpecs } from '$lib/types';

	let {
		specs,
		onChange,
		compact = false
	}: {
		specs: PlayerSystemSpecs;
		onChange: (next: PlayerSystemSpecs) => void;
		compact?: boolean;
	} = $props();

	type PresetId = 'low' | 'mid' | 'high';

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

	const PRESETS: Array<{ id: PresetId; label: string; summary: string }> = [
		{ id: 'low', label: 'Low-end', summary: 'Tier 2 · 8 GB RAM · 4 GB VRAM' },
		{ id: 'mid', label: 'Mid-range', summary: 'Tier 3 · 16 GB RAM · 8 GB VRAM' },
		{ id: 'high', label: 'High-end', summary: 'Tier 5 · 32 GB RAM · 16 GB VRAM' }
	];

	const TIERS = [1, 2, 3, 4, 5];

	const NUMBER_FIELDS = [
		{ key: 'ramGb', label: 'RAM (GB)', icon: MemoryStick, step: 2 },
		{ key: 'vramGb', label: 'VRAM (GB)', icon: Gauge, step: 1 },
		{ key: 'storageGb', label: 'Free Storage (GB)', icon: HardDrive, step: 10 }
	] as const;

	function matchesPreset(id: PresetId): boolean {
		const preset = HARDWARE_TIER_PRESETS[id];
		return (Object.keys(preset) as Array<keyof PlayerSystemSpecs>).every(
			(key) => specs[key] === preset[key]
		);
	}

	function patch(change: Partial<PlayerSystemSpecs>) {
		onChange({ ...specs, ...change });
	}

	function setNumber(key: (typeof NUMBER_FIELDS)[number]['key'], raw: string) {
		const value = Number(raw);
		if (raw.trim() !== '' && Number.isFinite(value)) patch({ [key]: value });
	}
</script>

<div class={compact ? 'space-y-3 text-xs' : 'space-y-5'}>
	<div class="space-y-2">
		<span class="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
			Quick tier presets
		</span>
		<div class="grid gap-2 {compact ? 'grid-cols-3' : 'grid-cols-1 sm:grid-cols-3'}">
			{#each PRESETS as preset (preset.id)}
				{@const active = matchesPreset(preset.id)}
				<button
					type="button"
					onclick={() => onChange({ ...HARDWARE_TIER_PRESETS[preset.id] })}
					class="flex flex-col items-start rounded-xl border text-left transition-colors {compact
						? 'px-2.5 py-1.5'
						: 'px-3 py-2.5'} {active
						? 'border-secondary bg-secondary/15 text-foreground'
						: 'border-border/80 bg-background/50 text-foreground/85 hover:border-primary/60 hover:bg-primary/10'}"
				>
					<span class="text-xs font-semibold {active ? 'text-secondary' : 'text-foreground'}">
						{preset.label}
					</span>
					{#if !compact}
						<span class="mt-0.5 text-[11px] text-muted-foreground">{preset.summary}</span>
					{/if}
				</button>
			{/each}
		</div>
	</div>

	<div class="{compact ? 'space-y-3' : 'space-y-4 border-t border-border/60 pt-4'}">
		<label class="block space-y-1.5">
			<span class="flex items-center gap-1.5 text-xs font-medium text-foreground">
				<Monitor class="h-3.5 w-3.5 text-muted-foreground" />
				Operating System
			</span>
			<select
				value={specs.os}
				onchange={(event) => patch({ os: event.currentTarget.value })}
				class="w-full rounded-lg border border-border bg-input px-3 text-foreground focus:border-primary focus:outline-none {compact
					? 'py-1.5 text-xs'
					: 'py-2 text-sm'}"
			>
				{#each OS_OPTIONS as option (option)}
					<option value={option}>{option}</option>
				{/each}
				{#if !OS_OPTIONS.includes(specs.os)}
					<option value={specs.os}>{specs.os}</option>
				{/if}
			</select>
		</label>

		{#each [{ key: 'cpuTier', label: 'CPU Tier', icon: Cpu, names: CPU_TIER_LABELS }, { key: 'gpuTier', label: 'GPU Tier', icon: Gauge, names: GPU_TIER_LABELS }] as const as field (field.key)}
			<div class="space-y-1.5">
				<div class="flex items-center justify-between gap-2 text-xs">
					<span class="flex items-center gap-1.5 font-medium text-foreground">
						<field.icon class="h-3.5 w-3.5 text-muted-foreground" />
						{field.label}
					</span>
					<span class="truncate text-secondary">{field.names[specs[field.key]]}</span>
				</div>
				<div class="grid grid-cols-5 gap-1.5">
					{#each TIERS as tier (tier)}
						<button
							type="button"
							aria-pressed={specs[field.key] === tier}
							onclick={() => patch({ [field.key]: tier })}
							class="rounded-lg border py-1.5 text-xs font-semibold transition-colors {specs[
								field.key
							] === tier
								? 'border-primary bg-primary text-foreground'
								: 'border-border/80 bg-background/50 text-muted-foreground hover:border-primary/50 hover:text-foreground'}"
						>
							{tier}
						</button>
					{/each}
				</div>
			</div>
		{/each}

		<div class="grid gap-3 {compact ? 'grid-cols-3' : 'grid-cols-1 sm:grid-cols-3'}">
			{#each NUMBER_FIELDS as field (field.key)}
				<label class="space-y-1.5">
					<span class="flex items-center gap-1.5 text-xs font-medium text-foreground">
						<field.icon class="h-3.5 w-3.5 text-muted-foreground" />
						{field.label}
					</span>
					<input
						type="number"
						min={SPEC_LIMITS[field.key].min}
						max={SPEC_LIMITS[field.key].max}
						step={field.step}
						value={specs[field.key]}
						onchange={(event) => setNumber(field.key, event.currentTarget.value)}
						class="w-full rounded-lg border border-border bg-input px-3 py-1.5 text-sm text-foreground focus:border-primary focus:outline-none"
					/>
				</label>
			{/each}
		</div>
	</div>
</div>
