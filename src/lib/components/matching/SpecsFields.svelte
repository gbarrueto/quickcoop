<script lang="ts">
	import { Cpu, Gauge, HardDrive, MemoryStick, Monitor } from '@lucide/svelte';
	import { HARDWARE_TIER_PRESETS, OS_OPTIONS, SPEC_LIMITS } from '$lib/domain/specs';
	import * as m from '$lib/paraglide/messages.js';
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

	const CPU_TIER_LABELS: Record<number, () => string> = {
		1: m.specs_cpu_1,
		2: m.specs_cpu_2,
		3: m.specs_cpu_3,
		4: m.specs_cpu_4,
		5: m.specs_cpu_5
	};

	const GPU_TIER_LABELS: Record<number, () => string> = {
		1: m.specs_gpu_1,
		2: m.specs_gpu_2,
		3: m.specs_gpu_3,
		4: m.specs_gpu_4,
		5: m.specs_gpu_5
	};

	const PRESETS: Array<{ id: PresetId; label: () => string; summary: () => string }> = [
		{ id: 'low', label: m.specs_preset_low, summary: m.specs_preset_low_summary },
		{ id: 'mid', label: m.specs_preset_mid, summary: m.specs_preset_mid_summary },
		{ id: 'high', label: m.specs_preset_high, summary: m.specs_preset_high_summary }
	];

	const TIERS = [1, 2, 3, 4, 5];

	const NUMBER_FIELDS = [
		{ key: 'ramGb', label: m.specs_ram_label, icon: MemoryStick, step: 2 },
		{ key: 'vramGb', label: m.specs_vram_label, icon: Gauge, step: 1 },
		{ key: 'storageGb', label: m.specs_storage_label, icon: HardDrive, step: 10 }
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
			{m.specs_presets_heading()}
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
						{preset.label()}
					</span>
					{#if !compact}
						<span class="mt-0.5 text-[11px] text-muted-foreground">{preset.summary()}</span>
					{/if}
				</button>
			{/each}
		</div>
	</div>

	<div class="{compact ? 'space-y-3' : 'space-y-4 border-t border-border/60 pt-4'}">
		<label class="block space-y-1.5">
			<span class="flex items-center gap-1.5 text-xs font-medium text-foreground">
				<Monitor class="h-3.5 w-3.5 text-muted-foreground" />
				{m.specs_os_label()}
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

		{#each [{ key: 'cpuTier', label: m.specs_cpu_tier, icon: Cpu, names: CPU_TIER_LABELS }, { key: 'gpuTier', label: m.specs_gpu_tier, icon: Gauge, names: GPU_TIER_LABELS }] as const as field (field.key)}
			<div class="space-y-1.5">
				<div class="flex items-center justify-between gap-2 text-xs">
					<span class="flex items-center gap-1.5 font-medium text-foreground">
						<field.icon class="h-3.5 w-3.5 text-muted-foreground" />
						{field.label()}
					</span>
					<span class="truncate text-secondary">{field.names[specs[field.key]]()}</span>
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
						{field.label()}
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
