# QuickCoop v2 Architecture & Schema Reference

QuickCoop v2 is a full-stack TypeScript application built on **SvelteKit 5**, **Hono**, **Turso (libSQL) + Drizzle ORM**, and **Better Auth**, deployed on **Vercel** (`nodejs22.x`).

---

## 1. High-Level Request Flow

```text
Browser (Svelte 5 + Tailwind v4)
  ├── Page requests ──► src/hooks.server.ts (resolves Better Auth session -> event.locals)
  └── /api/* calls  ──► src/routes/api/[...paths]/+server.ts
                          └── Hono router (src/lib/server/api/index.ts)
                                ├── Auth middleware (Better Auth getSession -> c.get('userId'))
                                ├── Providers (Steam, Epic, Game Pass, IGDB/ITAD)
                                └── Turso / libSQL via Drizzle ORM (src/lib/server/db/)
```

All backend endpoints live inside a single Hono app (`api = new Hono().basePath('/api')`) mounted through SvelteKit's catch-all route. This keeps routing, cookie handling, Zod validation, and Vitest integration testing (`api.request(...)`) unified with zero extra server processes.

---

## 2. Database Schema (Turso / Drizzle)

Defined in [`src/lib/server/db/schema.ts`](../src/lib/server/db/schema.ts) Changes ship as versioned SQL migrations in [`drizzle/`](../drizzle), generated with `pnpm db:generate`. Local and test databases apply them on startup through `ensureDbSchema()` in [`src/lib/server/db/client.ts`](../src/lib/server/db/client.ts); Turso is migrated with `pnpm db:migrate`.

