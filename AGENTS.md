# QuickCoop v2 — Agent Guidelines

These rules apply permanently to every coding agent working in this repository.

## 0. Agent-to-Human communications

When speaking directly to a human (and, ideally, when composing a text that a human might read along the way), use language that is `80% of the way to ASD-STE100`. Make sure this only applies to the text that is actually read by a human, not internal code, comments, or other artifacts. The goal is to make the text clear and unambiguous for a human reader, while still being concise and efficient. Do not apply this text towards customer-facing content, which has its own style guide.

## 1. Stack & Architecture

- **Framework:** SvelteKit (Svelte 5 runes: `$state`, `$derived`, `$effect`, `$props`, `$bindable`) + Tailwind CSS v4.
- **i18n:** Paraglide JS (`@inlang/paraglide-js`) configured in `project.inlang/` with flat JSON catalogs in `messages/{es,en,pt,ja}.json` (`es` base locale, cookie `qcoop_locale` + browser language, no URL prefixes).
- **API:** Unified Hono router in `src/lib/server/api/index.ts`, mounted via `src/routes/api/[...paths]/+server.ts`. Do not add parallel SvelteKit `+server.ts` endpoints unless strictly required.
- **Database & Auth:** Turso (libSQL) + Drizzle ORM (`src/lib/server/db/`) + Better Auth (`src/lib/server/auth.ts`). Local dev defaults to `file:local.db`; production on Vercel requires `TURSO_DATABASE_URL` + `TURSO_AUTH_TOKEN`.
- **Migrations:** every change to `schema.ts` ships with its migration from `pnpm db:generate` in the same commit (CI fails otherwise). Deployments migrate their own database during the Vercel build, while the previous version still serves: dropping or renaming a column or table goes in a release after the one that stopped using it. Never edit a migration that has been merged.
- **QCoop Connector (`addon/`):** the app must work with the published extension version and the next one. A change that adds something to the extension is published (tag `addon-v<version>`) before the app depends on it; a change that removes something ships in the app to `main` first, and only then leaves the extension. Gate app features on the `features` the extension announces, never on its version. Raise `version` in `addon/manifest.json` with every change to a shipped file.
- **Quality gates:** `pnpm lint` (Oxlint), `pnpm format:check` (Oxfmt), `pnpm check` (`svelte-check`), `pnpm test` (Vitest). Keep `0 errors, 0 warnings`.
- **Dev server ownership:** Never start `pnpm dev` or background dev servers. Assume the user runs and controls the dev server in their own terminal; if it is not reachable, tell the user.
- **Keep it compact:** Prefer modifying or extending existing modules over adding wrappers, indirection layers, or one-off hooks. Delete dead code instead of commenting it out.

## 2. Testing Rules (High-Value Only)

Follow a strict anti-bloat policy inspired by Matt Pocock, Kent Beck, and Simon Willison:

1. **Name the concrete bug first:** Every test must catch a specific, realistic regression or business-logic bug. If you cannot name the exact bug a test would catch during a refactor, do not write it (or delete it).
2. **No tautologies:** Never mirror the implementation inside a test or assert hardcoded constants against themselves (e.g., asserting that a static preset object has `low < mid < high`, or checking what TypeScript already enforces at compile time).
3. **Test public seams, not internals:** Attach tests to domain entrypoints (`src/lib/domain/`), persistence boundaries (`src/lib/server/db/` against `:memory:` libSQL), and HTTP contracts (`api.request(...)`). Avoid mocking internal helpers.
4. **Never write low-value test categories:**
   - No snapshots, "renders without crashing", CSS class-name checks, or copy/string assertions.
   - No `toHaveBeenCalledWith` / over-mocked call-order assertions.
   - No duplicate tests exercising the same code path.

## 3. UI/UX Anti-Smell Rules ("The Motivated Move")

Every visual element, animation, badge, and string must orient the user, communicate real state, or reduce cognitive friction. Avoid LLM UI slop:

