import { paraglideVitePlugin } from '@inlang/paraglide-js';
import { sveltekit } from '@sveltejs/kit/vite';
import tailwindcss from '@tailwindcss/vite';
import icons from 'unplugin-icons/vite';
import { loadEnv } from 'vite';
import { defineConfig } from 'vitest/config';

/** Not `localhost`: cookies ignore the port, so both servers would share the session. */
const SIMULATED_HOST = '127.0.0.1';
const SIMULATED_PORT = 5174;

/** Replaces the settings that reach real services; `.env` files are not loaded in this mode. */
function useSimulatedEnv() {
	for (const key of [
		'TURSO_DATABASE_URL',
		'TURSO_AUTH_TOKEN',
		'PUBLIC_APP_URL',
		'IGDB_CLIENT_ID',
		'IGDB_CLIENT_SECRET',
		'ITAD_API_KEY'
	]) {
		delete process.env[key];
	}
	process.env.STEAM_API_KEY = 'simulated';
	process.env.BETTER_AUTH_URL = `http://${SIMULATED_HOST}:${SIMULATED_PORT}`;
}

export default defineConfig(({ mode, command }) => {
	const simulated = mode === 'simulated';
	if (simulated && (command === 'build' || process.env.VERCEL)) {
		throw new Error('The simulated mode only runs on the local dev server.');
	}
	// Load .env and .env.local into process.env during dev/preview so server
	// modules reading process.env work identically locally and on Vercel.
	if (simulated) {
		useSimulatedEnv();
	} else if (mode !== 'test') {
		const loaded = loadEnv(mode, process.cwd(), '');
		for (const [key, value] of Object.entries(loaded)) {
			process.env[key] = value;
		}
	}

	return {
		...(simulated && {
			server: { host: SIMULATED_HOST, port: SIMULATED_PORT, strictPort: true }
		}),
		plugins: [
			paraglideVitePlugin({ project: './project.inlang' }),
			tailwindcss(),
			sveltekit(),
			icons({ compiler: 'svelte', scale: 0 })
		],
		test: {
			environment: 'node',
			include: ['tests/**/*.test.ts']
		}
	};
});
