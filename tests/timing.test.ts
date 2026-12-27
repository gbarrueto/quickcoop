import { createClient } from '@libsql/client';
import { describe, expect, it } from 'vitest';
import {
	createRequestTiming,
	instrumentClient,
	instrumentFetch,
	runWithRequestTiming
} from '../src/lib/server/timing';

function parseServerTiming(header: string) {
	return Object.fromEntries(
		header.split(',').map((part) => {
			const [name, ...params] = part.trim().split(';');
			const dur = Number(params.find((p) => p.startsWith('dur='))?.slice(4));
			const descMatch = params.find((p) => p.startsWith('desc='))?.match(/^desc="([^"]*)"$/);
			return [name, { dur, desc: descMatch?.[1] }];
		})
	);
}

describe('request Server-Timing collector', () => {
	it('computes busy wall-clock union for overlapping, nested, disjoint and in-flight calls instead of summing', () => {
		let clock = 100;
		const timing = createRequestTiming(() => clock);

		// Overlapping [110, 160] and [140, 190], nested [120, 130], disjoint [210, 230], plus in-flight from 220.
		clock = 110;
		const p1 = timing.start('provider');
		clock = 120;
		const p2 = timing.start('provider');
		clock = 130;
		p2();
		clock = 140;
		const p3 = timing.start('provider');
		clock = 160;
		p1();
		clock = 190;
		p3();

		clock = 210;
		const p4 = timing.start('provider');
		clock = 220;
		const p5 = timing.start('provider');
		clock = 230;
		p4();

		// Format at t=250 while p5 is still in-flight: [110,190] (80ms) + [210,250] (40ms) = 120.0ms.
		clock = 250;
		const parsed = parseServerTiming(timing.format({ streaming: true }));
		expect(parsed.provider).toEqual({ dur: 120, desc: 'provider (5)' });
		expect(parsed.db).toEqual({ dur: 0, desc: 'db (0)' });
		expect(parsed.session).toEqual({ dur: 0, desc: undefined });
		expect(parsed.total).toEqual({ dur: 150, desc: 'stream' });

		// Freezing prevents late completions from mutating or throwing.
		timing.freeze();
		clock = 300;
		expect(() => p5()).not.toThrow();
	});

	it('isolates concurrent requests sharing the same instrumented client and fetch', async () => {
		const rawClient = createClient({ url: ':memory:' });
		const client = instrumentClient(rawClient);
		const fetch = instrumentFetch(async () => {
			await new Promise((r) => setTimeout(r, 15));
			return new Response('ok');
		});

		try {
			const timingA = createRequestTiming();
			const timingB = createRequestTiming();

			const [headerA, headerB] = await Promise.all([
				runWithRequestTiming(timingA, async () => {
					await Promise.all([fetch('https://example.test/1'), fetch('https://example.test/2')]);
					await client.execute('SELECT 1');
					return timingA.format();
				}),
				runWithRequestTiming(timingB, async () => {
					await client.execute('SELECT 1');
					await client.execute('SELECT 2');
					await client.batch(['SELECT 3', 'SELECT 4']);
					return timingB.format();
				})
			]);

			const a = parseServerTiming(headerA);
			const b = parseServerTiming(headerB);
			expect(a.db.desc).toBe('db (1)');
			expect(a.provider.desc).toBe('provider (2)');
			expect(b.db.desc).toBe('db (3)');
			expect(b.provider.desc).toBe('provider (0)');
		} finally {
			rawClient.close();
		}
	});

	it('records failed queries and aborted fetches without altering the thrown error', async () => {
		const rawClient = createClient({ url: ':memory:' });
		const client = instrumentClient(rawClient);
		const abortError = Object.assign(new Error('Aborted'), { name: 'AbortError' });
		const fetch = instrumentFetch((_input, init) => {
			return new Promise((_resolve, reject) => {
				if (init?.signal?.aborted) {
					reject(abortError);
					return;
				}
				init?.signal?.addEventListener('abort', () => reject(abortError), { once: true });
			});
		});

		try {
			let clock = 0;
			const timing = createRequestTiming(() => clock);
			await runWithRequestTiming(timing, async () => {
				const controller = new AbortController();
				clock = 10;
				const pending = fetch('https://example.test/slow', { signal: controller.signal });
				clock = 35;
				controller.abort();
				await expect(pending).rejects.toBe(abortError);

				clock = 40;
				const badQuery = client.execute('SELECT * FROM nonexistent_table');
				clock = 52;
				await expect(badQuery).rejects.toThrow();
			});

			clock = 60;
			const parsed = parseServerTiming(timing.format());
			expect(parsed.provider).toEqual({ dur: 25, desc: 'provider (1)' });
			expect(parsed.db.desc).toBe('db (1)');
		} finally {
			rawClient.close();
		}
	});
});
