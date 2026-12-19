// Fails when a shipped file of QCoop Connector changed since <base-ref> but the manifest version
// did not go up: the Chrome Web Store refuses a package whose version it already has.
// Usage: node addon/check-version.mjs <base-ref>

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SHIPPED_FILES } from './shipped-files.mjs';

const base = process.argv[2];
if (!base) {
	console.error('Usage: node addon/check-version.mjs <base-ref>');
	process.exit(1);
}

const source = dirname(fileURLToPath(import.meta.url));

/** The file at `base`, or null when it does not exist there. */
function atBase(file) {
	try {
		return execFileSync('git', ['show', `${base}:addon/${file}`], {
			encoding: 'utf8',
			stdio: ['ignore', 'pipe', 'ignore']
		});
	} catch {
		return null;
	}
}

/** The manifest without its version, so a version bump alone is not a change. */
function withoutVersion(text) {
	const { version: _version, ...rest } = JSON.parse(text);
	return JSON.stringify(rest);
}

function compareVersions(a, b) {
	const pa = a.split('.').map(Number);
	const pb = b.split('.').map(Number);
	for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
		const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
		if (diff !== 0) return diff;
	}
	return 0;
}

const baseManifest = atBase('manifest.json');
if (baseManifest === null) process.exit(0);

const changed = SHIPPED_FILES.filter((file) => {
	const now = readFileSync(join(source, file), 'utf8');
	const before = atBase(file);
	if (before === null) return true;
	return file === 'manifest.json' ? withoutVersion(now) !== withoutVersion(before) : now !== before;
});

const headVersion = JSON.parse(readFileSync(join(source, 'manifest.json'), 'utf8')).version;
const baseVersion = JSON.parse(baseManifest).version;

if (changed.length > 0 && compareVersions(headVersion, baseVersion) <= 0) {
	console.error(
		`QCoop Connector changed (${changed.join(', ')}) but its version is still ${headVersion}. ` +
			`Raise "version" in addon/manifest.json above ${baseVersion}.`
	);
	process.exit(1);
}
console.log(
	changed.length > 0
		? `QCoop Connector ${baseVersion} -> ${headVersion}: ${changed.join(', ')}`
		: 'QCoop Connector unchanged.'
);
