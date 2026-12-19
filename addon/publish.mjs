// Uploads a QCoop Connector package to the Chrome Web Store and submits it for review.
// Usage: node addon/publish.mjs <package.zip>
// Env: CWS_CLIENT_ID, CWS_CLIENT_SECRET, CWS_REFRESH_TOKEN, CWS_PUBLISHER_ID, CWS_ITEM_ID

import { readFileSync } from 'node:fs';

const API = 'https://chromewebstore.googleapis.com';
const POLL_MS = 5_000;
const POLL_TRIES = 24;

const zipPath = process.argv[2];
const env = Object.fromEntries(
	[
		'CWS_CLIENT_ID',
		'CWS_CLIENT_SECRET',
		'CWS_REFRESH_TOKEN',
		'CWS_PUBLISHER_ID',
		'CWS_ITEM_ID'
	].map((name) => [name, process.env[name]])
);
const missing = Object.keys(env).filter((name) => !env[name]);
if (!zipPath || missing.length > 0) {
	console.error(
		`Usage: node addon/publish.mjs <package.zip>${missing.length ? `\nMissing: ${missing.join(', ')}` : ''}`
	);
	process.exit(1);
}

const item = `publishers/${env.CWS_PUBLISHER_ID}/items/${env.CWS_ITEM_ID}`;

/** Fails with the status and the API's error body; the access token is never part of it. */
async function call(url, init) {
	const res = await fetch(url, init);
	const body = await res.json().catch(() => ({}));
	if (!res.ok)
		throw new Error(
			`${init.method} ${new URL(url).pathname} -> ${res.status} ${JSON.stringify(body.error ?? body)}`
		);
	return body;
}

const { access_token: token } = await call('https://oauth2.googleapis.com/token', {
	method: 'POST',
	body: new URLSearchParams({
		client_id: env.CWS_CLIENT_ID,
		client_secret: env.CWS_CLIENT_SECRET,
		refresh_token: env.CWS_REFRESH_TOKEN,
		grant_type: 'refresh_token'
	})
});
const auth = { Authorization: `Bearer ${token}` };

const upload = await call(`${API}/upload/v2/${item}:upload`, {
	method: 'POST',
	headers: auth,
	body: readFileSync(zipPath)
});
let state = upload.uploadState;
// The docs name the pending state both ways.
for (
	let i = 0;
	(state === 'IN_PROGRESS' || state === 'UPLOAD_IN_PROGRESS') && i < POLL_TRIES;
	i++
) {
	await new Promise((resolve) => setTimeout(resolve, POLL_MS));
	const status = await call(`${API}/v2/${item}:fetchStatus`, { method: 'GET', headers: auth });
	state = status.lastAsyncUploadState;
}
if (state !== 'SUCCEEDED') throw new Error(`Upload ended as ${state}`);
console.log(`Uploaded ${upload.crxVersion ?? 'package'}.`);

const published = await call(`${API}/v2/${item}:publish`, {
	method: 'POST',
	headers: { ...auth, 'Content-Type': 'application/json' },
	body: JSON.stringify({ publishType: 'DEFAULT_PUBLISH' })
});
console.log(`Submitted: ${published.state}.`);
for (const warning of published.warningInfo?.warnings ?? []) {
	console.warn(`Warning: ${warning.reason} ${warning.description}`);
}
