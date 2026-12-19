import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { translateApiError } from '../src/lib/api-errors';

type MessageFile = Record<string, string>;

const ROOT = resolve(import.meta.dirname, '..');
const SETTINGS = JSON.parse(
	readFileSync(resolve(ROOT, 'project.inlang/settings.json'), 'utf8')
) as {
	baseLocale: string;
	locales: string[];
};

function loadLocale(locale: string): MessageFile {
	const raw = JSON.parse(
		readFileSync(resolve(ROOT, `messages/${locale}.json`), 'utf8')
	) as MessageFile;
	const entries: MessageFile = {};
	for (const [key, value] of Object.entries(raw)) {
		if (key === '$schema') continue;
		entries[key] = value;
	}
	return entries;
}

function extractPlaceholders(text: string): string[] {
	return [...new Set([...text.matchAll(/\{([a-zA-Z0-9_]+)\}/g)].map((m) => m[1]))].toSorted();
}

describe('i18n message catalogs', () => {
	const catalogs = Object.fromEntries(
		SETTINGS.locales.map((locale) => [locale, loadLocale(locale)])
	);
	const baseKeys = Object.keys(catalogs[SETTINGS.baseLocale]).toSorted();

	it('keeps identical message keys across all configured locales', () => {
		for (const locale of SETTINGS.locales) {
			if (locale === SETTINGS.baseLocale) continue;
			const keys = Object.keys(catalogs[locale]).toSorted();
			expect(keys, `keys mismatch between ${SETTINGS.baseLocale} and ${locale}`).toEqual(baseKeys);
		}
	});

	it('has no empty translation strings and keeps identical placeholders across locales', () => {
		for (const key of baseKeys) {
			const basePlaceholders = extractPlaceholders(catalogs[SETTINGS.baseLocale][key]);
			for (const locale of SETTINGS.locales) {
				const text = catalogs[locale][key];
				expect(typeof text, `${locale}.${key} must be a string`).toBe('string');
				expect(text.trim(), `${locale}.${key} must not be empty`).not.toBe('');
				expect(extractPlaceholders(text), `placeholder mismatch in ${locale}.${key}`).toEqual(
					basePlaceholders
				);
			}
		}
	});
});

describe('translateApiError', () => {
	it('translates static and parameterized codes and falls back for unknown codes', () => {
		const fallback = 'Raw server fallback';
		const invalidCreds = translateApiError('INVALID_EMAIL_OR_PASSWORD', fallback);
		expect(invalidCreds).not.toBe(fallback);
		expect(invalidCreds.trim()).not.toBe('');

		const steamLib = translateApiError('steam_library_failed', fallback);
		expect(steamLib).not.toBe(fallback);
		expect(steamLib.trim()).not.toBe('');

		const secondLimit = translateApiError('second_limit', fallback, { store: 'Steam', max: 3 });
		expect(secondLimit).toContain('Steam');
		expect(secondLimit).toContain('3');

		const dupOther = translateApiError('account_duplicate_other', fallback, { store: 'Epic' });
		expect(dupOther).toContain('Epic');

		expect(translateApiError('account_duplicate_other', fallback)).toBe(fallback);
		expect(translateApiError('unknown_code_xyz', fallback)).toBe(fallback);
		expect(translateApiError(undefined, fallback)).toBe(fallback);
	});
});
