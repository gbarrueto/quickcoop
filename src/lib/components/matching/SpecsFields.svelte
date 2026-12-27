<script lang="ts">
	import Cpu from '@lucide/svelte/icons/cpu';
	import Gauge from '@lucide/svelte/icons/gauge';
	import HardDrive from '@lucide/svelte/icons/hard-drive';
	import MemoryStick from '@lucide/svelte/icons/memory-stick';
	import Monitor from '@lucide/svelte/icons/monitor';
	import Select from '$lib/components/Select.svelte';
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

	const osId = $props.id();
	let osOptions = $derived(
		(OS_OPTIONS.includes(specs.os) ? OS_OPTIONS : [...OS_OPTIONS, specs.os]).map((os) => ({
			value: os,
			label: os
		}))
	);

	type PresetId = 'low' | 'mid' | 'high';

	const PRESETS: Array<{ id: PresetId; label: () => string; summary: () => string }> = [
		{ id: 'low', label: m.specs_preset_low, summary: m.specs_preset_low_summary },
		{ id: 'mid', label: m.specs_preset_mid, summary: m.specs_preset_mid_summary },
		{ id: 'high', label: m.specs_preset_high, summary: m.specs_preset_high_summary }
	];

	const TIERS = [1, 2, 3, 4, 5];

	const TIER_FIELDS = [
		{
			key: 'cpuTier',
			label: m.specs_cpu_tier,
			icon: Cpu,
			names: [m.specs_cpu_1, m.specs_cpu_2, m.specs_cpu_3, m.specs_cpu_4, m.specs_cpu_5]
		},
		{
			key: 'gpuTier',
			label: m.specs_gpu_tier,
			icon: Gauge,
			names: [m.specs_gpu_1, m.specs_gpu_2, m.specs_gpu_3, m.specs_gpu_4, m.specs_gpu_5]
		}
	] as const;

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
		<div class="space-y-1.5">
			<label for={osId} class="flex items-center gap-1.5 text-xs font-medium text-foreground">
				<Monitor class="h-3.5 w-3.5 text-muted-foreground" />
				{m.specs_os_label()}
			</label>
			<Select
				id={osId}
				value={specs.os}
				options={osOptions}
				onchange={(os) => patch({ os })}
				size={compact ? 'sm' : 'md'}
				class="w-full"
			/>
		</div>

		{#each TIER_FIELDS as field (field.key)}
			<div class="space-y-1.5">
				<div class="flex items-center justify-between gap-2 text-xs">
					<span class="flex items-center gap-1.5 font-medium text-foreground">
						<field.icon class="h-3.5 w-3.5 text-muted-foreground" />
						{field.label()}
					</span>
					<span class="truncate text-secondary">{field.names[specs[field.key] - 1]?.() ?? ''}</span>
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