1. **No monospace decorative eyebrows:** Never add tactical/futuristic prefixes (`01 // OVERVIEW`, `// SYSTEM READY`) above headings or cards.
2. **No context leakage in user copy:** User-facing text must describe the user's task, never the backend stack, internal architecture names, encryption algorithms, auth mechanics, or prompt constraints (avoid _"AES-256-GCM encrypted in Turso"_, _"zero-token sync model"_, _"OAuth tokens"_, _"snapshot"_, _"No mocks, real API"_, _"Client-side matching"_).
3. **No fake telemetry or perpetual badges:** Reserve badges and animated indicators strictly for exceptional or changing states (`Private profile`, `Syncing`, `Error`, `Disconnected`). Never show pulsing dots or `LIVE`/`ACTIVE`/`VERIFIED` pills for normal, steady states.
4. **No card inception or stacked notices:** Use whitespace, typography scale, and hairline dividers for hierarchy before nesting bordered rounded cards inside bordered rounded cards. In modals and panels, keep **at most one contextual notice slot** (`if / else if / else`) instead of stacking multiple alert/info boxes consecutively.
5. **No decorative emojis:** Never use emojis in headings, buttons, or labels. Use consistent monochrome/single-palette Phosphor icons (`~icons/ph/<name>-fill`, or `-bold` for arrows, signs and other shapes made of lines) only when they add functional clarity.
6. **Literal, humble copy:** Ban performative startup verbs (_Elevate, Supercharge, Unleash, Streamline, Empower, Unlock, Seamless, Effortless_). Never add helper text next to a button that merely repeats the button label.
7. **No invented data:** Never fabricate ratings, player counts, or fake demo friends presented as real user data. Show honest empty states or omit unavailable fields.
8. **No comma-pivot taglines or sloganized states:** Ban two-beat "keynote cadence" fragments (`[Phrase], [1–3 word tail]`) in headings, subcopy, and labels (avoid _"Your games, together"_, _"GOG, coming later"_, _"Match your games, with ease"_). Never append empty adverbial tails (_", with ease"_, _", in seconds"_, _", at a glance"_, _", all in one place"_), and never turn plain UI states into teasers (use literal labels like `GOG (planned)` or `Unavailable`, or omit unsupported options). Write a single direct clause without dramatic comma pauses.
9. **One sentence, naming a state:** Explain a section or feature in one sentence, and drop it when the screen already shows it. Show with an icon, a color or a position before writing. Text names a state (`Not owned`, `No imported games`) and does not address the user (_"You don't have it"_, _"Search above to add titles"_). No second sentence that reassures or repeats, and no _"does X, not Y"_ contrasts. Exceptions: errors and notices may say what to do; `/privacy`, the guides and destructive confirmations need more detail.
10. **App name:** `QuickCoop` in every text and page title. `QCoop` is only the logo and part of `QCoop Connector`.
11. **Loading states:** A skeleton with the measures of the content (`skeleton` blocks inside `LoadingRegion`), or the current content dimmed while it refreshes. A spinner only inside a button, a field or a small chip.

## 4. Architecture Document

- [`docs/architecture.md`](docs/architecture.md) is the single reference for architecture, the data QuickCoop obtains and where it lives, what anonymous and signed-in users can see, access rules, and every architecture decision. It is written in **Spanish**.
- **Update it in the same branch before opening every PR.** Any change to data, storage (tables, `kv_cache` keys, cookies, `localStorage`, IndexedDB), API routes or their access, who can see what, providers, migrations or an architecture decision must be reflected in the matching section, plus one line in its decision log. If nothing in it changed, say so in the PR description.
- Describe the code as it is on the branch, never plans as if they were done; open items go under "Pendiente conocido".
- **Code comments are not a second source of truth.** A comment may only state the contract of the thing it sits on (what a function, type or field means, accepts and returns) or a non-obvious reason for the line below it, such as an external API quirk or an ordering that must not change. Never write in a comment, and delete when you find them:
  - policies and access rules (who can see what, what is never stored or logged);
  - behavior of other modules, routes or pages, or which callers use something;
  - durations, limits or sizes that a named constant already holds;
  - feature or module overviews, flow phases, history (_"replaces"_, _"used to"_, _"now"_), ticket or PR references.
    Those belong in `docs/architecture.md`. When code and a comment disagree, fix or delete the comment in the same change.

## 5. Safety & Secrets

- Never commit `.env*` files, OAuth tokens, or API keys.
- A Steam `steamLoginSecure` value or web token pasted by the user is used for that one request only: never stored, logged, cached or returned in an error.
- Follow the zero-token policy for store providers: never persist Epic (or Steam) user OAuth/session tokens in the database, `kv_cache`, cookies, or `localStorage`; always use transient Epic tokens strictly in memory and actively revoke them via `revokeEpicAccessToken` before persistence.

## 6. Internationalization (i18n)

- **No hardcoded UI strings:** Every user-visible label, heading, notice, placeholder, `aria-label`, and fallback client error must come from `import * as m from '$lib/paraglide/messages.js'`. Keep `src/lib/domain/` free of Paraglide imports (pure logic only).
- **All four locales together:** Whenever you add, rename, or remove a key in `messages/es.json`, update `messages/en.json`, `messages/pt.json`, and `messages/ja.json` in the same change.
- **Key naming:** Flat `snake_case` keys prefixed by area (`app_*`, `nav_*`, `common_*`, `landing_*`, `auth_*`, `steam_*`, `epic_*`, `import_*`, `lobby_*`, `friends_*`, `family_*`, `matching_*`, `library_*`, `recs_*`, `reqs_*`, `specs_*`, `account_*`, `help_*`, `guide_*`, `privacy_*`, `store_*`).
- **Locale register:**
  - `es` (base locale): neutral Spanish (_tú_, no regional slang or voseo).
  - `en`: concise, literal English.
  - `pt`: general Portuguese (avoid strong regionalisms).
  - `ja`: standard UI Japanese (polite `です/ます` in explanations, concise labels on buttons).
- **Verify:** Run `pnpm check` (compiles `src/lib/paraglide/` and typechecks keys/params) and `pnpm test` (`tests/i18n.test.ts` fails on missing keys, empty values, or mismatched `{placeholders}`).
