import type { ParsedRequirements, PlayerSystemSpecs } from '../types';

export const OS_OPTIONS: readonly string[] = [
	'Windows 11 64-bit',
	'Windows 10 64-bit',
	'macOS 14 Sonoma',
	'Linux (Ubuntu / SteamOS)'
];

export const HARDWARE_TIER_PRESETS: Record<'low' | 'mid' | 'high', PlayerSystemSpecs> = {
	low: { os: 'Windows 10 64-bit', cpuTier: 2, gpuTier: 2, ramGb: 8, vramGb: 4, storageGb: 256 },
	mid: { os: 'Windows 11 64-bit', cpuTier: 3, gpuTier: 3, ramGb: 16, vramGb: 8, storageGb: 512 },
	high: { os: 'Windows 11 64-bit', cpuTier: 5, gpuTier: 5, ramGb: 32, vramGb: 16, storageGb: 1000 }
};

export const DEFAULT_PLAYER_SPECS: PlayerSystemSpecs = HARDWARE_TIER_PRESETS.mid;

/** Allowed range of each hardware field. */
export const SPEC_LIMITS = {
	tier: { min: 1, max: 5 },
	ramGb: { min: 2, max: 256 },
	vramGb: { min: 1, max: 64 },
	storageGb: { min: 10, max: 8000 }
} as const;

function clampTo(value: number, { min, max }: { min: number; max: number }): number {
	return Math.max(min, Math.min(max, Math.round(value)));
}

function clampTier(tier: number): number {
	return clampTo(tier, SPEC_LIMITS.tier);
}

/** Reads hardware specs from untrusted input, rounding and clamping every number into range. */
export function sanitizePlayerSpecs(value: unknown): PlayerSystemSpecs | null {
	if (typeof value !== 'object' || value === null) return null;
	const { os, cpuTier, gpuTier, ramGb, vramGb, storageGb } = value as Record<string, unknown>;
	const numbers = [cpuTier, gpuTier, ramGb, vramGb, storageGb];
	if (typeof os !== 'string' || !os.trim()) return null;
	if (!numbers.every((n): n is number => typeof n === 'number' && Number.isFinite(n))) return null;
	return {
		os,
		cpuTier: clampTier(cpuTier as number),
		gpuTier: clampTier(gpuTier as number),
		ramGb: clampTo(ramGb as number, SPEC_LIMITS.ramGb),
		vramGb: clampTo(vramGb as number, SPEC_LIMITS.vramGb),
		storageGb: clampTo(storageGb as number, SPEC_LIMITS.storageGb)
	};
}

function splitAlternatives(text: string): string[] {
	return text
		.split(/\s*(?:\/|\bor\b|,|\|)\s*/i)
		.map((part) => part.trim())
		.filter((part) => part.length > 0);
}

const CORE_WORD_TIERS: Record<string, number> = { octa: 4, hexa: 3, quad: 2, dual: 1 };

function tierByThreshold(
	value: number,
	thresholds: ReadonlyArray<readonly [number, number]>,
	fallback: number
): number {
	return thresholds.find(([min]) => value >= min)?.[1] ?? fallback;
}

function inferMinTier(
	text: string | undefined,
	inferSingle: (segment: string) => number | null
): number | null {
	if (!text?.trim()) return null;
	const tiers = splitAlternatives(text)
		.map(inferSingle)
		.filter((tier): tier is number => tier !== null);
	return tiers.length > 0 ? Math.min(...tiers) : inferSingle(text);
}

