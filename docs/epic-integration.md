# Epic Games Integration & Enrichment Pipeline (v2)

This document records the technical details behind QuickCoop v2's Epic Games authentication, library sync, metadata enrichment, and fallback curation pipeline (`src/lib/server/providers/epic.ts`, `src/lib/server/providers/enrichment.ts`, and `addon/`).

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
3. **Server-side token exchange (`POST /api/epic/auth/token-exchange`):**
   ```text
   POST https://account-public-service-prod03.ol.epicgames.com/account/api/oauth/token
   Authorization: Basic <base64(client_id:client_secret)>
   Content-Type: application/x-www-form-urlencoded

   grant_type=authorization_code&code=<authorizationCode>&token_type=eg1
   ```
   Returns `access_token`, `refresh_token`, `expires_in`, `expires_at`, `account_id`, and `displayName`.

---

## 2. Chrome MV3 Extension Relay (`addon/`)

Browser security prevents QuickCoop's web page from reading the cross-origin JSON on `epicgames.com/id/api/redirect`. The lightweight MV3 extension in [`addon/`](../addon/) bridges this cleanly without touching any tokens:

1. **`addon/content-app.js`** runs on `https://quickcoop.me/*` at `document_start`, announcing readiness to the page via `window.postMessage({ type: "epic-ext-ready" })`.
2. **`addon/content-epic.js`** runs on `https://www.epicgames.com/id/api/redirect*` at `document_end`, parses `document.body.innerText` as JSON, extracts `authorizationCode`, and sends `{ type: "epic-auth-code", code }` to the extension service worker.
3. **`addon/background.js`** receives `epic-auth-code` and forwards it via `chrome.tabs.sendMessage` to open QuickCoop tabs.
4. **`addon/content-app.js`** relays `{ type: "epic-auth-code", code }` into the QuickCoop window via `window.postMessage`, where the app posts the code to `POST /api/epic/auth/token-exchange` and closes the Epic popup.

Because the extension only transfers the short-lived `authorizationCode`, OAuth secrets and access/refresh tokens stay strictly server-side.

---

## 3. Token Encryption & Automatic Refresh

- **Encryption at rest:** Both `access_token` and `refresh_token` are encrypted with **AES-256-GCM** (`src/lib/server/crypto.ts`, wire format `base64(12B IV || 16B authTag || ciphertext)`) using `TOKEN_ENCRYPTION_KEY`.
- **Authenticated users (including Better Auth anonymous sessions):** Encrypted tokens are stored in `external_accounts` (unique per `(provider, provider_account_id)` and `(user_id, provider)`). Attempting to link an Epic account already owned by another QuickCoop user throws `DuplicateAccountLinkError` (`409 Conflict`).
- **Pre-session visitors:** If a visitor connects Epic before a Better Auth session exists, encrypted tokens are stored in Turso `kv_cache` under `epic:ephemeral:<uuid>` (30-day TTL) referenced by the `httpOnly` cookie `qcoop_epic_session`. Once the user has a Better Auth session, `POST /api/epic/auth/migrate` promotes the ephemeral record into `external_accounts` and clears the cookie.
- **Proactive refresh:** Both `resolveValidEpicAccount()` and the ephemeral resolver check `tokenExpiresAt <= Date.now() + 5 minutes` (`TOKEN_REFRESH_BUFFER_MS`) and automatically call `POST /account/api/oauth/token` with `grant_type=refresh_token&token_type=eg1`, persisting the rotated encrypted tokens before making downstream Epic calls.

---

## 4. Why `store.epicgames.com/graphql` Was Dropped in v2

In v1, Epic offer tags and descriptions were fetched via `POST https://store.epicgames.com/graphql` (often requiring Python scripts or `epicstore_api` workarounds). In production serverless environments (such as Vercel datacenter IPs), `store.epicgames.com/graphql` sits behind aggressive **Cloudflare bot protection**, returning `403` / JS challenge pages to server-side `fetch()` calls.

QuickCoop v2 drops `store.epicgames.com/graphql` and all Python bridges completely, running 100% in TypeScript against Epic's public REST/CDN services that are not blocked on datacenter IPs.

---

## 5. v2 Metadata & Library Pipeline

When `GET /api/epic/library` runs (`buildEpicGameDetails` in `src/lib/server/providers/epic.ts`):

| Step                     | Endpoint                                                                                                                                     | Auth   | Purpose                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------- | ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1. Owned Library         | `GET library-service.live.use1a.on.epicgames.com/library/api/public/items?includeMetadata=true&platform=Windows`                             | Bearer | Cursor-paginated (up to 25 pages) list of `{ namespace, catalogItemId, appName }`. Filters out Unreal Engine (`namespace === 'ue'`) and deduplicates by `catalogItemId`.                                                                                                                                                                                                                                                               |
| 2. DB Cache Lookup       | Turso `game_listings` + `games`                                                                                                              | —      | Only uncached `catalogItemId`s proceed to network enrichment.                                                                                                                                                                                                                                                                                                                                                                          |
| 3. Catalog Bulk Items    | `GET catalog-public-service-prod06.ol.epicgames.com/catalog/api/shared/bulk/items?includeDLCDetails=true&includeMainGameDetails=true&id=...` | Bearer | Cross-namespace batches of **50 IDs** per call. Provides authoritative `title`, `description`, `keyImages`, and `mainGameItem` (items with `mainGameItem` are classified as `kind: 'dlc'`).                                                                                                                                                                                                                                            |
| 4. Namespace → Slug Map  | `GET store-content.ak.epicgames.com/api/content/productmapping`                                                                              | None   | Maps each unique `namespace` to a store `slug`. Cached in Turso `kv_cache` (`epic:product_mapping`, 24h TTL with a 6h refresh guard when unknown namespaces appear).                                                                                                                                                                                                                                                                   |
| 5. Store-Content Product | `GET store-content.ak.epicgames.com/api/en-US/content/products/{slug}`                                                                       | None   | Fetched per unique slug (concurrency limit: **6**). Extracts from `pages[type="productHome"]`: cover art (`hero.portraitBackgroundImageUrl`, `about.image.src`, `hero.backgroundImageUrl`), descriptions (`about.shortDescription` / `about.description`), `meta.tags`, and structured Windows/PC system requirements (`requirements.systems[].details` parsed into `os`, `processor`, `memoryGb`, `graphics`, `vramGb`, `storageGb`). |
| 6. Persist & Group DLCs  | Turso `upsertListings('epic', ...)`                                                                                                          | —      | Upserts base games before DLCs, merges canonical `games` rows by normalized title across Steam/Epic, and nests owned DLCs under their parent base game card.                                                                                                                                                                                                                                                                           |

### Epic Friends & QCoop Cross-Referencing

- `GET /api/epic/friends` queries `friends-public-service-prod.ol.epicgames.com/friends/api/public/friends/{accountId}` and resolves display names in batches of 100 via `account-public-service-prod03.ol.epicgames.com/account/api/public/account?accountId=...`.
- Because Epic does not allow reading another user's private library directly, QuickCoop cross-references friend `accountId`s against `external_accounts` in Turso. Friends who also use QuickCoop expose `qcoopUserId`, enabling shared library comparison via `GET /api/epic/friend-library/:userId`.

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
