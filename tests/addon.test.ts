import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { CONNECTOR_FEATURES } from '../src/lib/qcoop-connector';

it('QCoop Connector announces every feature the app asks for', () => {
	const contentApp = readFileSync('addon/content-app.js', 'utf8');
	const announced = JSON.parse(
		(contentApp.match(/const FEATURES = (\[[^\]]*\])/)?.[1] ?? '[]').replaceAll("'", '"')
	) as string[];
	expect(CONNECTOR_FEATURES.filter((feature) => !announced.includes(feature))).toEqual([]);
});