function inferSingleCpuTier(segment: string): number | null {
	const s = segment.toLowerCase();

	const ultra = s.match(/core\s*ultra\s*([579])/);
	if (ultra) return (Number(ultra[1]) + 1) / 2;

	const intelCore = s.match(/\bi([3579])(?:[\s-]+(\d{4,5}))?/);
	if (intelCore) {
		const family = Number(intelCore[1]);
		const gen = intelCore[2] ? Math.floor(Number(intelCore[2]) / 1000) : null;
		let base = (family + 1) / 2;
		if (gen !== null) {
			if (gen <= 3) base -= 2;
			else if (gen <= 7) base -= 1;
			else if (gen >= 13 && family >= 5) base += 1;
		}
		return clampTier(base);
	}

	const ryzen = s.match(/ryzen\s*([3579])(?:\s+(\d{4}))?/);
	if (ryzen) {
		const family = Number(ryzen[1]);
		const series = ryzen[2] ? Math.floor(Number(ryzen[2]) / 1000) : null;
		let base = (family + 1) / 2;
		if (series !== null) {
			if (series <= 2) base -= 1;
			else if (series >= 7 && family >= 5) base += 1;
		}
		if (s.includes('x3d')) base += 1;
		return clampTier(base);
	}

	const apple = s.match(/\bm([1-4])\b(?:\s*(pro|max|ultra))?/);
	if (apple) {
		let tier = Number(apple[1]) >= 3 ? 4 : 3;
		if (apple[2] === 'max' || apple[2] === 'ultra') tier += 1;
		return clampTier(tier);
	}

	if (/\bthreadripper\b/.test(s)) return 5;
	if (/\b(fx[\s-]*[4689]\d{3}|phenom|athlon|core\s*2|pentium|celeron|a[46810]{1,2}-)\b/.test(s)) {
		return 1;
	}
	if (/\bxeon\b/.test(s)) return 3;

	const coreCount = s.match(/(\d+)\s*[-\s]?core/);
	if (coreCount) {
		return tierByThreshold(
			Number(coreCount[1]),
			[
				[12, 5],
				[8, 4],
				[6, 3],
				[4, 2]
			],
			1
		);
	}
	const namedCores = s.match(/\b(octa|hexa|quad|dual)[-\s]?core\b/);
	if (namedCores) return CORE_WORD_TIERS[namedCores[1]];

	const ghz = s.match(/(\d+(?:\.\d+)?)\s*ghz/);
	if (ghz) {
		return tierByThreshold(
			Number(ghz[1]),
			[
				[3.6, 3],
				[2.6, 2]
			],
			1
		);
	}

	return null;
}

export const inferCpuTier = (text?: string) => inferMinTier(text, inferSingleCpuTier);

function inferSingleGpuTier(segment: string): number | null {
	const s = segment.toLowerCase();

	const rtx = s.match(/\brtx\s*(\d{4})\b/);
	if (rtx) {
		const model = Number(rtx[1]);
		const series = Math.floor(model / 100);
		const perf = model % 100;
		if (series >= 50) return perf >= 70 ? 5 : 4;
		if (series >= 40) return perf >= 80 ? 5 : perf >= 70 ? 4 : 3;
		if (series >= 30) return perf >= 80 ? 4 : perf >= 60 ? 3 : 2;
		return perf >= 80 ? 4 : 3;
	}

	const gtx = s.match(/\bgtx\s*(\d{3,4})\b/);
	if (gtx) {
		return tierByThreshold(
			Number(gtx[1]),
			[
				[1660, 3],
				[1650, 2],
				[1070, 3],
				[1050, 2],
				[970, 2]
			],
			1
		);
	}

	if (/\b(gt\s*\d{3,4}|geforce\s*[4-9]\d{2,3}|quadro|mx\d{3})\b/.test(s)) {
		return 1;
	}

	const rx = s.match(/\brx\s*(\d{3,4})\b/);
	if (rx) {
		return tierByThreshold(
			Number(rx[1]),
			[
				[9000, 4],
				[7900, 5],
				[7700, 4],
				[7600, 3],
				[6800, 4],
				[6600, 3],
				[6400, 2],
				[5600, 3],
				[5500, 2],
				[1000, 1],
				[570, 2],
				[500, 1],
				[470, 2]
			],
			1
		);
	}

	if (/\bvega\s*(56|64)\b/.test(s)) return 2;
	if (/\b(r9\s*[23][89]0|r9\s*fury)\b/.test(s)) return 2;
	if (/\b(r[579]\s*\d{3}|hd\s*\d{4}|radeon\s*vega)\b/.test(s)) return 1;

	const arc = s.match(/\barc\s*([ab])(\d{3})\b/);
	if (arc) {
		return Number(arc[2]) >= 750 || arc[1] === 'b' ? 3 : 2;
	}
	if (/\b(iris\s*xe|uhd\s*graphics|intel\s*hd|integrated)\b/.test(s)) return 1;

	const vram = s.match(/(\d+)\s*gb/);
	if (vram) {
		return tierByThreshold(
			Number(vram[1]),
			[
				[12, 4],
				[8, 3],
				[4, 2]
			],
			1
		);
	}

	if (/\b(directx|dx1[012]|opengl|vulkan|shader\s*model)\b/.test(s)) {
		return 1;
	}

	return null;
}

