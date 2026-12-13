import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadLocalState, saveLocalState } from '../src/lib/domain/local-state';
import {
	evaluateParticipantCompatibility,
	HARDWARE_TIER_PRESETS,
	inferCpuTier,
	inferGpuTier,
	osMatchesPlayer
} from '../src/lib/domain/specs';
import type { ParsedRequirements, PlayerSystemSpecs } from '../src/lib/types';

describe('specs & hardware compatibility', () => {
	it('inferCpuTier takes the minimum tier across alternative CPUs and falls back to cores/GHz', () => {
		expect(inferCpuTier('Intel Core i7-12700 or AMD Ryzen 5 2600')).toBe(2);
		expect(inferCpuTier('8-core CPU')).toBe(4);
		expect(inferCpuTier('3.8 GHz Processor')).toBe(3);
		expect(inferCpuTier('')).toBeNull();
	});

	it('inferGpuTier takes the minimum tier across alternative GPUs', () => {
		expect(inferGpuTier('NVIDIA GTX 1060 / AMD RX 7900 XT')).toBe(2);
		expect(inferGpuTier('8 GB VRAM GPU')).toBe(3);
		expect(inferGpuTier('')).toBeNull();
	});

	it('osMatchesPlayer enforces OS family, minimum version, and 64-bit architecture', () => {
		expect(osMatchesPlayer('Windows 10 64-bit', 'Windows 11 64-bit')).toBe(true);
		expect(osMatchesPlayer('Windows 10 64-bit', 'Windows 7 64-bit')).toBe(false);
		expect(osMatchesPlayer('Windows 10 64-bit', 'Windows 10 32-bit')).toBe(false);
		expect(osMatchesPlayer('Windows 10 / Ubuntu Linux', 'Ubuntu Linux')).toBe(true);
		expect(osMatchesPlayer('macOS 14.0', 'macOS 12.6')).toBe(false);
	});

	describe('evaluateParticipantCompatibility', () => {
		const demandingGame: ParsedRequirements = {
			os: 'Windows 10 64-bit',
			processor: 'Intel Core i5-12400F',
			graphics: 'NVIDIA GeForce RTX 3060',
			memoryGb: 16,
			vramGb: 8,
			storageGb: 100
		};

		it('passes all checks when specs meet every minimum requirement', () => {
			const res = evaluateParticipantCompatibility(HARDWARE_TIER_PRESETS.mid, demandingGame);
			expect(res.allChecksPass).toBe(true);
			expect(res.failedLabels).toEqual([]);
		});

		it('flags every failing hardware dimension when specs fall below requirements', () => {
			const weakSpecs: PlayerSystemSpecs = {
				os: 'macOS 14',
				cpuTier: 1,
				gpuTier: 1,
				ramGb: 4,
				vramGb: 2,
				storageGb: 50
			};

			const res = evaluateParticipantCompatibility(weakSpecs, demandingGame);
			expect(res.allChecksPass).toBe(false);
			expect(res.failedLabels).toEqual(['OS', 'CPU', 'GPU', 'RAM', 'VRAM', 'Storage']);
		});
	});
});

describe('saved hardware specs', () => {
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it('clamps specs saved in the browser into the ranges the form allows', () => {
		const storage = new Map<string, string>();
		vi.stubGlobal('window', {
			localStorage: {
				getItem: (key: string) => storage.get(key) ?? null,
				setItem: (key: string, value: string) => storage.set(key, value),
				removeItem: (key: string) => storage.delete(key)
			}
		});
		saveLocalState({
			playerSpecs: {
				os: 'Windows 11 64-bit',
				cpuTier: 9,
				gpuTier: 0,
				ramGb: 0.5,
				vramGb: 500,
				storageGb: 3.4
			}
		});

		expect(loadLocalState().playerSpecs).toEqual({
			os: 'Windows 11 64-bit',
			cpuTier: 5,
			gpuTier: 1,
			ramGb: 2,
			vramGb: 64,
			storageGb: 10
		});
	});
});
