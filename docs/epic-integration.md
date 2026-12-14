# Epic Games Integration & Enrichment Pipeline (v2)

This document records the technical details behind QuickCoop v2's Epic Games authentication, library sync, metadata enrichment, and fallback curation pipeline (`src/lib/server/providers/epic-auth.ts` for OAuth, `epic-account.ts` for the account, friends and library calls, `epic-store-content.ts` for store pages, `epic.ts` for catalog listings and game cards, `src/lib/server/db/epic-accounts.ts` for the stored account, `src/lib/server/providers/enrichment.ts`, and `addon/`).

---

## 1. OAuth Credentials & Authorization Flow

Epic Games does not provide a public third-party OAuth app registration program for reading user libraries. Like open-source launchers (Playnite, Heroic, Legendary), QuickCoop uses the public **Epic Games Launcher** OAuth client credentials (configurable via env vars, with public launcher defaults):

| Parameter              | Value                                     |
| ---------------------- | ----------------------------------------- |
| `EPIC_CLIENT_ID`       | `34a02cf8f4414e29b15921876da36f9a`        |
| `EPIC_CLIENT_SECRET`   | `daafbccc737745039dffe53d94fc76cf`        |
| `Authorization` header | `Basic <base64(client_id:client_secret)>` |
| `token_type`           | `eg1`                                     |

### Login & Code Exchange Steps

1. **User signs in on Epic** and visits the redirect endpoint in the same authenticated browser session:
   ```text
   GET https://www.epicgames.com/id/api/redirect?clientId=34a02cf8f4414e29b15921876da36f9a&responseType=code
   ```
   Epic responds with JSON containing `{ "authorizationCode": "..." }`.
2. **Code delivery to QuickCoop:** Either automatically via the Chrome MV3 extension in `addon/` (see §2) or via manual paste in the UI.
3. **Server-side one-shot sync (`POST /api/epic/sync`):**
   ```text
   POST https://account-public-service-prod03.ol.epicgames.com/account/api/oauth/token
   Authorization: Basic <base64(client_id:client_secret)>
   Content-Type: application/x-www-form-urlencoded

   grant_type=authorization_code&code=<authorizationCode>&token_type=eg1
   ```
   Returns a transient `access_token`, `account_id`, and `displayName` held strictly in memory for the duration of the sync request.

---

## 2. Chrome MV3 Extension Relay (`addon/`)

Browser security prevents QuickCoop's web page from reading the cross-origin JSON on `epicgames.com/id/api/redirect`. The lightweight MV3 extension in [`addon/`](../addon/) bridges this cleanly without touching any tokens:

1. **`addon/content-app.js`** runs on `https://quickcoop.me/*` at `document_start`, announcing readiness to the page via `window.postMessage({ type: "epic-ext-ready" })`.
2. **`addon/content-epic.js`** runs on `https://www.epicgames.com/id/api/redirect*` at `document_end`, parses `document.body.innerText` as JSON, extracts `authorizationCode`, and sends `{ type: "epic-auth-code", code }` to the extension service worker.
3. **`addon/background.js`** receives `epic-auth-code` and forwards it via `chrome.tabs.sendMessage` to open QuickCoop tabs.
4. **`addon/content-app.js`** relays `{ type: "epic-auth-code", code }` into the QuickCoop window via `window.postMessage`, where the app posts the code to `POST /api/epic/sync` and closes the Epic popup.

Because the extension only transfers the short-lived `authorizationCode`, OAuth secrets and transient access tokens never leave the server.

---

## 3. Zero-Token Policy & Immediate Session Revocation

QuickCoop never stores Epic OAuth `access_token` or `refresh_token` values anywhere (not in `external_accounts`, `kv_cache`, cookies, or `localStorage`):

- **Transient in-memory use + active revocation:** During `POST /api/epic/sync`, the `access_token` is used solely to read the user's owned library records, `catalog/bulk` base metadata/DLC relations, and friends list. In a `finally` block (even on partial errors), QuickCoop actively kills the temporary session via:
  ```text
  DELETE https://account-public-service-prod03.ol.epicgames.com/account/api/oauth/sessions/kill/{access_token}
  Authorization: Bearer {access_token}
  ```
- **Authenticated users:** Snapshot metadata (`provider_account_id`, `display_name`, `friends_json`, `last_synced_at`) is saved to `external_accounts` with all legacy token columns explicitly cleared to `NULL`, and every owned Epic listing is linked in `user_games`. Linking an Epic account already owned by another QuickCoop user throws `DuplicateAccountLinkError` (`409 Conflict`).
- **Guest visitors:** A token-free `EpicGuestSnapshot` (`{ accountId, displayName, storeGameIds, friends, friendsSynced, syncedAt }`) is stored in Turso `kv_cache` under `epic:snapshot:<uuid>` (30-day TTL) referenced by the `httpOnly` cookie `qcoop_epic_session`. When the visitor signs up and confirms linking, `POST /api/epic/auth/migrate` promotes the snapshot into `external_accounts` and `user_games` without ever touching tokens.
- **Re-syncing:** Users refresh their Epic library and friends anytime by clicking **Re-sync Epic** in `EpicConnectDialog`.