export const inferGpuTier = (text?: string) => inferMinTier(text, inferSingleGpuTier);

type OsFamily = 'windows' | 'macos' | 'linux';

function detectOsFamilies(text: string): Set<OsFamily> {
	const s = text.toLowerCase();
	const families = new Set<OsFamily>();
	if (/\b(windows|win\s*\d+|win\s*xp|win\s*vista)\b/.test(s)) families.add('windows');
	if (/\b(mac\s*os|macos|os\s*x|osx|darwin)\b/.test(s)) families.add('macos');
	if (/\b(linux|ubuntu|steamos|debian|fedora|arch|mint)\b/.test(s)) families.add('linux');
	return families;
}

function parseWindowsVersion(text: string): number | null {
	const s = text.toLowerCase();
	const numMatch = s.match(/\b(?:windows|win)\s*(11|10|8\.1|8|7)\b/);
	if (numMatch) return Number(numMatch[1]);
	if (/\bvista\b/.test(s)) return 6;
	if (/\bxp\b/.test(s)) return 5;
	return null;
}

function parseMacVersion(text: string): number | null {
	const match = text.toLowerCase().match(/(?:mac\s*os|macos|os\s*x|osx)\s*(\d+(?:\.\d+)?)/);
	return match ? Number(match[1]) : null;
}

function meetsMinVersion(
	requiredOs: string,
	playerOs: string,
	parse: (text: string) => number | null
): boolean {
	const reqVer = parse(requiredOs);
	const playerVer = parse(playerOs);
	return reqVer === null || playerVer === null || playerVer >= reqVer;
}

export function osMatchesPlayer(requiredOs: string | undefined, playerOs: string): boolean {
	if (!requiredOs || !requiredOs.trim()) return true;

	const reqFamilies = detectOsFamilies(requiredOs);
	if (reqFamilies.size === 0) return true;

	const playerFamilies = detectOsFamilies(playerOs);
	if (playerFamilies.size === 0) return true;

	const matchingFamily = Array.from(playerFamilies).find((family) => reqFamilies.has(family));
	if (!matchingFamily) return false;

	if (matchingFamily === 'windows') {
		const reqRequires64 = /\b(64[-\s]?bit|x64)\b/i.test(requiredOs);
		const playerIs32Only =
			/\b(32[-\s]?bit|x86)\b/i.test(playerOs) && !/\b(64[-\s]?bit|x64)\b/i.test(playerOs);
		if (reqRequires64 && playerIs32Only) return false;
		return meetsMinVersion(requiredOs, playerOs, parseWindowsVersion);
	}

	if (matchingFamily === 'macos') {
		return meetsMinVersion(requiredOs, playerOs, parseMacVersion);
	}

	return true;
}

function minNum(actual: number, required?: number): boolean | null {
	return typeof required === 'number' && required > 0 ? actual >= required : null;
}

export function evaluateParticipantCompatibility(
	specs: PlayerSystemSpecs,
	requirements: ParsedRequirements
): {
	allChecksPass: boolean;
	failedLabels: string[];
	checks: Array<{ key: string; label: string; pass: boolean }>;
} {
	const reqCpu = inferCpuTier(requirements.processor);
	const reqGpu = inferGpuTier(requirements.graphics);

	const entries: Array<readonly [string, string, boolean | null]> = [
		['os', 'OS', requirements.os?.trim() ? osMatchesPlayer(requirements.os, specs.os) : null],
		['cpu', 'CPU', reqCpu !== null ? specs.cpuTier >= reqCpu : null],
		['gpu', 'GPU', reqGpu !== null ? specs.gpuTier >= reqGpu : null],
		['ram', 'RAM', minNum(specs.ramGb, requirements.memoryGb)],
		['vram', 'VRAM', minNum(specs.vramGb, requirements.vramGb)],
		['storage', 'Storage', minNum(specs.storageGb, requirements.storageGb)]
	];

	const checks = entries.flatMap(([key, label, pass]) =>
		pass === null ? [] : [{ key, label, pass }]
	);
	const failedLabels = checks.filter((check) => !check.pass).map((check) => check.label);
	return {
		allChecksPass: failedLabels.length === 0,
		failedLabels,
		checks
	};
}

/** Whether parsed requirements carry anything to show; an object with only empty fields does not. */
export function hasRequirementDetails(
	req: ParsedRequirements | null | undefined
): req is ParsedRequirements {
	return Boolean(req && Object.values(req).some(Boolean));
}
