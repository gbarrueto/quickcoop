import type { ParsedRequirements, PlayerSystemSpecs } from '../types';

export const OS_OPTIONS: readonly string[] = [
	'Windows 11 64-bit',
	'Windows 10 64-bit',
	'macOS 14 Sonoma',
	'Linux (Ubuntu / SteamOS)'
];

export const DEFAULT_PLAYER_SPECS: PlayerSystemSpecs = {
	os: 'Windows 11 64-bit',
	cpuTier: 3,
	gpuTier: 3,
	ramGb: 16,
	vramGb: 8,
	storageGb: 512
};

export const HARDWARE_TIER_PRESETS: Record<'low' | 'mid' | 'high', PlayerSystemSpecs> = {
	low: {
		os: 'Windows 10 64-bit',
		cpuTier: 2,
		gpuTier: 2,
		ramGb: 8,
		vramGb: 4,
		storageGb: 256
	},
	mid: {
		...DEFAULT_PLAYER_SPECS
	},
	high: {
		os: 'Windows 11 64-bit',
		cpuTier: 5,
		gpuTier: 5,
		ramGb: 32,
		vramGb: 16,
		storageGb: 1000
	}
};

/** Allowed range of each hardware field, shared by the forms, the browser copy and the server. */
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

function inferSingleCpuTier(segment: string): number | null {
	const s = segment.toLowerCase();

	// Intel Core Ultra
	const ultra = s.match(/core\s*ultra\s*([579])/);
	if (ultra) {
		const level = Number(ultra[1]);
		return level >= 9 ? 5 : level >= 7 ? 4 : 3;
	}

	// Intel Core i3/i5/i7/i9 with optional model/generation number
	const intelCore = s.match(/\bi([3579])(?:[\s-]+(\d{4,5}))?/);
	if (intelCore) {
		const family = Number(intelCore[1]);
		const model = intelCore[2] ? Number(intelCore[2]) : null;
		const gen = model !== null ? Math.floor(model / 1000) : null;

		let base = family === 3 ? 2 : family === 5 ? 3 : family === 7 ? 4 : 5;
		if (gen !== null) {
			if (gen <= 3) base -= 2;
			else if (gen <= 7) base -= 1;
			else if (gen >= 13 && family >= 5) base += 1;
		}
		return clampTier(base);
	}

	// AMD Ryzen 3/5/7/9 with optional series number
	const ryzen = s.match(/ryzen\s*([3579])(?:\s+(\d{4}))?/);
	if (ryzen) {
		const family = Number(ryzen[1]);
		const model = ryzen[2] ? Number(ryzen[2]) : null;
		const series = model ? Math.floor(model / 1000) : null;

		let base = family === 3 ? 2 : family === 5 ? 3 : family === 7 ? 4 : 5;
		if (series !== null) {
			if (series <= 2) base -= 1;
			else if (series >= 7 && family >= 5) base += 1;
		}
		if (s.includes('x3d')) base += 1;
		return clampTier(base);
	}

	// Apple Silicon
	const apple = s.match(/\bm([1-4])\b(?:\s*(pro|max|ultra))?/);
	if (apple) {
		const gen = Number(apple[1]);
		const suffix = apple[2];
		let tier = gen >= 3 ? 4 : 3;
		if (suffix === 'max' || suffix === 'ultra') tier += 1;
		return clampTier(tier);
	}

	if (/\bthreadripper\b/.test(s)) return 5;
	if (/\b(fx[\s-]*[4689]\d{3}|phenom|athlon|core\s*2|pentium|celeron|a[46810]{1,2}-)\b/.test(s)) {
		return 1;
	}
	if (/\bxeon\b/.test(s)) return 3;

	// Core count fallback
	const coreCount = s.match(/(\d+)\s*[-\s]?core/);
	if (coreCount) {
		const cores = Number(coreCount[1]);
		if (cores >= 12) return 5;
		if (cores >= 8) return 4;
		if (cores >= 6) return 3;
		if (cores >= 4) return 2;
		return 1;
	}
	if (/\bocta[-\s]?core\b/.test(s)) return 4;
	if (/\bhexa[-\s]?core\b/.test(s)) return 3;
	if (/\bquad[-\s]?core\b/.test(s)) return 2;
	if (/\bdual[-\s]?core\b/.test(s)) return 1;

	// Clock speed fallback
	const ghz = s.match(/(\d+(?:\.\d+)?)\s*ghz/);
	if (ghz) {
		const speed = Number(ghz[1]);
		if (speed >= 3.6) return 3;
		if (speed >= 2.6) return 2;
		return 1;
	}

	return null;
}

export function inferCpuTier(text?: string): number | null {
	if (!text || !text.trim()) return null;
	const tiers = splitAlternatives(text)
		.map(inferSingleCpuTier)
		.filter((tier): tier is number => tier !== null);

	if (tiers.length > 0) return Math.min(...tiers);
	return inferSingleCpuTier(text);
}