QuickCoop centers on **6 core tables** (plus Better Auth's 3 standard auth support tables: `session`, `account`, and `verification`):

| Table               | Purpose                                             | Key Columns & Constraints                                                                                                                                                                                                                                                     |
| ------------------- | --------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `user`              | Better Auth user record (anonymous or registered)   | `id` (PK), `name`, `email` (unique), `is_anonymous`, `player_specs_json`, `created_at`, `updated_at`                                                                                                                                                                          |
| `external_accounts` | Linked Steam & Epic accounts per user               | `id` (PK), `user_id` (FK → `user`), `provider` (`steam` \| `epic`), `provider_account_id`, `encrypted_access_token`, `encrypted_refresh_token`, `token_expires_at`. Unique indexes on `(provider, provider_account_id)` and `(user_id, provider)`.                            |
| `games`             | Canonical cross-store game catalog                  | `id` (PK), `normalized_name` (indexed), `name`, `description`, `primary_image_url`, `tags_json`, `coop_modes_json`, `rating` (0–100 or `null`), `max_players`, `kind` (`game` \| `dlc`), `is_nsfw`.                                                                           |
| `game_listings`     | Store-specific metadata, images, pricing & PC specs | `id` (PK), `game_id` (FK → `games`), `provider` (`steam` \| `epic` \| `xbox`), `store_game_id`, `title`, `images_json`, `requirements_json`, `tags_json`, `price_json`, `provider_meta_json`, `parent_listing_id`, `fetched_at`. Unique index on `(provider, store_game_id)`. |
| `user_games`        | User ownership & playtime join table                | Composite PK `(user_id, listing_id)` with FKs to `user` and `game_listings`, `playtime_minutes`, `last_synced_at`.                                                                                                                                                            |
| `kv_cache`          | Turso-backed TTL key-value cache                    | `key` (PK), `value_json`, `expires_at` (epoch ms), `updated_at`. Replaces Redis and fragile serverless in-memory caches (stores Epic `productmapping`, IGDB OAuth token, ephemeral Epic sessions, etc.).                                                                      |

_Supporting Better Auth tables:_ `session` (`token` unique, FK → `user`), `account` (credentials/provider linkage, FK → `user`), and `verification` (tokens/expiries).

### Canonical Catalog Upsert Guarantees (`src/lib/server/db/catalog.ts`)

- Base games (`kind = 'game'`) are upserted before DLCs so `parent_listing_id` resolves cleanly.
- Cross-store games with the same `normalized_name` automatically attach to the same canonical `games` row and merge tags/co-op modes.
- Re-upserting an existing `(provider, store_game_id)` listing updates both `game_listings` and its existing `games` row in place, preventing orphan `games` rows.

---

## 3. Anonymous-First Better Auth Flow

Configured in [`src/lib/server/auth.ts`](../src/lib/server/auth.ts) using Better Auth's `drizzleAdapter` (SQLite) + `anonymous()` plugin + `emailAndPassword`:

1. **Zero-friction start:** Visitors can immediately explore libraries, save hardware specs, and link Steam/Epic using an anonymous Better Auth session (`user.is_anonymous = true`) — or even link Epic before a session exists via the ephemeral `qcoop_epic_session` cookie stored encrypted in `kv_cache`.
2. **Seamless upgrade:** When an anonymous user signs up or links an email/password account, Better Auth fires `onLinkAccount({ anonymousUser, newUser })`, which migrates all `external_accounts` rows and `user_games` ownership rows from the anonymous user to the permanent user without data loss.
3. **Ephemeral Epic migration:** Calling `POST /api/epic/auth/migrate` promotes any pre-session `qcoop_epic_session` entry from `kv_cache` into `external_accounts` for the signed-in user and deletes the temporary cookie/cache key.

---

## 4. Unified Hono API Route Map

All routes are served under `/api` via [`src/lib/server/api/index.ts`](../src/lib/server/api/index.ts):

### Auth & Profile

| Method  | Path            | Protection       | Description                                                                                        |
| ------- | --------------- | ---------------- | -------------------------------------------------------------------------------------------------- |
| `ALL`   | `/api/auth/*`   | Public           | Better Auth handler (anonymous sign-in, email/password sign-up/in/out, session).                   |
| `GET`   | `/api/me`       | Optional session | Returns current `user`, linked `accounts` (`steamId`, `epicAccountId`), and saved `playerSpecs`.   |
| `PATCH` | `/api/me/specs` | Session          | Validates and persists user PC specs (`os`, `cpuTier`, `gpuTier`, `ramGb`, `vramGb`, `storageGb`). |

### Steam

| Method | Path                      | Protection       | Description                                                                                                                                  |
| ------ | ------------------------- | ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET`  | `/api/steam/login`        | Public           | Redirects popup to Steam OpenID 2.0 login.                                                                                                   |
| `GET`  | `/api/steam/callback`     | Optional session | Verifies Steam OpenID response, links `steam` in `external_accounts` if signed in, and posts result to `window.opener`.                      |
| `POST` | `/api/steam/disconnect`   | Session          | Removes the user's linked Steam account.                                                                                                     |
| `GET`  | `/api/steam/library`      | Public           | Fetches & enriches owned Steam games (`?steamId=...&enrich=true&includeNsfw=false`), caching in Turso and linking `user_games` if signed in. |
| `GET`  | `/api/steam/friends`      | Public           | Fetches a Steam user's friends list (`?steamId=...`).                                                                                        |
| `GET`  | `/api/steam/requirements` | Public           | Returns parsed minimum PC requirements (`?appId=...` or `?searchName=...`).                                                                  |
| `GET`  | `/api/steam/search`       | Public           | Searches Steam store titles (`?term=...&limit=6`).                                                                                           |

### Epic Games

| Method | Path                               | Protection       | Description                                                                                                                                             |
| ------ | ---------------------------------- | ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST` | `/api/epic/sync`                   | Optional session | Exchanges an Epic `authorizationCode` in memory, fetches library + friends, revokes the token immediately (`sessions/kill`), and persists the snapshot. |
| `POST` | `/api/epic/auth/migrate`           | Session + cookie | Migrates a recent (`<= 60m`) guest `epic:snapshot:*` into `external_accounts` + `user_games` without storing tokens.                                    |
| `POST` | `/api/epic/auth/disconnect`        | Optional session | Deletes stored Epic account snapshot, `user_games`, and/or guest snapshot cookie.                                                                       |
| `GET`  | `/api/epic/library`                | Optional session | Reads the user's or guest's synced Epic snapshot, enriches up to 35 pending games via public endpoints (no user token), and returns base games + DLCs.  |
| `GET`  | `/api/epic/friends`                | Optional session | Reads synced Epic friends from `friends_json` (or guest snapshot) and cross-references `qcoopUserId` / `qcoopUsername` for friends on QuickCoop.        |
| `GET`  | `/api/epic/friend-library/:userId` | Mutual Epic sync | Returns the synced Epic base-game library of a friend when both accounts have mutual Epic friendship in their snapshots (`403` otherwise).              |

### Discovery, Recommendations & Curation

| Method | Path                           | Protection          | Description                                                                                                                          |
| ------ | ------------------------------ | ------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `GET`  | `/api/gamepass`                | Public              | Returns the Xbox PC Game Pass catalog.                                                                                               |
| `GET`  | `/api/trending`                | Public              | Returns trending multiplayer games.                                                                                                  |
| `GET`  | `/api/catalog/recommendations` | Public              | Scores and returns up to 20 non-NSFW catalog candidates matching `?tags=Tag1,Tag2`.                                                  |
| `POST` | `/api/admin/curate`            | `x-curation-secret` | Batch-patches listing metadata (`tags`, `coopModes`, `price`, `rating`, `images`, `description`) with optional IGDB/ITAD enrichment. |
