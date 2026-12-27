import { describe, expect, it, vi } from 'vitest';
import { OptimisticTracker } from '../src/lib/domain/optimistic';

describe('OptimisticTracker', () => {
	it('keeps the latest requested value without flickering when same-key responses arrive out of order', () => {
		const tracker = new OptimisticTracker<{ enabled: boolean }>();
		let confirmed = false;
		const visible = () => tracker.snapshot().get('enabled') ?? confirmed;

		const op1 = tracker.begin('enabled', true);
		const op2 = tracker.begin('enabled', false);
		const op3 = tracker.begin('enabled', true);
		expect(visible()).toBe(true);

		// Middle response settles before the latest: advances confirmed baseline without flickering visible state.
		const r2 = tracker.commit(op2, false);
		expect(r2).toEqual({ applied: true, settled: false, isolated: false, value: false });
		if (r2.applied) confirmed = r2.value;
		expect(visible()).toBe(true);

		// Older response arriving after a higher version already committed is ignored completely.
		const r1 = tracker.commit(op1, true);
		expect(r1).toEqual({ applied: false, settled: false, isolated: false });
		expect(confirmed).toBe(false);
		expect(visible()).toBe(true);

		// Latest response commits and clears the pending overlay.
		const r3 = tracker.commit(op3, true);
		expect(r3).toEqual({ applied: true, settled: true, isolated: false, value: true });
		if (r3.applied) confirmed = r3.value;
		expect(tracker.hasPending('enabled')).toBe(false);
		expect(visible()).toBe(true);
	});

	it('ignores an older failure once a newer write exists and rolls back to the last confirmed value if the latest fails', () => {
		const tracker = new OptimisticTracker<{ currency: string | null }>();
		let confirmed: string | null = 'USD';
		const visible = () =>
			tracker.hasPending('currency') ? tracker.snapshot().get('currency') : confirmed;

		const op1 = tracker.begin('currency', 'EUR');
		const op2 = tracker.begin('currency', 'JPY');
		expect(visible()).toBe('JPY');

		// Failing op1 must not undo op2 or surface a stale error.
		expect(tracker.rollback(op1)).toBe(false);
		expect(visible()).toBe('JPY');

		// Now op2 succeeds, then a third change fails: rollback lands on JPY, not USD.
		const r2 = tracker.commit(op2, 'JPY');
		expect(r2.applied && r2.settled).toBe(true);
		if (r2.applied) confirmed = r2.value;

		const op3 = tracker.begin('currency', 'GBP');
		expect(visible()).toBe('GBP');
		expect(tracker.rollback(op3)).toBe(true);
		expect(visible()).toBe('JPY');
	});

	it('rolls back only the failed key when independent keys mutate concurrently', () => {
		const tracker = new OptimisticTracker<Record<string, boolean>>();
		const confirmed = new Set<string>();
		const visibleHidden = () => {
			const result = new Set(confirmed);
			for (const [key, hide] of tracker.snapshot()) {
				if (hide) result.add(key);
				else result.delete(key);
			}
			return result;
		};

		const opA = tracker.begin('game:a', true);
		const opB = tracker.begin('game:b', true);
		expect([...visibleHidden()]).toEqual(['game:a', 'game:b']);

		// Game B succeeds first while A is still pending; isolated is false so a full-snapshot overwrite is skipped.
		const rB = tracker.commit(opB, true);
		expect(rB).toEqual({ applied: true, settled: true, isolated: false, value: true });
		confirmed.add('game:b');
		expect([...visibleHidden()]).toEqual(['game:b', 'game:a']);

		// Game A fails: only A rolls back, B stays hidden.
		expect(tracker.rollback(opA)).toBe(true);
		expect([...visibleHidden()]).toEqual(['game:b']);
		expect(tracker.hasPending()).toBe(false);
	});

	it('drops in-flight commits and rollbacks after reset on sign-out or user switch', () => {
		const tracker = new OptimisticTracker<{ name: string }>();

		const userAOp1 = tracker.begin('name', 'Alice Edited');
		const userAOp2 = tracker.begin('name', 'Alice Final');

		// User signs out or another user signs in while user A's requests are in flight.
		tracker.reset();
		const userBOp = tracker.begin('name', 'Bob');

		expect(tracker.commit(userAOp1, 'Alice Edited')).toEqual({
			applied: false,
			settled: false,
			isolated: false
		});
		expect(tracker.rollback(userAOp2)).toBe(false);
		expect(tracker.snapshot().get('name')).toBe('Bob');

		// User B's own isolated write still commits cleanly.
		expect(tracker.commit(userBOp, 'Bob')).toEqual({
			applied: true,
			settled: true,
			isolated: true,
			value: 'Bob'
		});
	});

	it('rejects stale server reads started before or during an optimistic write and accepts reads started after settling', () => {
		const tracker = new OptimisticTracker<{ currency: string | null; specs: string }>();

		const readBeforeWrite = tracker.beginRead();
		const opCurrency = tracker.begin('currency', 'EUR');

		// A read started before the write cannot overwrite currency, but may still update untouched specs.
		expect(tracker.canApplyRead(readBeforeWrite, 'currency')).toBe(false);
		expect(tracker.canApplyRead(readBeforeWrite, 'specs')).toBe(true);
		expect(tracker.canApplyRead(readBeforeWrite)).toBe(false);

		// A read started while currency is pending is still stale even after currency commits.
		const readDuringWrite = tracker.beginRead();
		expect(tracker.commit(opCurrency, 'EUR').applied).toBe(true);
		expect(tracker.canApplyRead(readBeforeWrite, 'currency')).toBe(false);
		expect(tracker.canApplyRead(readDuringWrite, 'currency')).toBe(false);

		// A read started after the write settled is accepted.
		const readAfterSettle = tracker.beginRead();
		expect(tracker.canApplyRead(readAfterSettle, 'currency')).toBe(true);
		expect(tracker.canApplyRead(readAfterSettle)).toBe(true);
	});

	it('sends writes on one key in the order they were asked for and skips one replaced while waiting', async () => {
		const tracker = new OptimisticTracker<Record<string, boolean>>();
		const received: string[] = [];
		let answerFirst!: () => void;
		const first = tracker.begin('game:a', true);
		const sentFirst = tracker.send(first, async () => {
			received.push('hide');
			await new Promise<void>((resolve) => (answerFirst = resolve));
		});
		// It has left by the time the player changes their mind.
		await vi.waitFor(() => expect(received).toEqual(['hide']));
		const middle = tracker.begin('game:a', false);
		const skipped = tracker.send(middle, async () => received.push('show, replaced'));
		const last = tracker.begin('game:a', false);
		const sentLast = tracker.send(last, async () => received.push('show'));
		const other = tracker.begin('game:b', true);
		await tracker.send(other, async () => received.push('other game'));

		// Another game does not wait; the same one does, or the server could keep the first write.
		expect(received).toEqual(['hide', 'other game']);
		answerFirst();
		await sentFirst;
		await expect(skipped).rejects.toThrow();
		expect(tracker.rollback(middle)).toBe(false);
		await sentLast;
		expect(received).toEqual(['hide', 'other game', 'show']);
	});
});
