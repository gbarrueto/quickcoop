/** Handle for one optimistic write on `key`, passed back to `commit` or `rollback`. */
export type OptimisticOp<K extends string = string, V = unknown> = {
	readonly epoch: number;
	readonly key: K;
	readonly version: number;
	readonly value: V;
	readonly startedAlone: boolean;
};

/** Outcome of confirming an optimistic write against the tracker state. */
export type CommitResult<V> =
	| {
			readonly applied: false;
			readonly settled: false;
			readonly isolated: false;
	  }
	| {
			readonly applied: true;
			/** True when no newer write on the same key is still pending. */
			readonly settled: boolean;
			/** True when no other write overlapped this one at any point. */
			readonly isolated: boolean;
			readonly value: V;
	  };

/** Token captured before a server read to reject stale responses after newer writes. */
export type ReadToken<K extends string = string> = {
	readonly epoch: number;
	readonly version: number;
	readonly pendingKeys: ReadonlySet<K>;
};

/** Tracks pending optimistic writes by key with version ordering, read guards and epoch resets. */
export class OptimisticTracker<Entries extends Record<string, unknown>> {
	private epoch = 0;
	private nextVersion = 0;
	private latestVersion = new Map<string, number>();
	private confirmedVersion = new Map<string, number>();
	private pending = new Map<string, { version: number; value: unknown }>();
	/** The end of each key's line of requests. */
	private lines = new Map<string, Promise<unknown>>();

	/** Registers an optimistic write on `key` and returns its handle. */
	begin<K extends keyof Entries & string>(key: K, value: Entries[K]): OptimisticOp<K, Entries[K]> {
		const startedAlone = this.pending.size === 0;
		const version = ++this.nextVersion;
		this.latestVersion.set(key, version);
		this.pending.set(key, { version, value });
		return { epoch: this.epoch, key, version, value, startedAlone };
	}

	/**
	 * Runs `request` once the earlier writes on the same key have finished, so the server ends up with
	 * the last one asked for. A write replaced while it waited is not sent: it rejects, and its
	 * `rollback` does nothing.
	 */
	send<K extends keyof Entries & string, T>(
		op: OptimisticOp<K, Entries[K]>,
		request: () => Promise<T>
	): Promise<T> {
		const run = () => {
			if (op.epoch !== this.epoch || this.latestVersion.get(op.key) !== op.version) {
				throw new Error('Superseded by a newer write');
			}
			return request();
		};
		const result = (this.lines.get(op.key) ?? Promise.resolve()).then(run);
		this.lines.set(
			op.key,
			result.catch(() => {})
		);
		return result;
	}

	/** Confirms `op` after the server accepts it; ignores stale epochs and superseded commits. */
	commit<K extends keyof Entries & string>(
		op: OptimisticOp<K, Entries[K]>,
		confirmedValue?: Entries[K]
	): CommitResult<Entries[K]> {
		if (op.epoch !== this.epoch) {
			return { applied: false, settled: false, isolated: false };
		}
		const confirmed = this.confirmedVersion.get(op.key) ?? 0;
		if (op.version <= confirmed) {
			return { applied: false, settled: false, isolated: false };
		}
		this.confirmedVersion.set(op.key, op.version);
		const active = this.pending.get(op.key);
		if (active?.version === op.version) {
			this.pending.delete(op.key);
		}
		const settled = !this.pending.has(op.key);
		const isolated = op.startedAlone && this.pending.size === 0 && op.version === this.nextVersion;
		return {
			applied: true,
			settled,
			isolated,
			value: confirmedValue !== undefined ? confirmedValue : op.value
		};
	}

	/**
	 * Undoes `op` after a failure. Returns true only when `op` is still the latest write for its key
	 * in the current epoch.
	 */
	rollback<K extends keyof Entries & string>(op: OptimisticOp<K, Entries[K]>): boolean {
		if (op.epoch !== this.epoch) return false;
		if (this.latestVersion.get(op.key) !== op.version) return false;
		const active = this.pending.get(op.key);
		if (active?.version === op.version) {
			this.pending.delete(op.key);
		}
		return true;
	}

	/** Captures the write state before starting a server read. */
	beginRead(): ReadToken<keyof Entries & string> {
		return {
			epoch: this.epoch,
			version: this.nextVersion,
			pendingKeys: new Set(this.pending.keys() as Iterable<keyof Entries & string>)
		};
	}

	/** Whether a read started with `read` may update confirmed state for `key` (or all keys). */
	canApplyRead<K extends keyof Entries & string>(
		read: ReadToken<keyof Entries & string>,
		key?: K
	): boolean {
		if (read.epoch !== this.epoch) return false;
		if (key !== undefined) {
			if (read.pendingKeys.has(key) || this.pending.has(key)) return false;
			return (this.latestVersion.get(key) ?? 0) <= read.version;
		}
		if (read.pendingKeys.size > 0 || this.pending.size > 0) return false;
		return this.nextVersion <= read.version;
	}

	/** Whether a write is pending for `key`, or for any key when omitted. */
	hasPending<K extends keyof Entries & string>(key?: K): boolean {
		return key !== undefined ? this.pending.has(key) : this.pending.size > 0;
	}

	/** Copy of every pending optimistic value, keyed by entry name. */
	snapshot(): ReadonlyMap<keyof Entries & string, Entries[keyof Entries & string]> {
		const copy = new Map<keyof Entries & string, Entries[keyof Entries & string]>();
		for (const [key, entry] of this.pending) {
			copy.set(key as keyof Entries & string, entry.value as Entries[keyof Entries & string]);
		}
		return copy;
	}

	/** Invalidates every in-flight write and read from this point on. */
	reset(): void {
		this.epoch += 1;
		this.nextVersion = 0;
		this.latestVersion.clear();
		this.confirmedVersion.clear();
		this.pending.clear();
		this.lines.clear();
	}
}
