# QuickCoop v2

QuickCoop helps friend groups find co-op and multiplayer games they already own together across **Steam**, **Epic Games**, and **Xbox Game Pass**, filter by genre/co-op tags, check PC system requirements compatibility across the whole group, and get recommendations backed by a shared canonical game catalog.

## Stack

- **Framework:** SvelteKit 5 (Svelte 5 runes, TypeScript)
- **API Layer:** Hono mounted at `/api/[...paths]`
- **Database:** Turso (libSQL / SQLite) + Drizzle ORM
- **Authentication:** Better Auth (anonymous-first sessions + email/password upgrade)
- **Styling:** Tailwind CSS v4 + `@lucide/svelte`
- **Testing:** Vitest (with isolated in-memory libSQL)
- **Deployment:** Vercel (`@sveltejs/adapter-vercel`, Node.js 24.x) + Turso

## Quick Start

```bash
pnpm install
cp .env.example .env.local
pnpm dev
```

By default `TURSO_DATABASE_URL=file:local.db`, and the local database applies pending migrations from `drizzle/` on the first request (`ensureDbSchema()`), so local development works without an external database.

## Environment Variables

See [.env.example](.env.example) for the template:

| Variable                                | Required | Description                                                                                               |
| --------------------------------------- | -------- | --------------------------------------------------------------------------------------------------------- |
| `PUBLIC_APP_URL`                        | Yes      | Public origin of the app (e.g. `http://localhost:5173` or `https://quickcoop.me`).                        |
| `TURSO_DATABASE_URL`                    | Yes      | libSQL URL (`file:local.db` locally, `libsql://...` on Turso).                                            |
| `TURSO_AUTH_TOKEN`                      | Prod     | Turso database auth token (leave empty for local `file:` DB).                                             |
| `BETTER_AUTH_SECRET`                    | Yes      | 32-byte random secret used by Better Auth to sign sessions.                                               |
| `BETTER_AUTH_URL`                       | Yes      | Base URL for Better Auth callbacks.                                                                       |
| `STEAM_API_KEY`                         | Optional | Steam Web API key for library, friends, and profile lookups.                                              |
| `EPIC_CLIENT_ID`                        | Optional | Epic Games Launcher OAuth client ID (defaults to public launcher ID).                                     |
| `EPIC_CLIENT_SECRET`                    | Optional | Epic Games Launcher OAuth client secret (defaults to public launcher secret).                             |
| `IGDB_CLIENT_ID` / `IGDB_CLIENT_SECRET` | Optional | Twitch/IGDB credentials for optional genre, co-op mode, max players, and rating enrichment.               |
| `ITAD_API_KEY`                          | Optional | IsThereAnyDeal API key for optional Steam/Epic price & discount enrichment.                               |
| `CURATION_SECRET`                       | Optional | Shared secret header (`x-curation-secret`) for last-resort catalog curation via `POST /api/admin/curate`. |

## Scripts

| Command               | Description                                                         |
| --------------------- | ------------------------------------------------------------------- |
| `pnpm dev`            | Start Vite/SvelteKit development server                             |
| `pnpm build`          | Build production bundle for Vercel                                  |
| `pnpm preview`        | Preview the production build locally                                |
| `pnpm check`          | Run `svelte-kit sync` and `svelte-check` typechecking               |
| `pnpm test`           | Run Vitest unit & integration test suite                            |
| `pnpm db:generate`    | Generate Drizzle SQL migrations from `schema.ts`                    |
| `pnpm db:migrate`     | Apply pending migrations to `TURSO_DATABASE_URL`                    |
| `pnpm db:renormalize` | Recompute `games.normalized_name` after the name normalizer changes |
| `pnpm db:studio`      | Launch Drizzle Studio to inspect tables                             |
| `pnpm lint`           | Lint codebase with Oxlint (`pnpm lint:fix` to autofix)              |
| `pnpm format`         | Format codebase with Oxfmt (`pnpm format:check` in CI)              |

## Deployment (Vercel + Turso)

1. Create a Turso database (`turso db create quickcoop`) and generate an auth token (`turso db tokens create quickcoop`).
2. Apply the migrations with `pnpm db:migrate`, with `TURSO_DATABASE_URL` and `TURSO_AUTH_TOKEN` pointing at Turso. Run it again before each deploy that adds a migration; production never migrates itself. A database created before migrations existed is recorded at the baseline the first time.
3. Deploy the repository on Vercel (uses `@sveltejs/adapter-vercel` with `nodejs24.x` runtime) and configure `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN`, `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL`, `PUBLIC_APP_URL`, and `STEAM_API_KEY` in Vercel Environment Variables.

## Folder Structure

```text
quickcoop/
├── addon/                        # Chrome MV3 extension for automated Epic Games OAuth relay
├── docs/
│   ├── architecture.md           # v2 architecture, Drizzle/Turso schema & Hono route map
│   └── epic-integration.md       # Epic OAuth, MV3 extension, metadata pipeline & enrichment
├── src/
│   ├── hooks.server.ts           # Resolves Better Auth session into event.locals
│   ├── lib/
│   │   ├── api-client.ts         # Typed Hono RPC / fetch client
│   │   ├── auth-client.ts        # Better Auth browser client (anonymous + email/password)
│   │   ├── types.ts              # Shared domain & API TypeScript types
│   │   ├── components/           # Reusable Svelte 5 UI components
│   │   ├── domain/               # Pure client/server domain logic (matching, specs, recommendations)
│   │   ├── stores/               # Svelte 5 rune session store
│   │   └── server/
│   │       ├── api/index.ts      # Unified Hono API router (/api/*)
│   │       ├── auth.ts           # Better Auth server config
│   │       ├── db/               # Turso client, Drizzle schema, catalog upsert & kv_cache
│   │       └── providers/        # Steam, Epic (zero-token sync), Game Pass, and IGDB/ITAD adapters
│   └── routes/
│       ├── +page.svelte          # Onboarding: connect stores or import a list (returning players go to /lobby)
│       ├── lobby/                # Pick who's playing and see how many games the party shares
│       ├── matching/             # Browse, filter and inspect the shared games
│       ├── account/              # Profile, connected stores, PC specs and sign out
│       └── api/[...paths]/       # SvelteKit catch-all delegating /api/* to Hono
├── tests/                        # Vitest suite (matching, specs, recommendations, DB & API)
├── drizzle.config.ts
├── svelte.config.js
└── vite.config.ts
```

## Browser Extension (`addon/`)

Because Epic Games does not offer a public third-party OAuth callback flow, QuickCoop includes an optional Chrome Manifest V3 extension in [`addon/`](addon/) (**QuickCoop Epic Connector**). When installed, it automatically captures the `authorizationCode` JSON returned by `https://www.epicgames.com/id/api/redirect` and relays it to the open QuickCoop tab so users do not have to copy and paste codes manually. Load `addon/` as an unpacked extension via `chrome://extensions` (Developer Mode) for local testing.

## Documentation

- [Architecture & Schema Reference](docs/architecture.md)
- [Epic Games Integration & Enrichment Pipeline](docs/epic-integration.md)
- [Testing & Verification Strategy](docs/testing-strategy.md)
