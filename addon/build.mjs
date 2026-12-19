// Builds QCoop Connector from this folder into build/: `prod` is what goes to the Chrome Web Store,
// `dev` is a local-only copy for http://localhost:5173 with its own name, icon and popup notice.
// Usage: node addon/build.mjs <prod|dev>

import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

const PROD_APP = 'https://quickcoop.me';
const DEV_APP = 'http://localhost:5173';
const DEV_COLOR = [245, 158, 11];

const mode = process.argv[2];
if (mode !== 'prod' && mode !== 'dev') {
	console.error('Usage: node addon/build.mjs <prod|dev>');
	process.exit(1);
}

const source = dirname(fileURLToPath(import.meta.url));
const out = join(source, '..', 'build', mode === 'prod' ? 'addon' : 'addon-dev');
const manifest = JSON.parse(readFileSync(join(source, 'manifest.json'), 'utf8'));

/** Replaces `from` once, failing the build when the source no longer has it. */
function replaceOnce(text, from, to, file) {
	if (text.split(from).length !== 2) throw new Error(`${file}: expected "${from}" exactly once`);
	return text.replace(from, to);
}

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
for (const file of [
	'background.js',
	'content-app.js',
	'content-epic.js',
	'popup.html',
	'popup.css',
	'manifest.json'
]) {
	cpSync(join(source, file), join(out, file));
}

if (mode === 'dev') {
	const swap = (value) =>
		replaceOnce(JSON.stringify(value), `${PROD_APP}/*`, `${DEV_APP}/*`, 'manifest.json');
	manifest.name = 'QCoop Connector (DEV)';
	manifest.version_name = `${manifest.version}-dev`;
	manifest.description = `Development build for QuickCoop on ${DEV_APP}. Not for publishing.`;
	manifest.action.default_title = 'QCoop Connector (DEV)';
	manifest.host_permissions = JSON.parse(swap(manifest.host_permissions));
	manifest.content_scripts = JSON.parse(swap(manifest.content_scripts));
	manifest.icons = { 128: 'icon-dev.png' };
	manifest.action.default_icon = { 128: 'icon-dev.png' };
	writeFileSync(join(out, 'manifest.json'), `${JSON.stringify(manifest, null, '\t')}\n`);

	let popup = readFileSync(join(source, 'popup.html'), 'utf8');
	popup = replaceOnce(popup, `${PROD_APP}/lobby`, `${DEV_APP}/lobby`, 'popup.html');
	popup = replaceOnce(
		popup,
		'<h1>QCoop Connector</h1>',
		`<h1>QCoop Connector (DEV)</h1>
			<p class="dev">
				Development build. It works only with QuickCoop running on ${DEV_APP}. Do not publish it.
			</p>`,
		'popup.html'
	);
	writeFileSync(join(out, 'popup.html'), popup);

	const css = readFileSync(join(source, 'popup.css'), 'utf8');
	writeFileSync(
		join(out, 'popup.css'),
		`${css}
.dev {
	padding: 8px 10px;
	border-radius: 8px;
	background: rgb(${DEV_COLOR.join(' ')});
	color: oklch(0.12 0.02 270);
	font-weight: 600;
}
`
	);

	const background = readFileSync(join(source, 'background.js'), 'utf8');
	writeFileSync(
		join(out, 'background.js'),
		`${background}
chrome.action.setBadgeText({ text: 'DEV' });
chrome.action.setBadgeBackgroundColor({ color: '#${DEV_COLOR.map((c) => c.toString(16).padStart(2, '0')).join('')}' });
`
	);

	writeFileSync(join(out, 'icon-dev.png'), devIcon(128));
}

console.log(`QCoop Connector ${manifest.version} (${mode}) -> ${out}`);

/** An amber square with "DEV" in dark block letters, as a PNG. */
function devIcon(size) {
	const glyphs = {
		D: ['11110', '10001', '10001', '10001', '10001', '10001', '11110'],
		E: ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
		V: ['10001', '10001', '10001', '10001', '10001', '01010', '00100']
	};
	const ink = [20, 20, 32];
	const scale = Math.floor(size / 24);
	const textWidth = (3 * 5 + 2) * scale;
	const left = Math.floor((size - textWidth) / 2);
	const top = Math.floor((size - 7 * scale) / 2);
	const border = Math.max(2, Math.floor(size / 16));

	const pixel = (x, y) => {
		if (x < border || y < border || x >= size - border || y >= size - border) return ink;
		const gx = Math.floor((x - left) / scale);
		const gy = Math.floor((y - top) / scale);
		if (gy < 0 || gy >= 7 || gx < 0) return DEV_COLOR;
		const letter = 'DEV'[Math.floor(gx / 6)];
		const column = gx % 6;
		if (!letter || column === 5) return DEV_COLOR;
		return glyphs[letter][gy][column] === '1' ? ink : DEV_COLOR;
	};

	const rows = Buffer.alloc(size * (size * 3 + 1));
	for (let y = 0; y < size; y++) {
		rows[y * (size * 3 + 1)] = 0;
		for (let x = 0; x < size; x++) {
			const [r, g, b] = pixel(x, y);
			const at = y * (size * 3 + 1) + 1 + x * 3;
			rows[at] = r;
			rows[at + 1] = g;
			rows[at + 2] = b;
		}
	}
	const header = Buffer.alloc(13);
	header.writeUInt32BE(size, 0);
	header.writeUInt32BE(size, 4);
	header.set([8, 2, 0, 0, 0], 8);
	return Buffer.concat([
		Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
		pngChunk('IHDR', header),
		pngChunk('IDAT', deflateSync(rows)),
		pngChunk('IEND', Buffer.alloc(0))
	]);
}

function pngChunk(type, data) {
	const length = Buffer.alloc(4);
	length.writeUInt32BE(data.length);
	const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
	const crc = Buffer.alloc(4);
	crc.writeUInt32BE(crc32(body));
	return Buffer.concat([length, body, crc]);
}

function crc32(bytes) {
	let crc = 0xffffffff;
	for (const byte of bytes) {
		crc ^= byte;
		for (let k = 0; k < 8; k++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
	}
	return (crc ^ 0xffffffff) >>> 0;
}
