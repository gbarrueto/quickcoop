import { paraglideVitePlugin } from '@inlang/paraglide-js';
import { sveltekit } from '@sveltejs/kit/vite';
import tailwindcss from '@tailwindcss/vite';
import { loadEnv } from 'vite';
import { defineConfig } from 'vitest/config';

export default defineConfig(({ mode }) => {
	// Load .env and .env.local into process.env during dev/preview so server
	// modules reading process.env work identically locally and on Vercel.
	if (mode !== 'test') {
		const loaded = loadEnv(mode, process.cwd(), '');
		for (const [key, value] of Object.entries(loaded)) {
			process.env[key] = value;
		}
	}

	return {
		plugins: [paraglideVitePlugin({ project: './project.inlang' }), tailwindcss(), sveltekit()],
		test: {
			environment: 'node',
			include: ['tests/**/*.test.ts']
		}
	};
});