---

## 4. Why `store.epicgames.com/graphql` Was Dropped in v2

In v1, Epic offer tags and descriptions were fetched via `POST https://store.epicgames.com/graphql` (often requiring Python scripts or `epicstore_api` workarounds). In production serverless environments (such as Vercel datacenter IPs), `store.epicgames.com/graphql` sits behind aggressive **Cloudflare bot protection**, returning `403` / JS challenge pages to server-side `fetch()` calls.

QuickCoop v2 drops `store.epicgames.com/graphql` and all Python bridges completely, running 100% in TypeScript against Epic's public REST/CDN services that are not blocked on datacenter IPs.

---

## 5. v2 Two-Phase Metadata & Library Pipeline

1. **Phase 1 — Authenticated Sync (`POST /api/epic/sync`, transient token revoked in `finally`):**
   - `GET library-service.live.use1a.on.epicgames.com/library/api/public/items?includeMetadata=true&platform=Windows` (up to 25 cursor pages, filtering `namespace !== 'ue'`).
   - `GET catalog-public-service-prod06.ol.epicgames.com/catalog/api/shared/bulk/items` in chunks of 50 for ALL uncached items (extracting authoritative titles, keyImages, and `mainGameItem` DLC parent IDs).
   - Persists basic `game_listings` for **every** owned item (flagged `publicEnriched: false`) and replaces the user's Epic `user_games` snapshot (or guest `kv_cache` snapshot).
   - Fetches friends + display names in parallel (partial failure tolerant: library sync still succeeds if friends fail).
2. **Phase 2 — Public Zero-Token Enrichment (`GET /api/epic/library`, no user token):**
   - Reads the user's or guest's synced `storeGameIds`, enriches up to 35 pending base games per request via public `store-content.ak.epicgames.com` (`productmapping` + `/products/{slug}`) and optional IGDB/ITAD adapters, marks `publicEnriched: true`, and nests owned DLCs under their parent base game.

### Epic Friends & Mutual Library Authorization

- `GET /api/epic/friends` reads the caller's persisted `friends_json` (or guest snapshot) and cross-references `accountId`s against `external_accounts` in Turso to surface `qcoopUserId`.
- `GET /api/epic/friend-library/:userId` enforces **mutual friendship**: the caller's synced friends list must include the target's Epic `accountId` **and** the target's synced friends list must include the caller's Epic `accountId` (`403 Forbidden` otherwise).

---

## 6. Optional Cross-Store Enrichment Adapters (IGDB + ITAD)

`src/lib/server/providers/enrichment.ts` provides optional, zero-failure enrichment adapters that gracefully return `null` when their API credentials are not configured:

- **IGDB (`IGDB_CLIENT_ID` + `IGDB_CLIENT_SECRET`):**
  - Obtains a Twitch `client_credentials` token and caches it in Turso `kv_cache` (`igdb:oauth_token`).
  - Queries `POST https://api.igdb.com/v4/games` for `genres`, `game_modes`, `multiplayer_modes` (`onlinecoop`, `offlinecoop`, `splitscreen`, max player counts), and real `total_rating` (0–100).
- **IsThereAnyDeal (`ITAD_API_KEY`):**
  - Resolves a title via `GET https://api.isthereanydeal.com/games/lookup/v1`, then queries `POST https://api.isthereanydeal.com/games/prices/v3` scoped to Steam (shop `61`) or Epic (shop `16`) to return normalized `GamePrice` (`currency`, `initial`, `final`, `discountPercent`, `formatted`).

---

## 7. Last-Resort Manual Curation (`POST /api/admin/curate`)

For Epic titles whose `store-content` page lacks tags, pricing, or ratings, QuickCoop exposes a protected batch curation endpoint:

- **Auth:** Requires `CURATION_SECRET` set in the environment and matching `x-curation-secret` request header (`401 Unauthorized` otherwise).
- **Payload:** `{ "items": [ ... ] }` (1–200 items validated with Zod). Each item specifies `provider` (`steam` | `epic` | `xbox`), `storeGameId`, and any subset of `tags`, `coopModes`, `description`, `rating` (0–100), `maxPlayers`, `images`, and `price`.
- **Optional adapter trigger:** Setting `"enrichFromAdapters": true` alongside `title` invokes `enrichGameMetadata(title, provider)` (IGDB + ITAD) and merges the returned metadata before patching both `game_listings` and the canonical `games` row via `patchListingCuration()`.
