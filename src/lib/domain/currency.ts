/**
 * The currencies Steam prices its stores in, each with the country whose Steam store is asked
 * for that currency. Several regions share US dollars; this list takes the US store's prices.
 */
export const STEAM_CURRENCY_COUNTRIES = {
	USD: 'US',
	EUR: 'DE',
	GBP: 'GB',
	CHF: 'CH',
	PLN: 'PL',
	NOK: 'NO',
	UAH: 'UA',
	RUB: 'RU',
	KZT: 'KZ',
	CAD: 'CA',
	MXN: 'MX',
	BRL: 'BR',
	CLP: 'CL',
	PEN: 'PE',
	COP: 'CO',
	UYU: 'UY',
	CRC: 'CR',
	JPY: 'JP',
	KRW: 'KR',
	CNY: 'CN',
	HKD: 'HK',
	TWD: 'TW',
	SGD: 'SG',
	MYR: 'MY',
	IDR: 'ID',
	PHP: 'PH',
	THB: 'TH',
	VND: 'VN',
	INR: 'IN',
	AUD: 'AU',
	NZD: 'NZ',
	ZAR: 'ZA',
	SAR: 'SA',
	AED: 'AE',
	KWD: 'KW',
	QAR: 'QA',
	ILS: 'IL'
} as const;

export type SteamCurrency = keyof typeof STEAM_CURRENCY_COUNTRIES;

/** Maximum number of Steam app ids accepted by a single regional price request. */
export const STEAM_PRICE_BATCH = 100;

/** The currency code in `value`, in upper case, or null when Steam does not price in it. */
export function parseSteamCurrency(value: unknown): SteamCurrency | null {
	if (typeof value !== 'string') return null;
	const code = value.trim().toUpperCase();
	return Object.hasOwn(STEAM_CURRENCY_COUNTRIES, code) ? (code as SteamCurrency) : null;
}

/** Every Steam currency with its localized display name, such as "Chilean Peso (CLP)", sorted by name. */
export function steamCurrencyOptions(locale = 'en'): Array<{ code: SteamCurrency; label: string }> {
	const names = new Intl.DisplayNames([locale], { type: 'currency' });
	return (Object.keys(STEAM_CURRENCY_COUNTRIES) as SteamCurrency[])
		.map((code) => ({ code, label: `${names.of(code) ?? code} (${code})` }))
		.toSorted((a, b) => a.label.localeCompare(b.label, locale));
}