function inferSingleGpuTier(segment: string): number | null {
	const s = segment.toLowerCase();

	// NVIDIA RTX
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

	// NVIDIA GTX
	const gtx = s.match(/\bgtx\s*(\d{3,4})\b/);
	if (gtx) {
		const model = Number(gtx[1]);
		if (model >= 1660) return 3;
		if (model >= 1650) return 2;
		if (model >= 1070) return 3;
		if (model >= 1050) return 2;
		if (model >= 970) return 2;
		return 1;
	}

	if (/\b(gt\s*\d{3,4}|geforce\s*[4-9]\d{2,3}|quadro|mx\d{3})\b/.test(s)) {
		return 1;
	}

	// AMD Radeon RX
	const rx = s.match(/\brx\s*(\d{3,4})\b/);
	if (rx) {
		const model = Number(rx[1]);
		if (model >= 9000) return 4;
		if (model >= 7900) return 5;
		if (model >= 7700) return 4;
		if (model >= 7600) return 3;
		if (model >= 6800) return 4;
		if (model >= 6600) return 3;
		if (model >= 6400) return 2;
		if (model >= 5600) return 3;
		if (model >= 5500) return 2;
		if ((model >= 570 && model < 1000) || (model >= 470 && model < 500)) return 2;
		return 1;
	}

	if (/\bvega\s*(56|64)\b/.test(s)) return 2;
	if (/\b(r9\s*[23][89]0|r9\s*fury)\b/.test(s)) return 2;
	if (/\b(r[579]\s*\d{3}|hd\s*\d{4}|radeon\s*vega)\b/.test(s)) return 1;

	// Intel Arc / Integrated
	const arc = s.match(/\barc\s*([ab])(\d{3})\b/);
	if (arc) {
		const model = Number(arc[2]);
		return model >= 750 || arc[1] === 'b' ? 3 : 2;
	}
	if (/\b(iris\s*xe|uhd\s*graphics|intel\s*hd|integrated)\b/.test(s)) return 1;

	// VRAM fallback
	const vram = s.match(/(\d+)\s*gb/);
	if (vram) {
		const gb = Number(vram[1]);
		if (gb >= 12) return 4;
		if (gb >= 8) return 3;
		if (gb >= 4) return 2;
		return 1;
	}

	if (/\b(directx|dx1[012]|opengl|vulkan|shader\s*model)\b/.test(s)) {
		return 1;
	}

	return null;
}

export function inferGpuTier(text?: string): number | null {
	if (!text || !text.trim()) return null;
	const tiers = splitAlternatives(text)
		.map(inferSingleGpuTier)
		.filter((tier): tier is number => tier !== null);

	if (tiers.length > 0) return Math.min(...tiers);
	return inferSingleGpuTier(text);
}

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

		const reqVer = parseWindowsVersion(requiredOs);
		const playerVer = parseWindowsVersion(playerOs);
		if (reqVer !== null && playerVer !== null && playerVer < reqVer) {
			return false;
		}
	}

	if (matchingFamily === 'macos') {
		const reqVer = parseMacVersion(requiredOs);
		const playerVer = parseMacVersion(playerOs);
		if (reqVer !== null && playerVer !== null && playerVer < reqVer) {
			return false;
		}
	}

	return true;
}

export function evaluateParticipantCompatibility(
	specs: PlayerSystemSpecs,
	requirements: ParsedRequirements
): {
	allChecksPass: boolean;
	failedLabels: string[];
	checks: Array<{ key: string; label: string; pass: boolean }>;
} {
	const checks: Array<{ key: string; label: string; pass: boolean }> = [];

	if (requirements.os && requirements.os.trim().length > 0) {
		checks.push({
			key: 'os',
			label: 'OS',
			pass: osMatchesPlayer(requirements.os, specs.os)
		});
	}

	const requiredCpuTier = inferCpuTier(requirements.processor);
	if (requiredCpuTier !== null) {
		checks.push({
			key: 'cpu',
			label: 'CPU',
			pass: specs.cpuTier >= requiredCpuTier
		});
	}

	const requiredGpuTier = inferGpuTier(requirements.graphics);
	if (requiredGpuTier !== null) {
		checks.push({
			key: 'gpu',
			label: 'GPU',
			pass: specs.gpuTier >= requiredGpuTier
		});
	}

	if (typeof requirements.memoryGb === 'number' && requirements.memoryGb > 0) {
		checks.push({
			key: 'ram',
			label: 'RAM',
			pass: specs.ramGb >= requirements.memoryGb
		});
	}

	if (typeof requirements.vramGb === 'number' && requirements.vramGb > 0) {
		checks.push({
			key: 'vram',
			label: 'VRAM',
			pass: specs.vramGb >= requirements.vramGb
		});
	}

	if (typeof requirements.storageGb === 'number' && requirements.storageGb > 0) {
		checks.push({
			key: 'storage',
			label: 'Storage',
			pass: specs.storageGb >= requirements.storageGb
		});
	}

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
	if (!req) return false;
	return Boolean(
		req.os ||
		req.processor ||
		req.graphics ||
		req.memoryGb ||
		req.storageGb ||
		req.vramGb ||
		req.rawText
	);
}
