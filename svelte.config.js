import vercel from '@sveltejs/adapter-vercel';
import node from '@sveltejs/adapter-node';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';

// @sveltejs/adapter-vercel creates symlinks inside .vercel/output which fails
// on Windows without Developer Mode; use adapter-node locally on Windows and
// adapter-vercel everywhere else (including Vercel CI/CD on Linux).
const adapter =
	process.platform === 'win32' && !process.env.VERCEL ? node() : vercel({ runtime: 'nodejs24.x' });

/** @type {import('@sveltejs/kit').Config} */
const config = {
	preprocess: vitePreprocess(),
	kit: {
		adapter
	}
};

export default config;
