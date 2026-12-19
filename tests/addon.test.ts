import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

function sourceFiles(dir: string): string[] {
	return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
		const path = join(dir, entry.name);
		if (entry.isDirectory()) return entry.name === 'paraglide' ? [] : sourceFiles(path);
		return /\.(ts|svelte)$/.test(entry.name) ? [path] : [];
	});
}

describe('QCoop Connector contract', () => {
	it('announces every feature the app checks for', () => {
		const contentApp = readFileSync('addon/content-app.js', 'utf8');
		const announced = JSON.parse(
			(contentApp.match(/const FEATURES = (\[[^\]]*\])/)?.[1] ?? '[]').replaceAll("'", '"')
		) as string[];
		const checked = new Set(
			sourceFiles('src').flatMap((file) =>
				[...readFileSync(file, 'utf8').matchAll(/features\.includes\('([^']+)'\)/g)].map(
					(match) => match[1]
				)
			)
		);

		expect(announced.length).toBeGreaterThan(0);
		expect(checked.size).toBeGreaterThan(0);
		expect([...checked].filter((feature) => !announced.includes(feature))).toEqual([]);
	});
});
