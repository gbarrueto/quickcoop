# Testing & Verification Strategy

QuickCoop v2 keeps its test suite small, fast, and focused on real regressions rather than coverage padding.

## Current Approach (High-Value Automated Tests)

Tests live in `tests/` and run with Vitest (`pnpm test`):

- **Public seams over internals:** Tests target pure domain entrypoints (`src/lib/domain/`), encryption invariants (`src/lib/server/crypto.ts`), and real persistence/HTTP contracts (`src/lib/server/db/` + `api.request(...)` against an isolated `:memory:` libSQL database).
- **Bug-first rule:** Every test must name a concrete regression or business-logic failure it prevents. Tautologies, duplicated paths, static-constant assertions, and over-mocked tests are deleted rather than rewritten.
- **Static checks carry their weight:** Type safety (`pnpm check`) and linting (`pnpm lint`) handle structural correctness so unit tests stay focused on behavior.

## Future Horizon: Formal Verification (TLA+ / TLC)

If QuickCoop grows into more complex distributed or concurrent workflows, traditional example-based tests stop being enough to catch subtle interleaving bugs. In that stage, model checking with **TLA+ / TLC** (as used in verification-first agent workflows such as `pstack`) becomes a high-leverage complement rather than a replacement for integration tests.

Good candidates if/when they exist:

- Concurrent OAuth token refresh locks (preventing parallel requests from invalidating rotating Epic refresh tokens).
- Multi-device or background catalog sync protocols with retries, partial failures, and idempotency guarantees.
- Complex account-merging or anonymous-to-registered state machines under concurrent sessions.

Until the codebase has those concurrency surfaces, keep verification anchored in fast `:memory:` integration tests and focused domain tests.
