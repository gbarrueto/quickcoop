import { defineConfig } from '@inlang/paraglide-js';

export default defineConfig({
	outdir: './src/lib/paraglide',
	strategy: ['cookie', 'preferredLanguage', 'baseLocale'],
	cookieName: 'qcoop_locale',
	cookieSameSite: 'lax',
	cookieSecure: 'auto',
	emitTsDeclarations: true,
	routeStrategies: [{ match: '/api/:path(.*)?', exclude: true }]
});
