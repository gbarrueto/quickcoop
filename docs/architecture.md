# Arquitectura de QuickCoop v2

Referencia de cómo está hecho QuickCoop: qué datos obtiene, dónde viven, quién puede ver qué y por qué se decidió así. Describe el código de la rama `development`.

**Mantenimiento.** Este documento se actualiza en la misma rama que el cambio, antes de abrir cada PR (regla en [AGENTS.md](../AGENTS.md)). Si un cambio agrega o mueve datos, rutas, permisos, cookies, tablas o decisiones, se corrige la sección que corresponda y se suma una línea a [Registro de decisiones](#14-registro-de-decisiones).

---

## 1. Stack y despliegue

| Pieza         | Elección                                                                                                                 |
| ------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Interfaz      | SvelteKit con Svelte 5 (runes), Tailwind CSS v4, íconos `@lucide/svelte`, i18n con Paraglide JS (`es`, `en`, `pt`, `ja`) |
| Datos cliente | TanStack Query (`src/lib/query-client.svelte.ts`): `staleTime` 5 min, `gcTime` 30 min, sin persistencia                  |
| API           | Una app Hono (`createApi(deps)`) montada en `src/routes/api/[...paths]/+server.ts`                                       |
| Base de datos | Turso (libSQL) con Drizzle ORM; en local `file:local.db`                                                                 |
| Autenticación | Better Auth con email y contraseña (`src/lib/server/auth.ts`)                                                            |
| Despliegue    | Vercel con Node 24.x en `iad1`; solo despliegan `main` y `development` (`vercel.json`)                                   |
| CI            | GitHub Actions en PR y push a `development` y `main`: formato, lint, `svelte-check`, tests, build                        |

Flujo de ramas: cada cambio sale de `development` en su propia rama, entra por PR a `development`, y `development` pasa a `main` con una PR de release. Cada despliegue migra su propia base antes de construir (sección 10).

| Entorno                          | Rama          | Base de Turso                                                     |
| -------------------------------- | ------------- | ----------------------------------------------------------------- |
| Producción (Vercel)              | `main`        | `quickcoop`                                                       |
| Preview (Vercel)                 | `development` | `quickcoop-dev`                                                   |
| Servidor local (`pnpm dev`)      | -             | `quickcoop-dev` vía `.env.local`, o `file:local.db` sin variables |
| Modo de prueba (`pnpm dev:test`) | -             | En memoria, con Steam simulado                                    |

**Modo de prueba (`pnpm dev:test`).** Abre la app en `http://127.0.0.1:5174` con cuentas de Steam ficticias, para probar casos que dependen de los juegos, amigos, familia o privacidad de cada cuenta. El código está en `src/lib/server/simulated/`:

- `scenarios.ts` define los juegos y los escenarios. Cada escenario tiene su usuario de QuickCoop, su cuenta de Steam, un amigo y, si hace falta, una cuenta adicional y una familia. Para agregar un caso se suma una entrada a `SCENARIOS` y se reinicia el servidor.
- `steam.ts` reemplaza `ServerDeps.fetch` y responde como Steam: juegos, perfiles, amigos, familia, detalles y precios. Aplica la privacidad de cada cuenta según quién pregunta (clave del servidor o sesión). Una llamada sin respuesta simulada falla y se registra sin sus parámetros; nunca sale a la red.
- `index.ts` crea la base en memoria y los usuarios. Al recibir la primera petición a la API, la terminal muestra el correo, la contraseña, el resultado esperado y las claves de sesión ficticias de cada escenario. Reiniciar el servidor devuelve los datos al estado inicial.

El modo no lee `.env` ni `.env.local` y quita de `process.env` las claves de servicios reales. `vite.config.ts` impide compilar con él o usarlo en Vercel, y la compilación normal no incluye su código. Usa `127.0.0.1` porque las cookies no distinguen puertos: con `localhost` compartiría la sesión con `pnpm dev`. No cubre el inicio de sesión de Steam (OpenID), QCoop Connector, Epic ni Game Pass.

Las ramas de trabajo no despliegan (`"**": false` en `vercel.json`; `*` no cubre nombres con `/`, como `fix/...`), así que nunca construyen sin base.

Ambas bases están en el grupo `us-east` de Turso (`aws-us-east-1`, Virginia), la misma zona que las funciones de Vercel (`"regions": ["iad1"]` en `vercel.json`): cada consulta es un viaje corto, y una petición hace varias. Las dos se copiaron el 2026-12-17 desde `qcoop` y `qcoop-dev`, del grupo `default` en Tokio, con `.dump`. `quickcoop-dev` tiene datos reales de producción del 2026-12-16.

### Variables de entorno

| Variable                                 | Uso                                                                                                         |
| ---------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN` | Base del entorno (tabla de arriba). Sin ellas se usa `file:local.db`, salvo en Vercel, donde el build falla |
| `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL`  | Sesiones. `TOKEN_ENCRYPTION_KEY` sirve de respaldo solo para firmar la prueba de Steam                      |
| `PUBLIC_APP_URL`, `VERCEL_URL`           | Origen público para OpenID y para el `postMessage` de los popups                                            |
| `STEAM_API_KEY`                          | Clave de la Web API de Steam (ver [sección 6.1](#61-la-clave-de-la-web-api))                                |
| `EPIC_CLIENT_ID`, `EPIC_CLIENT_SECRET`   | Cliente OAuth público del Epic Games Launcher (valores por defecto en el código)                            |
| `IGDB_CLIENT_ID`, `IGDB_CLIENT_SECRET`   | Enriquecimiento opcional con IGDB                                                                           |
| `ITAD_API_KEY`                           | Precios opcionales con IsThereAnyDeal                                                                       |
| `CURATION_SECRET`                        | Protege `/api/admin/curate`                                                                                 |

---

## 2. Flujo de una petición

```mermaid
flowchart LR
  B[Navegador] -->|páginas| SK[SvelteKit]
  B -->|/api/*| H[Hono: createApi]
  H --> MW[Middleware: deps y sesión]
  MW --> R[Routers por área]
  R --> P[Providers: Steam, Epic, Game Pass, IGDB, ITAD]
  R --> D[(Turso / libSQL)]
  P --> D
```

- **Un solo router.** Todas las rutas viven en `src/lib/server/api/`, un router Hono por área (`me`, `secondary-accounts`, `steam/family`, `steam`, `epic`, catálogo, `admin`) montados en `index.ts`. No se agregan endpoints `+server.ts` paralelos.
- **Sesión y hooks.** El middleware de `index.ts` resuelve la sesión de Better Auth solo si la petición trae la cookie de sesión y la ruta no es pública (`/api/auth`, `/api/trending`, `/api/gamepass`, `/api/steam/search`, `/api/steam/requirements`, `/api/catalog/`). Deja `c.get('userId')` y `c.get('user')`. Las páginas leen la sesión con `GET /api/me`. `src/hooks.server.ts` solo corre `paraglideMiddleware` en páginas (no toca `/api/*`) para resolver el idioma de la petición e inyectar `<html lang="...">`; en prerender usa `es`.
- **Errores y validación.** `api.onError` en `index.ts` responde los errores de dominio: todos son `DomainError` (`src/lib/server/errors.ts`), que lleva su status, `code` y `params`. Para un error inesperado, cada ruta declara con `onFailure` el status, `code` y mensaje que devuelve; el registro del servidor guarda solo nombre y mensaje del error. Los cuerpos y queries se validan con zod mediante `@hono/zod-validator` (`zodJson`, `zodQuery` en `shared.ts`), y los middlewares `requireUser` y `requireLinkedSteam` cortan la petición sin sesión o sin Steam vinculado.
- **Dependencias explícitas.** `ServerDeps` (`src/lib/server/deps.ts`) agrupa el cliente libSQL, Drizzle, `fetch`, `ready()` (aplica migraciones pendientes en local y en tests) y las cachés en memoria. Toda función del servidor que toca base, caché o red recibe `deps` como primer parámetro; ningún módulo tiene su propio cliente ni llama a `globalThis.fetch`. Las rutas lo leen con `c.var.deps`. Los tests arman su propia app con `createServerDeps({ client: ':memory:', fetch: fakeFetch, migrate: true })`.

---

## 3. Mapa del código

| Carpeta                        | Contenido                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/routes/`                  | Páginas: `/` (conectar tiendas), `/lobby` (armar el grupo), `/matching` (juegos en común), `/account` (solo con sesión), `/privacy`, `/help/steam` y `/help/steam/<tema>` (guías)                                                                                                                                                                                                                                                                                                                                                      |
| `src/lib/domain/`              | Lógica pura sin red ni Svelte: matching, amigos, familia de Steam, specs, recomendaciones, portadas, estado local                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `src/lib/stores/`              | Estado de la app con runes, uno por tema: sesión (también las specs del grupo), biblioteca, amigos, familia, cuentas adicionales, acceso a Steam y el coordinador `matching`. Los datos del servidor se leen con `reactiveQuery`/`reactiveQueries` (en `query-client.svelte.ts`): cada query toma su clave de la sesión, carga solo mientras una vista la muestra, y una mutación actualiza o invalida las queries afectadas. Al cerrar sesión, `sessionStore.logout()` vacía la caché de queries y cada store limpia su estado propio |
| `src/lib/platforms.ts`         | Registro de tiendas (`STORES`, `STORE_IDS`): nombre, ícono, color y tipo de cada tienda. Las vistas y la curación lo recorren en vez de repetir `'steam' \| 'epic'`                                                                                                                                                                                                                                                                                                                                                                    |
| `src/lib/api-client.ts`        | Cliente de la API sobre `hc<AppType>` de Hono: los tipos de cada respuesta salen de los routers; los tres endpoints NDJSON tienen su propio lector                                                                                                                                                                                                                                                                                                                                                                                     |
| `src/lib/server/api/`          | Routers Hono y ayudas compartidas (`shared.ts`), reglas de acceso a Steam (`steam-access.ts`)                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `src/lib/server/providers/`    | Llamadas a Steam, Epic (auth, cuenta, tienda y listados), Game Pass, acceso a Steam con credencial pegada (incluida la familia) y enriquecimiento                                                                                                                                                                                                                                                                                                                                                                                      |
| `src/lib/server/db/`           | Esquema, migraciones, catálogo, caché, cuentas externas y adicionales, familia de Steam                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `messages/`, `project.inlang/` | Catálogos de traducciones (`es.json`, `en.json`, `pt.json`, `ja.json`) y configuración de Paraglide JS; el código compilado en `src/lib/paraglide/` se genera en build y `pnpm check` (ignorado en git)                                                                                                                                                                                                                                                                                                                                |
| `addon/`                       | Extensión de Chrome QCoop Connector                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `drizzle/`                     | Migraciones SQL versionadas                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `tests/`                       | Vitest: dominio y API contra libSQL en memoria (ver [testing-strategy.md](testing-strategy.md))                                                                                                                                                                                                                                                                                                                                                                                                                                        |

---

## 4. Datos: qué se obtiene y dónde vive

### 4.1 Por dato

| Dato                                                  | Origen                                                                                                                                                           | Dónde vive                                                                                                                | Duración                                                              |
| ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| Cuenta de QuickCoop                                   | Registro con email                                                                                                                                               | `user`, `session`, `account` (Better Auth)                                                                                | Hasta borrar la cuenta                                                |
| Cuenta principal de Steam                             | OpenID, o una sesión que Steam confirma                                                                                                                          | Con sesión: `external_accounts`. Sin sesión: cookie `qcoop_steam_proof` y `localStorage`                                  | Cookie 30 días                                                        |
| Biblioteca de Steam (propia o de un amigo)            | `IPlayerService/GetOwnedGames` con la clave del servidor                                                                                                         | No se guarda: se lee en cada carga. El navegador la tiene en la caché de TanStack Query                                   | 5 a 30 min en el navegador                                            |
| Juegos y amigos propios leídos con acceso             | `GetOwnedGames` y `IFriendsListService` con el acceso del usuario                                                                                                | `steam_access`, `steam_access_games` (con horas jugadas), `steam_access_friends` (solo SteamID)                           | Hasta la próxima lectura o desconectar Steam                          |
| Juegos de amigos leídos con el acceso propio          | `GetOwnedGames` de cada amigo con el acceso del usuario, en la misma lectura                                                                                     | Solo IndexedDB del navegador de quien leyó (`quickcoop` / `steamReads`); el servidor no los guarda                        | Hasta la próxima lectura, "Forget" o cerrar sesión                    |
| Juegos y amigos propios leídos con acceso, sin cuenta | La misma lectura, en `POST /api/steam/access/browser`                                                                                                            | Solo IndexedDB del navegador (`quickcoop` / `steamReads`); el servidor no los guarda                                      | Hasta la próxima lectura, "Forget", desconectar Steam o cerrar sesión |
| Juegos ocultos y ajuste de juegos para adultos        | Elección del usuario con cuenta en `/matching` y `/account`                                                                                                      | `hidden_games` (nombre normalizado y nombre visible), `user.show_adult_games`                                             | Hasta que el usuario lo cambie o borre su cuenta                      |
| Moneda preferida                                      | Elección del usuario con cuenta, al registrarse (opcional) o en `/account`                                                                                       | `user.preferred_currency`                                                                                                 | Hasta que el usuario la cambie o borre su cuenta                      |
| Lista de amigos de Steam                              | `ISteamUser/GetFriendList` + `GetPlayerSummaries`                                                                                                                | No se guarda. Para revisar permisos, solo los SteamID quedan en memoria del proceso                                       | 5 min en memoria                                                      |
| Cuenta de Epic y sus amigos                           | OAuth de Epic, token usado una vez                                                                                                                               | Con sesión: `external_accounts` (`display_name`, `friends_json`). Sin sesión: `kv_cache` `epic:snapshot:<uuid>`           | Invitado: 7 días                                                      |
| Biblioteca de Epic                                    | Library service de Epic durante la sincronización                                                                                                                | Con sesión: `user_games`. Sin sesión: dentro del snapshot de invitado                                                     | Hasta la próxima sincronización                                       |
| Cuentas adicionales de Steam                          | OpenID con esa cuenta, o su sesión (Connector o `steamLoginSecure`), usada una vez                                                                               | `secondary_accounts`; los juegos públicos se leen en cada carga y los leídos con sesión quedan en `secondary_steam_games` | Hasta quitarla o, los juegos, hasta la próxima lectura con sesión     |
| Cuentas adicionales de Epic                           | OAuth de Epic, token usado una vez                                                                                                                               | `secondary_accounts` + `secondary_account_games`                                                                          | Hasta la próxima actualización ("Update")                             |
| Familia de Steam                                      | A mano, o en la lectura con acceso a Steam (Connector o `steamLoginSecure`)                                                                                      | `steam_family_groups`, `steam_family_members`; leída de Steam también `steam_family_apps`                                 | Hasta borrarla o desconectar Steam                                    |
| Game Pass del jugador                                 | El jugador marca que lo tiene                                                                                                                                    | `localStorage` (`hasGamePass`)                                                                                            | En ese navegador                                                      |
| Catálogo de Game Pass                                 | Catálogo público de Microsoft                                                                                                                                    | `kv_cache` `xbox:gamepass_catalog`                                                                                        | 24 h                                                                  |
| Lista importada de juegos                             | El jugador la arma en el diálogo de importar                                                                                                                     | `localStorage` (`importedGames`)                                                                                          | En ese navegador                                                      |
| Specs del PC propio                                   | El jugador                                                                                                                                                       | Con sesión: `user.player_specs_json` y `localStorage`. Sin sesión: `localStorage`                                         | Hasta cambiarlas                                                      |
| Specs de otros jugadores del grupo                    | El jugador, en el diálogo de requisitos                                                                                                                          | Solo memoria (`sessionStore.friendSpecs`)                                                                                 | Hasta recargar                                                        |
| Mostrar instrucciones de Steam                        | El jugador, con el interruptor del diálogo de acceso a Steam                                                                                                     | `localStorage` (`showSteamSteps`)                                                                                         | En ese navegador                                                      |
| Orden de los juegos en `/matching`                    | El jugador                                                                                                                                                       | `localStorage` (`gameSort`)                                                                                               | En ese navegador                                                      |
| Uniones manuales de amigos                            | El jugador, con "Link account"                                                                                                                                   | `localStorage` (`mergedFriendGroups`)                                                                                     | En ese navegador                                                      |
| Uniones automáticas de amigos                         | Cuentas de un mismo usuario de QuickCoop                                                                                                                         | No se guardan: se derivan de `external_accounts` en cada carga                                                            | -                                                                     |
| Datos de juegos (nombre, tags, co-op, etc.)           | Steam `appdetails`, Epic store-content y catalog, IGDB, ITAD                                                                                                     | `games` + `game_listings` (catálogo compartido)                                                                           | Se refresca al faltar datos                                           |
| Requisitos de PC                                      | `pc_requirements` de Steam                                                                                                                                       | `game_listings.requirements_json`                                                                                         | Con el listado                                                        |
| Precio de un juego de Steam en una moneda             | Steam `appdetails` con `filters=price_overview` y el `cc` de la tienda de esa moneda (`STEAM_CURRENCY_COUNTRIES`), hasta `STEAM_PRICE_BATCH` juegos por petición | `kv_cache` `steam:price:<moneda>:<appid>` (`null` si esa tienda no lo vende con precio)                                   | 6 h                                                                   |
| Juegos populares                                      | Steam                                                                                                                                                            | `kv_cache` `steam:trending_multiplayer`                                                                                   | 24 h                                                                  |
| Token de IGDB                                         | Twitch `client_credentials`                                                                                                                                      | `kv_cache` `igdb:oauth_token`                                                                                             | Su expiración menos 5 min                                             |
| Mapa de productos de Epic                             | `store-content` de Epic                                                                                                                                          | `kv_cache` `epic:product_mapping`                                                                                         | 24 h                                                                  |

### 4.2 Lo que nunca se guarda

- **Tokens de Epic** (`access_token`, `refresh_token`): se usan en memoria durante una petición y se revocan con `sessions/kill` en un `finally`. Ninguna tabla, caché, cookie ni `localStorage` los recibe.
- **`steamLoginSecure` y el JWT de Steam de un usuario**: se usan en una sola petición para leer su cuenta y se descartan. No se registran en logs ni aparecen en errores.
- **Contraseña de Steam**: el inicio de sesión es OpenID; QuickCoop solo recibe el SteamID64.
- **La sesión de Steam que entrega QCoop Connector**: la extensión lee la cookie `steamLoginSecure` (permiso `cookies`) solo cuando el usuario pide una lectura, y QuickCoop la trata igual que una pegada.
- **El grafo de amigos de Steam** en `kv_cache`: los SteamID de una lista de amigos viven solo en la memoria del proceso, 5 minutos.

### 4.3 Base de datos

Esquema en [`src/lib/server/db/schema.ts`](../src/lib/server/db/schema.ts).

| Tabla                                | Contenido                                                                                                                                                                                                                                                                             |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `user`                               | Usuario de Better Auth: `name`, `email` único, `player_specs_json`, `show_adult_games`, `preferred_currency`                                                                                                                                                                          |
| `session`, `account`, `verification` | Tablas estándar de Better Auth                                                                                                                                                                                                                                                        |
| `external_accounts`                  | Cuenta principal por tienda: `provider` (`steam` \| `epic`), `provider_account_id`, `display_name` (solo Epic: el nombre de Steam se lee en vivo con `GetPlayerSummaries`), `friends_json` (Epic), `last_synced_at`. Únicos `(provider, provider_account_id)` y `(user_id, provider)` |
| `secondary_accounts`                 | Hasta 3 cuentas adicionales por tienda y usuario. Único `(provider, provider_account_id)`. Una cuenta de tienda es principal de alguien o adicional de alguien, nunca ambas (lo revisa el código)                                                                                     |
| `secondary_account_games`            | Juegos de una cuenta adicional de Epic, como se leyeron en su última sincronización                                                                                                                                                                                                   |
| `secondary_steam_games`              | Juegos de una cuenta adicional de Steam leídos con su sesión: `app_id`, `name`, `playtime_minutes`. `secondary_accounts.steam_read_at` guarda cuándo                                                                                                                                  |
| `games`                              | Juego canónico entre tiendas: `normalized_name`, tags, modos co-op, `rating` (0 a 100 o `null`), `max_players` (ya no se escribe ni se lee), `kind` (`game` \| `dlc`), `is_nsfw`                                                                                                      |
| `game_listings`                      | Ficha de cada tienda (`steam` \| `epic` \| `xbox`): imágenes, requisitos, tags, precio, `provider_meta_json`, `parent_listing_id` para DLC. Único `(provider, store_game_id)`                                                                                                         |
| `user_games`                         | Juegos de Epic de un usuario con sesión (Steam no se guarda aquí)                                                                                                                                                                                                                     |
| `steam_family_groups`                | Una familia por usuario: `source` (`manual` \| `steam_sync`), `enabled`, nombre de Steam si se leyó de Steam (`steam_family_group_id` ya no se escribe)                                                                                                                               |
| `steam_family_members`               | SteamID64 de cada miembro                                                                                                                                                                                                                                                             |
| `steam_family_apps`                  | Biblioteca compartida que Steam informó (solo `steam_sync`): `owner_steam_ids_json`, `shareable`                                                                                                                                                                                      |
| `steam_access`                       | Última lectura de la cuenta de Steam propia: `steam_id` (cuenta principal al leer), `friends_read_at`, `synced_at`                                                                                                                                                                    |
| `steam_access_games`                 | Juegos de esa lectura: `app_id`, `name`, `playtime_minutes`                                                                                                                                                                                                                           |
| `steam_access_friends`               | SteamID de los amigos de esa lectura                                                                                                                                                                                                                                                  |
| `hidden_games`                       | Juegos que el usuario ocultó: `match_key` (el nombre normalizado con que el matching junta juegos entre tiendas) y `name`                                                                                                                                                             |
| `kv_cache`                           | Caché con TTL: `key`, `value_json`, `expires_at`. Tiene una capa en memoria (máx. 5 min, 500 entradas) que se salta con `skipL1`                                                                                                                                                      |

Garantías del catálogo (`db/catalog.ts`): los juegos base se guardan antes que sus DLC; dos tiendas con el mismo `normalized_name` comparten la fila de `games` y suman tags y modos; volver a guardar un listado lo actualiza en su lugar sin dejar filas huérfanas.

### 4.4 Cookies

| Cookie                | Contenido                                   | Duración    | Uso                                                                                                     |
| --------------------- | ------------------------------------------- | ----------- | ------------------------------------------------------------------------------------------------------- |
| Sesión de Better Auth | Token de sesión                             | Better Auth | Usuario con sesión                                                                                      |
| `qcoop_steam_proof`   | `steamId.expiresAt.firma` (HMAC)            | 30 días     | Prueba de que ese navegador demostró tener esa cuenta de Steam (OpenID o una sesión que Steam confirmó) |
| `qcoop_steam_state`   | Estado del inicio de sesión OpenID          | 10 min      | Solo el navegador que empezó el inicio de sesión puede terminarlo                                       |
| `qcoop_epic_session`  | UUID del snapshot de invitado en `kv_cache` | 7 días      | Epic sin sesión                                                                                         |
| `qcoop_locale`        | Código de idioma (`es`, `en`, `pt`, `ja`)   | 400 días    | Idioma elegido en el selector (`SameSite=Lax`, `Secure` en HTTPS)                                       |

### 4.5 Navegador

- `localStorage` `qcoop:local-state:v2` (`src/lib/domain/local-state.ts`): `steamId`, `epicAccountId`, `hasGamePass`, `importedGames`, `playerSpecs`, `mergedFriendGroups`, `showSteamSteps`, `gameSort`. Cerrar sesión lo limpia.
- Caché de TanStack Query, en memoria.
- IndexedDB `quickcoop`, almacén `steamReads` (`src/lib/steam-read-cache.ts`), versión 2: un registro por lector, `user:<id>` con cuenta o `steam:<SteamID>` sin cuenta, con la hora de la lectura, los juegos de cada amigo por SteamID (`appId`, nombre, horas jugadas) y, solo sin cuenta, los juegos propios (tarjetas completas) y la lista de amigos. Cada lectura con acceso a Steam reemplaza el registro de su lector; con cuenta solo si trae la lista de amigos. "Forget saved games and friends" y desconectar Steam borran el del lector, y cerrar sesión borra todos. Al abrir la versión 2 se borra el almacén `steamFriendGames` de la versión 1.

---

## 5. Usuario anónimo y usuario con cuenta

### 5.1 Qué puede hacer cada uno

| Función                                                 | Anónimo                                             | Con cuenta              |
| ------------------------------------------------------- | --------------------------------------------------- | ----------------------- |
| Conectar Steam, Epic y Game Pass; importar una lista    | Sí, desde `/`                                       | Sí                      |
| Ver su biblioteca y sus amigos de Steam y Epic          | Sí                                                  | Sí                      |
| `/lobby` y `/matching`                                  | Sí, con al menos una fuente conectada               | Sí                      |
| Specs propias                                           | Solo en ese navegador                               | Guardadas en la cuenta  |
| `/account` (configuración)                              | No: redirige a `/` y abre el inicio de sesión       | Sí                      |
| Familia de Steam                                        | No: se ofrece iniciar sesión                        | Sí                      |
| Acceso a Steam (juegos y amigos aunque sean privados)   | Sí, desde `/` o `/matching`; queda en ese navegador | Sí, en `/account`       |
| Cuentas adicionales                                     | No                                                  | Hasta 3 por tienda      |
| Ver qué amigos están en QuickCoop (insignia QCoop)      | Sí, en Steam y en Epic                              | Sí                      |
| Contar la biblioteca de Epic de un amigo con cuenta     | Si son amigos en Epic en ambas direcciones          | Igual                   |
| Contar las cuentas adicionales y la familia de un amigo | No                                                  | Si son amigos (ver 5.3) |
| Sus juegos de Epic cuentan para sus amigos              | No                                                  | Sí                      |

Al iniciar sesión, el diálogo pregunta qué conexiones de invitado conservar: Steam se vincula con `POST /api/steam/link` (exige un inicio de sesión con Steam de menos de 24 horas), Epic con `POST /api/epic/auth/migrate` (snapshot de menos de 60 minutos), y `POST /api/auth/discard-guest` borra el resto. Iniciar sesión lleva a `/lobby`; cerrar sesión lleva a `/`.

### 5.2 Quién ve una biblioteca de Steam

QuickCoop lee Steam con una sola clave de servidor, y Steam responde a esa clave con todo lo que su dueño podría ver, incluidas bibliotecas en "solo amigos". Por eso el servidor, y no Steam, decide quién recibe los juegos de una cuenta (`canSeeSteamLibrary` en `src/lib/server/api/steam-access.ts`). `GET /api/steam/library` entrega la biblioteca de un SteamID solo si es:

1. Una cuenta de quien pide: la de su prueba `qcoop_steam_proof`, su cuenta principal vinculada, una de sus cuentas adicionales o un miembro de su propia familia de Steam.
2. Un amigo de Steam de esas cuentas. La amistad se revisa en ambas listas, porque en Steam es mutua: si una es privada, responde la otra. Una lista privada que su dueño guardó con acceso a Steam cuenta como la de Steam.
3. La cuenta principal de un usuario de QuickCoop que es su amigo (en Steam, o en Epic en ambas direcciones).

Sin ninguna cuenta de Steam probada responde 401; si no se cumple ninguna condición, 403. `GET /api/steam/friends` solo responde al dueño de la cuenta.

Las cuentas adicionales y la familia de un amigo nunca se piden por SteamID: se leen a través de ese amigo (`/api/secondary-accounts/of/:userId` y `/api/steam/family/of/:userId`), que arman la respuesta en el servidor.

Antes de entregar cualquier biblioteca (Steam, Epic, cuentas adicionales y la familia), el servidor aplica las elecciones de su dueño (`applyOwnerVisibility` en `src/lib/server/db/game-visibility.ts`): quita los juegos que ocultó y, salvo que active "Show adult games", los juegos para adultos. Una cuenta sin usuario de QuickCoop usa el valor por defecto: sin juegos para adultos. Así se aplica igual para el dueño y para quien lo mira. Game Pass y la lista importada no tienen dato de contenido para adultos: en ellas el navegador solo quita los juegos ocultos.

### 5.3 Qué ven los demás de un usuario con cuenta

| Dato del usuario                     | Quién lo ve                                                                                                           |
| ------------------------------------ | --------------------------------------------------------------------------------------------------------------------- |
| Que está en QuickCoop                | Sus amigos de Steam y de Epic, al cargar su propia lista de amigos                                                    |
| Biblioteca principal de Steam        | Él y sus amigos de Steam, y sus amigos de QuickCoop (regla 5.2). Si Steam la oculta, la que guardó con acceso a Steam |
| Biblioteca de Epic                   | Amigos de Epic en ambas direcciones, con su Epic sincronizado                                                         |
| Cuentas adicionales (juegos)         | Sus amigos de QuickCoop (Steam, o Epic en ambas direcciones)                                                          |
| Familia de Steam (miembros y juegos) | Miembros de esa familia y sus amigos de Steam                                                                         |
| Juegos ocultos y ajuste de adultos   | Nadie. Solo cambian lo que los demás reciben de sus bibliotecas                                                       |
| Moneda preferida                     | Nadie. Solo cambia los precios que se le muestran                                                                     |
| Specs, email, uniones manuales       | Nadie                                                                                                                 |

---

## 6. Steam

### 6.1 La clave de la Web API

`STEAM_API_KEY` pertenece a una cuenta de Steam. Steam contesta `GetOwnedGames` y `GetFriendList` según las amistades de esa cuenta: una biblioteca en "solo amigos" se lee si su dueño es amigo de la cuenta de la clave. Consecuencias:

- La regla de acceso de la sección 5.2 evita que esto filtre bibliotecas a terceros.
- Una biblioteca en "solo amigos" de alguien que no es amigo de la cuenta de la clave no se puede leer con ella, aunque quien mira sí sea su amigo. Si su dueño dio acceso a Steam (6.6), se usa la guardada.
- Steam no expone sin credenciales si una biblioteca es pública: el ajuste "detalles de juegos" no aparece en el XML público del perfil, y la página de juegos exige iniciar sesión.

### 6.2 Inicio de sesión (OpenID 2.0)

`redirectToSteamSignIn` y `finishSteamSignIn` (`api/shared.ts`) se comparten entre la cuenta principal y las adicionales. Una respuesta de Steam se acepta solo si:

- llega al navegador que empezó (cookie `qcoop_steam_state`, 10 minutos);
- es reciente y tiene firmados todos los campos que importan (`return_to`, `claimed_id`, `identity`, nonce);
- Steam confirma la firma (`check_authentication`).

El popup responde con `window.opener.postMessage` y también por `BroadcastChannel('qcoop-auth-popup')`, porque el formulario de Steam puede cortar el vínculo con la ventana que lo abrió. Quien escucha ignora respuestas repetidas; si el popup se cierra sin respuesta, `/account` vuelve a leer las cuentas adicionales.

Al terminar se firma `qcoop_steam_proof`. Sin cuenta de QuickCoop también la firma `POST /api/steam/access/browser`, cuando Steam confirma la sesión (6.6). Sirve 30 días para ver bibliotecas, pero vincular la cuenta a QuickCoop exige una prueba de menos de 24 horas.

### 6.3 Biblioteca, amigos y requisitos

- `GET /api/steam/library` lee `GetOwnedGames`, completa hasta 30 juegos nuevos por petición con `appdetails` y los guarda en el catálogo. Con `stream=1` y juegos sin catalogar responde NDJSON con el progreso. Con `enrich=false` devuelve solo nombre y portada (amigos).
- Toda lectura de `GetOwnedGames` (clave del servidor, sesión o clave del usuario) usa `STEAM_OWNED_GAMES_PARAMS` (`src/lib/server/providers/steam.ts`). `include_all_free_games` trae los juegos gratis de la biblioteca aunque nunca se hayan jugado o Steam no dé licencia por ellos; con solo `include_played_free_games` faltan. `include_family_licenses` queda fuera: los juegos prestados los cuenta la familia de Steam (6.4).
- Un perfil privado o sin juegos visibles devuelve `isPrivate: true`.
- Un juego es para adultos solo si Steam lo describe con contenido sexual o desnudos (descriptores de contenido 3 y 4), guardado en `games.is_nsfw`. La edad mínima ya no cuenta. Un juego marcado con la regla anterior (sin descriptores guardados) se vuelve a leer de `appdetails` la próxima vez que una carga con enriquecimiento lo pide.
- `GET /api/steam/friends` devuelve los amigos con perfil e indica cuáles están en QuickCoop.
- `GET /api/steam/requirements` lee los requisitos mínimos desde el catálogo o desde `appdetails`.

### 6.4 Familia de Steam (Steam Families)

Solo para usuarios con cuenta y Steam vinculado. Tres formas de armarla, ordenadas de más a menos confiable; la interfaz no promociona igual la tercera:

1. **A mano:** el usuario elige miembros (amigos o un link/SteamID, máximo 6 con él). Se guardan solo los miembros; sus bibliotecas públicas se leen en cada carga.
2. **QCoop Connector** y 3. **`steamLoginSecure` pegado (avanzado):** forman parte de la lectura con acceso a Steam (6.6). Con el JWT el servidor llama a `IFamilyGroupsService`. Si Steam dice que el usuario no está en ninguna familia, se borra una familia leída de Steam; una armada a mano se conserva.

Las vías 2 y 3 guardan la biblioteca compartida en `steam_family_apps`, que incluye miembros con biblioteca privada. Steam marca con `exclude_reason` los juegos que no se pueden prestar; el catálogo marca `familySharing` con la categoría 62 de Steam.

Reglas de matching (`src/lib/domain/steam-family.ts`): un juego de la familia cuenta para un jugador si alguien de su familia lo tiene y se puede prestar; varios jugadores de la misma familia juegan a la vez solo si hay una copia por jugador (`owner_steam_ids.length`), salvo juegos gratuitos. Un jugador no necesita copia de la familia si tiene el juego fuera de ella (`outsideFamily`): en otra tienda, en una cuenta adicional de Steam que no es miembro o en otra cuenta de Steam de un perfil unido. Para un amigo, `GET /api/secondary-accounts/of/:userId` separa los juegos de sus cuentas adicionales que comparten familia con su cuenta principal (`steamFamily`) de los demás (`steam`), sin enviar los SteamID de esas cuentas. Las tarjetas de `/matching` marcan los juegos prestados por la familia. Un juego al que todos tienen acceso pero para el que faltan copias (`gamesLackingCopies`) va a la sección "No disponible" con las copias que hay y las que hacen falta; uno que a alguien le falta no se muestra.

### 6.6 Acceso a Steam

Conectar Steam y dar acceso son lo mismo: niveles de acceso a la cuenta propia. `steamAccess.level` (`src/lib/stores/steam-access.svelte.ts`) los deriva de la cuenta vinculada y de si hay una lectura guardada:

| Nivel    | Cómo se obtiene                                        | Qué lee QuickCoop                                                                                              |
| -------- | ------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------- |
| Público  | Inicio de sesión con Steam (6.2), sin lectura guardada | Lo que el perfil muestra en público (biblioteca y lista de amigos), con la clave del servidor                  |
| Completo | Sesión de Steam: QCoop Connector o `steamLoginSecure`  | Biblioteca y lista de amigos aunque sean privadas, los juegos de amigos en "solo amigos" y la familia de Steam |

El acceso público se completa poniendo en público el perfil, los detalles de juegos y la lista de amigos en Steam (no se pega nada). La clave de Web API propia del usuario no es un nivel: `GetFriendList` no devuelve una lista de amigos en "solo amigos" ni a la clave de su dueño, así que solo servía a quien tiene la biblioteca privada y la lista pública. En `/account` la fila de Steam muestra el nivel y, como Epic, "<n> juegos · actualizado el <fecha y hora>": de la lectura guardada, o con acceso público de la última carga de `GET /api/steam/library` ("Steam oculta tu biblioteca" si Steam la oculta). Actualizar abre el diálogo de acceso; con acceso público lleva un punto de aviso ("acceso incompleto" en su nombre). Sin Steam vinculado, con o sin cuenta de QuickCoop, el diálogo abre en "Conectar Steam" (`SteamConnectChoice`): se elige Público (el valor inicial) o Completo con un interruptor entre los dos nombres, que dicen qué necesita cada nivel, y una fila de emblemas enciende lo que lee el nivel elegido; pulsar un emblema explica ese dato. Público abre el inicio de sesión con Steam; Completo lleva a sus pasos. La familia de Steam solo se muestra con cuenta. Con Steam vinculado abre en "Sincronizar Steam": el avatar y el nivel; juegos, amigos y fecha de la última lectura en columnas; una pista de niveles (Público → Completo) con lo que suma cada uno, donde Completo sin alcanzar lleva a sus pasos; y la forma de sincronizar del nivel actual (QCoop Connector o la clave de sesión; o los pasos para poner el perfil en público y comprobar la biblioteca). El interruptor "Mostrar instrucciones" oculta los pasos y listas de cada forma de leer y se guarda en `localStorage`. Las cuentas adicionales usan el mismo formato de juegos y fecha.

Un usuario con cuenta puede dar a QuickCoop acceso a su propia cuenta de Steam desde `/account` (Conectar o Actualizar en la fila de Steam) o desde el diálogo de la familia ("Import from Steam", que abre el mismo diálogo de acceso: la familia no tiene una lectura propia). Una sola lectura (`POST /api/steam/access`) trae sus juegos con horas jugadas, su lista de amigos y su familia. Steam responde a esa sesión como a su dueño, así que entrega la biblioteca y la lista aunque sean privadas. Vías, de más a menos recomendada:

1. **QCoop Connector:** entrega el valor de la cookie `steamLoginSecure` de `store.steampowered.com`, solo si es de la cuenta vinculada (o de la que tenga sesión, si no hay ninguna vinculada).
2. **`steamLoginSecure` pegado (avanzado).**

El servidor comprueba que la sesión sea de la cuenta vinculada (`sub` del JWT) y que no haya vencido (`exp` del JWT; una vencida se rechaza con `access_session_expired` sin consultar a Steam), usa la sesión y la descarta. Si Steam responde 401 o 403, el error es `steam_session_rejected` (sesión cerrada o anulada). Con QCoop Connector, el diálogo muestra esos errores con un texto que pide renovar la sesión en la tienda de Steam en vez de pegar una clave. Si el usuario no tiene Steam vinculado, una sesión vincula la cuenta de su `sub`, reemplazando el inicio de sesión con Steam: solo después de que Steam respondió a `IFriendsListService/GetFriendsList` (una respuesta sin amigos también cuenta), que solo contesta a una sesión válida de su dueño (`GetOwnedGames` puede contestar una biblioteca pública aunque la sesión sea falsa). Antes de vincular, el diálogo muestra el nombre y el avatar de esa cuenta (`POST /api/steam/access/account`, que lee el `sub`, rechaza una cuenta que ya tiene otro usuario o que es adicional del mismo usuario, y no guarda nada) y pregunta si es la cuenta que quiere conectar; "No, usar otra cuenta" abre la tienda de Steam en otra pestaña y explica cómo cerrar sesión ahí. Una cuenta de Steam ya vinculada a otro usuario se rechaza (409). Quien no quiera dar acceso puede vincular Steam con el inicio de sesión de Steam desde el mismo diálogo. Lo leído reemplaza la lectura anterior; una lectura sin la lista de amigos conserva la guardada. Uso:

- `GET /api/steam/library` usa Steam en vivo; si Steam la oculta, la guardada (campo `savedAt`).
- La lista guardada se usa si la de Steam es privada: en `GET /api/steam/friends` y en la regla de acceso (5.2).
- `GET /api/steam/friends` no marca como privado a un amigo que guardó sus juegos.

La misma lectura trae también los juegos de hasta `MAX_FRIEND_LIBRARIES` amigos (`readFriendLibraries` en `src/lib/server/providers/steam-access.ts`, de a 8 en paralelo), tal como Steam se los muestra a quien leyó: así entran los amigos en "solo amigos" que la clave del servidor no ve. El servidor les aplica la visibilidad de cada dueño (`applyVisibilityByAccount`: juegos ocultos y, por defecto, sin juegos para adultos), los devuelve en `friendLibraries` y no los guarda. El navegador los guarda en IndexedDB (4.5). Cuando `GET /api/steam/library` dice que un amigo es privado, la lista de amigos usa esos juegos guardados, y ese amigo deja de mostrarse como privado.

Desconectar Steam o "Forget saved games and friends" (`DELETE /api/steam/access`) borra la lectura; "Forget" borra también los juegos de amigos guardados en ese navegador.

Sin cuenta de QuickCoop, la misma lectura se pide desde el diálogo de acceso, que se abre en `/`, en `/lobby` o desde los avisos de biblioteca privada de `/matching` ("Read with your Steam access", en el aviso de la biblioteca propia o de un amigo privado) con `POST /api/steam/access/browser`. El navegador manda en `steamId` la cuenta que ya tiene conectada: una sesión de otra cuenta se rechaza (403). Sin Steam conectado, la sesión conecta la cuenta de su `sub`, después de la misma confirmación de nombre y avatar. Si la cookie `qcoop_steam_proof` no es de esa cuenta, el servidor exige que Steam responda la lista de amigos (si no, 400 `access_unconfirmed`) y entonces firma la cookie. Desconectar Steam borra la cookie y la lectura guardada en el navegador. El servidor devuelve los juegos propios como tarjetas del catálogo (`steamLibraryCards` en `src/lib/server/api/steam.ts`, el mismo armado que `GET /api/steam/library`, con la visibilidad por defecto: sin juegos para adultos), la lista de amigos con sus cuentas de QuickCoop (`withQcoopFriends`) y los juegos de esos amigos (`friendLibraries`), y no guarda nada. El navegador lo guarda en IndexedDB (4.5) y lo usa cuando Steam marca privada la biblioteca o la lista de amigos. Para la biblioteca de un amigo, también cuando `GET /api/steam/library` la rechaza (401 o 403) porque el servidor no puede comprobar la amistad con listas privadas: Steam ya mostró esos juegos a la sesión de quien mira.

### 6.5 Cuentas adicionales

Una cuenta principal por tienda (amigos e identidad) y hasta 3 adicionales que solo suman juegos, sin amigos ni familia de Steam. Una cuenta no puede ser principal de alguien y adicional de otro. Cuentan para los amigos de QuickCoop que eligen a su dueño. Las de Epic guardan sus juegos y se actualizan con "Update".

Una de Steam se agrega de dos formas, con los mismos niveles que la principal (6.6):

- **Público:** inicio de sesión con Steam. Sus juegos se leen en cada carga con la clave del servidor.
- **Completo:** su sesión, por QCoop Connector o `steamLoginSecure` pegado (`POST /api/secondary-accounts/steam`). El diálogo confirma antes el nombre y el avatar. Se valida como en 6.6: Steam debe responder la lista de amigos a esa sesión. La lista se descarta y la sesión no se guarda. Al actualizar, la sesión debe ser de esa misma cuenta. Los juegos quedan en `secondary_steam_games`.

Se usa Steam en vivo y, si oculta la biblioteca, la lectura guardada. Esa lectura solo la reciben el dueño (`GET /api/steam/library`) y sus amigos de QuickCoop (`/api/secondary-accounts/of/:userId`): ser amigo de Steam de la cuenta adicional no basta. `GetOwnedGames` no incluye los juegos prestados por una familia, así que una cuenta adicional nunca los suma como propios.

`SecondSteamDialog` y `SteamAccessDialog` comparten las piezas de `src/lib/components/account/` (elección de nivel, confirmación, formas de leer, estado y pista de niveles).

---

## 7. Epic Games

### 7.1 Cliente OAuth

Epic no ofrece registro de apps de terceros para leer bibliotecas. QuickCoop usa el cliente público del Epic Games Launcher, como Playnite, Heroic o Legendary (`EPIC_CLIENT_ID`, `EPIC_CLIENT_SECRET`, con valores por defecto). El servidor arma la URL de inicio de sesión en `/api/epic/auth/login`, para que el ID de cliente viva en un solo lugar.

### 7.2 Sincronización sin guardar tokens

1. El usuario inicia sesión en Epic y abre `epicgames.com/id/api/redirect?clientId=...&responseType=code`, que muestra un `authorizationCode`.
2. El código llega a QuickCoop pegado a mano o por QCoop Connector.
3. `POST /api/epic/sync` cambia el código por un `access_token` en memoria y lee:
   - la biblioteca (`library-service`, hasta 25 páginas, sin el namespace `ue`);
   - los datos base y la relación DLC→juego en `catalog/bulk`, de a 50;
   - los amigos y sus nombres (si falla, la biblioteca igual se guarda).
4. En un `finally`, revoca la sesión con `DELETE .../oauth/sessions/kill/{access_token}`. Todas las lecturas que usan el token van antes de revocar y antes de cualquier escritura en la base, para que el token viva lo menos posible.
5. Con sesión guarda la cuenta en `external_accounts` y los juegos en `user_games`. Sin sesión guarda un snapshot sin tokens en `kv_cache` `epic:snapshot:<uuid>` (7 días), referenciado por la cookie `qcoop_epic_session`.

Vincular una cuenta de Epic que ya es de otro usuario responde 409 (`account_duplicate_other`).

### 7.3 Enriquecimiento posterior sin token

`GET /api/epic/library` completa hasta 35 juegos pendientes por petición con endpoints públicos (`store-content.ak.epicgames.com`: `productmapping` y `/products/{slug}`) y, si están configurados, IGDB e ITAD. Agrupa los DLC bajo su juego base. `store.epicgames.com/graphql` no se usa: Cloudflare bloquea las IP de centros de datos.

### 7.4 Amigos

`GET /api/epic/friends` lee `friends_json` (o el snapshot) y marca qué amigos están en QuickCoop. `GET /api/epic/friend-library/:userId` exige amistad en ambas direcciones: cada uno debe tener al otro en su lista sincronizada.

---

## 8. Otras fuentes y el catálogo

- **Game Pass:** el jugador indica que lo tiene; el catálogo público de PC Game Pass se cachea 24 h.
- **Lista importada:** juegos que el jugador busca en Steam y agrega; viven en `localStorage`.
- **Juegos populares:** juegos multijugador populares de Steam, para el fondo y el panel de `/`.
- **Enriquecimiento opcional** (`providers/enrichment.ts`): IGDB aporta géneros, modos multijugador, máximo de jugadores y `total_rating`; ITAD aporta precios de Steam (tienda 61) o Epic (tienda 16). Sin credenciales devuelven `null`. `mergeEnrichedMetadata` conserva un rating existente.
- **Precios en la moneda preferida:** el catálogo guarda el precio de la tienda de Steam de EE. UU. Con una moneda preferida, el navegador (`storePricesStore`) pide a `GET /api/steam/prices` el precio de cada juego de Steam que muestra (tarjetas de la grilla, diálogo de requisitos, recomendaciones), juntando en una petición los que se dibujan a la vez. Mientras carga no muestra precio; si el servidor no pudo leerlo, muestra el del catálogo; un juego gratis en el catálogo sigue como gratis. Sin moneda elegida, y para quien no tiene cuenta, se ven los precios del catálogo.
- **Secciones de `/matching`:** debajo de los juegos en común van "Juegos gratis" (abierta) y "No disponible" (cerrada), cada una solo si tiene juegos. Los filtros y el orden se aplican a las tres. Se filtra por categoría, por co-op y por origen (Steam, familia, Epic, Game Pass, lista importada): un juego pasa si cualquiera de los orígenes elegidos lo tiene, y uno que solo tiene un amigo cuenta en el origen de su plataforma (`gameSources`). El filtro de origen aparece cuando hay juegos de dos orígenes o más. El orden (`sortGames`) es el de la biblioteca, por nombre, por nota o por precio del catálogo; los juegos sin nota o sin precio van al final. El navegador recuerda el orden, no los filtros. "Juegos gratis" son los juegos gratuitos que alguien del grupo tiene y no todos (`freeGamesNotShared`). Las bibliotecas de Steam de los amigos llegan sin precios, así que el navegador manda sus `appId` a `POST /api/steam/free-games`, que devuelve los gratuitos según el catálogo y consulta en Steam hasta `STEAM_LIBRARY_MAX_NEW` juegos que el catálogo no tiene. La respuesta aplica los juegos ocultos y para adultos de quien mira. Cada juego gratis lleva una barra con un tramo por jugador, lleno si lo tiene, en el orden de los avatares del encabezado de la sección; elegir un avatar atenúa los juegos que esa persona ya tiene (`matchingStore.partyFor`); un amigo con la biblioteca privada no figura. Con más de una sección, un índice lateral (en móvil, una fila sobre la grilla) marca la visible y lleva a cada una (`SectionTracker`).
- **Curación manual:** `POST /api/admin/curate` (cabecera `x-curation-secret`) corrige en lote tags, modos co-op, descripción, rating, imágenes y precio, con enriquecimiento opcional.
- **Nombres normalizados:** `normalizeGameName` (dominio) une juegos entre tiendas.
- **Portadas:** los CDN de Epic y Microsoft aceptan ancho; la grilla pide 480 px (960 px en pantallas 2x) y el fondo desenfocado una imagen chica. Steam no tiene ese parámetro.

---

## 9. Matching y amigos (dominio)

- **Detección co-op:** un predicado único (`isCoopOrMultiplayerLabel`) reconoce co-op, "Co-operative", multijugador, PvP, pantalla compartida, cross-platform, MMO y battle royale. Lo usan el filtro y los tres providers.
- **Estado de un amigo:** "Private profile" o "Not on QuickCoop" solo cuando no se puede leer ninguna de sus cuentas (`getFriendStatus`); una cuenta legible basta para contar sus juegos. Una biblioteca cargada decide sobre la marca de privado de la cuenta, porque esa marca solo dice lo que Steam muestra a QuickCoop.
- **Unión de cuentas de un amigo:** las cuentas de un mismo usuario de QuickCoop se unen solas y no se pueden separar. El jugador une a mano cualquier número de cuentas de cualquier tienda en el diálogo "Link account" y las quita de a una. El lobby y `/matching` comparten la misma lista de amigos.
- **Fuentes:** cada juego en común lleva su fuente (Steam, Steam Family, Epic, Game Pass, lista importada) y se cuenta por miembro del grupo.
- **Requisitos:** `domain/specs.ts` compara los requisitos mínimos con las specs de cada jugador; un solo formulario de specs sirve para "My specs" y para el diálogo de requisitos.

---

## 10. Migraciones

- El esquema cambia con migraciones SQL versionadas en `drizzle/`, generadas con `pnpm db:generate` desde `schema.ts`.
- Local y tests las aplican solas al arrancar (`deps.ready()`).
- Cada despliegue de Vercel corre `pnpm db:migrate && pnpm build` (`vercel.json`) contra la base de su entorno: `development` migra `quickcoop-dev` y `main` migra `quickcoop`. Si la migración falla, el despliegue falla y sigue en línea el anterior. En Vercel, `db:migrate` falla si falta `TURSO_DATABASE_URL`.
- La app desplegada no migra al arrancar (`migrate: false`).
- CI corre `pnpm db:generate` y falla si genera archivos nuevos en `drizzle/`: un cambio en `schema.ts` sin su migración no entra.
- **Cambios destructivos en dos releases.** Durante el build, la versión anterior sigue atendiendo sobre la base ya migrada. Borrar o renombrar una columna o tabla va en un release posterior al que dejó de usarla; agregar es seguro.

| Migración                    | Cambio                                                                                         |
| ---------------------------- | ---------------------------------------------------------------------------------------------- |
| `0000_baseline`              | Esquema inicial; las bases existentes se marcaron como ya migradas                             |
| `0001_drop_unused_columns`   | Borra `avatar_url`, `is_anonymous` y las columnas de tokens de Epic; limpia `epic:ephemeral:*` |
| `0002_steam_family`          | Grupos y miembros de la familia de Steam                                                       |
| `0003_steam_family_apps`     | Biblioteca compartida leída de Steam                                                           |
| `0004_secondary_accounts`    | Cuentas adicionales y juegos de las de Epic                                                    |
| `0005_steam_access`          | Lectura con acceso a Steam: `steam_access`, sus juegos y sus amigos                            |
| `0006_game_visibility`       | `hidden_games` y `user.show_adult_games`                                                       |
| `0007_preferred_currency`    | `user.preferred_currency`                                                                      |
| `0008_secondary_steam_games` | `secondary_steam_games` y `secondary_accounts.steam_read_at`                                   |

---

## 11. Rutas de la API

Todas bajo `/api`. "Sesión" exige una cuenta de QuickCoop; "Opcional" funciona también sin ella.

| Método               | Ruta                                                 | Acceso                                                                                       | Qué hace                                                                                                                                                                                         |
| -------------------- | ---------------------------------------------------- | -------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| ALL                  | `/auth/*`                                            | Público                                                                                      | Better Auth (registro, inicio, cierre de sesión y eliminación de cuenta con `delete-user`)                                                                                                       |
| POST                 | `/auth/discard-guest`                                | Público                                                                                      | Borra las conexiones de invitado                                                                                                                                                                 |
| GET                  | `/me`                                                | Opcional                                                                                     | Usuario, cuentas vinculadas, specs y conexiones de invitado                                                                                                                                      |
| PATCH                | `/me/specs`                                          | Sesión                                                                                       | Guarda las specs                                                                                                                                                                                 |
| PUT                  | `/me/preferred-currency`                             | Sesión                                                                                       | Guarda la moneda preferida (código de `STEAM_CURRENCY_COUNTRIES`) o la borra con `null`                                                                                                          |
| GET/PATCH            | `/me/game-visibility`                                | Sesión                                                                                       | Leer las elecciones; activar o desactivar los juegos para adultos                                                                                                                                |
| POST/DELETE          | `/me/hidden-games`, `/me/hidden-games/:matchKey`     | Sesión                                                                                       | Ocultar un juego por nombre; volver a mostrarlo                                                                                                                                                  |
| GET                  | `/steam/login`, `/steam/callback`                    | Público                                                                                      | Inicio de sesión OpenID de la cuenta principal                                                                                                                                                   |
| POST                 | `/steam/link`                                        | Sesión + prueba de menos de 24 h                                                             | Vincula la cuenta de Steam de invitado                                                                                                                                                           |
| POST                 | `/steam/disconnect`                                  | Opcional                                                                                     | Quita Steam (y la familia y la lectura guardada de esa cuenta)                                                                                                                                   |
| GET                  | `/steam/library`                                     | Regla de la sección 5.2                                                                      | Biblioteca de Steam                                                                                                                                                                              |
| GET                  | `/steam/friends`                                     | Dueño de la cuenta                                                                           | Amigos de Steam y quiénes están en QuickCoop                                                                                                                                                     |
| GET                  | `/steam/requirements`, `/steam/search`               | Público                                                                                      | Requisitos de un juego; búsqueda en la tienda                                                                                                                                                    |
| GET                  | `/steam/prices`                                      | Público                                                                                      | Precios de hasta `STEAM_PRICE_BATCH` juegos de Steam (`appids`) en una moneda de Steam (`currency`); un juego ausente no se pudo leer                                                            |
| POST                 | `/steam/free-games`                                  | Sesión o prueba de Steam                                                                     | Los juegos gratuitos entre los `appId` enviados, con sus detalles                                                                                                                                |
| GET/PUT/PATCH/DELETE | `/steam/family`                                      | Sesión + Steam                                                                               | Leer, guardar a mano, activar o borrar la familia propia                                                                                                                                         |
| GET/POST/DELETE      | `/steam/access`                                      | GET y DELETE: sesión + Steam. POST: sesión; sin Steam vinculado, solo con `steamLoginSecure` | Lectura guardada y nombre y avatar actuales de la cuenta de Steam (leídos en vivo); leer la cuenta propia con acceso a Steam, con los juegos de amigos que Steam muestra a esa cuenta; olvidarla |
| POST                 | `/steam/access/account`                              | Público (con sesión, solo sin Steam vinculado)                                               | Nombre y avatar de la cuenta de un `steamLoginSecure`, para confirmarla antes de vincularla; no guarda nada                                                                                      |
| POST                 | `/steam/access/browser`                              | Sin sesión de QuickCoop                                                                      | Lee con un `steamLoginSecure` los juegos propios, la lista de amigos y los juegos de esos amigos de quien no tiene cuenta; firma `qcoop_steam_proof` si Steam confirma la sesión; no guarda nada |
| GET                  | `/steam/family/resolve`                              | Sesión                                                                                       | Buscar una cuenta por SteamID, link o URL personalizada                                                                                                                                          |
| GET                  | `/steam/family/of/:userId`                           | Miembro o amigo de Steam                                                                     | Familia de un amigo con su biblioteca compartida                                                                                                                                                 |
| GET                  | `/secondary-accounts`                                | Sesión                                                                                       | Cuentas adicionales propias                                                                                                                                                                      |
| GET                  | `/secondary-accounts/steam/login`, `/steam/callback` | Sesión                                                                                       | Agregar una cuenta adicional de Steam                                                                                                                                                            |
| POST                 | `/secondary-accounts/steam`                          | Sesión                                                                                       | Agregar una cuenta adicional de Steam con su sesión, o volver a leerla (`accountId`)                                                                                                             |
| POST                 | `/secondary-accounts/steam/account`                  | Sesión                                                                                       | Nombre y avatar de la cuenta de una sesión, para confirmarla antes de agregarla; no guarda nada                                                                                                  |
| POST                 | `/secondary-accounts/epic`                           | Sesión                                                                                       | Agregar o actualizar una cuenta adicional de Epic                                                                                                                                                |
| GET                  | `/secondary-accounts/:id/library`                    | Sesión, dueño                                                                                | Juegos de una cuenta adicional                                                                                                                                                                   |
| DELETE               | `/secondary-accounts/:id`                            | Sesión, dueño                                                                                | Quitar una cuenta adicional                                                                                                                                                                      |
| GET                  | `/secondary-accounts/of/:userId`                     | Sesión, amigo de QuickCoop                                                                   | Juegos de las cuentas adicionales de un amigo                                                                                                                                                    |
| GET                  | `/epic/auth/login`                                   | Público                                                                                      | Redirige al inicio de sesión de Epic                                                                                                                                                             |
| POST                 | `/epic/sync`                                         | Opcional                                                                                     | Sincroniza Epic con un código de autorización                                                                                                                                                    |
| POST                 | `/epic/auth/migrate`                                 | Sesión + cookie de invitado                                                                  | Pasa el snapshot de invitado a la cuenta                                                                                                                                                         |
| POST                 | `/epic/auth/disconnect`                              | Opcional                                                                                     | Quita Epic                                                                                                                                                                                       |
| GET                  | `/epic/library`, `/epic/friends`                     | Opcional                                                                                     | Biblioteca y amigos sincronizados                                                                                                                                                                |
| GET                  | `/epic/friend-library/:userId`                       | Epic sincronizado + amistad en ambas direcciones                                             | Biblioteca de Epic de un amigo                                                                                                                                                                   |
| GET                  | `/gamepass`, `/trending`                             | Público                                                                                      | Catálogo de Game Pass; juegos populares                                                                                                                                                          |
| GET                  | `/catalog/recommendations`                           | Público                                                                                      | Hasta 20 juegos del catálogo por coincidencia de tags                                                                                                                                            |
| GET/POST             | `/admin/curate`                                      | `x-curation-secret`                                                                          | Curación manual en lote                                                                                                                                                                          |

---

## 12. QCoop Connector (`addon/`)

Extensión MV3 publicada en Chrome Web Store (mismo id que la antigua extensión de Epic). Permisos: `tabs`, `scripting`, `cookies`; hosts `*.epicgames.com`, `store.steampowered.com`, `quickcoop.me`.

- **Epic:** `content-epic.js` lee el `authorizationCode` de la página de redirect de Epic; `background.js` lo reenvía a las pestañas de QuickCoop; `content-app.js` lo entrega a la página con `postMessage`. Solo viaja el código de corta duración.
- **Acceso a Steam (`steam-access`, desde 0.4.1):** cuando el usuario pide una lectura, `background.js` lee la cookie `steamLoginSecure` de `store.steampowered.com` y la devuelve solo si es de la cuenta de Steam conectada a QuickCoop (sin ninguna, la de la sesión abierta); la página la envía a `POST /api/steam/access`, o a `POST /api/steam/access/browser` sin cuenta de QuickCoop.
- **Familia de Steam (`steam-family`):** la lectura de la familia dentro de la página de Steam sigue en la extensión porque producción (`main`) todavía la usa; la app de `development` ya no.
- **Versiones:** publicada 0.4.1 (`epic`, `steam-family`, `steam-access`), la misma del repo. La app elige qué ofrecer según las `features` que anuncia la extensión instalada, nunca según la versión: sin `steam-access` ofrece pegar la clave a mano.
- **Builds:** `addon/` es la fuente, con el manifest publicado. `pnpm addon:build` copia en `build/addon/` lo que se sube a Chrome Web Store. `pnpm addon:dev` arma `build/addon-dev/`, solo para el servidor local: nombre e ícono "DEV", aviso en el popup, insignia `DEV`, y `http://localhost:5173` en lugar de `quickcoop.me` en hosts y content scripts. El background toma el origen de la app del manifest, así las dos builds comparten el código. Se carga sin empaquetar desde `chrome://extensions`; la build de desarrollo nunca se publica.
- **Orden de release:** la app debe funcionar con la versión publicada y con la siguiente. Agregar algo a la extensión: primero se publica la extensión y después la app empieza a usar la función nueva, porque la revisión de Chrome Web Store tarda días. Quitar algo: primero la app deja de usarlo y llega a `main`, y después la extensión lo quita.
- **Controles:** en cada PR, CI corre `addon/check-version.mjs` contra la rama base y falla si cambió un archivo publicado (`addon/shipped-files.mjs`) sin subir `version` en el manifest. `tests/addon.test.ts` falla si la app consulta una `feature` que `content-app.js` no anuncia.
- **Publicación:** un tag `addon-v<version>` en un commit de `development` o `main` dispara `.github/workflows/addon-publish.yml`. Verifica que el tag coincide con el manifest, arma el paquete con `pnpm addon:build`, lo guarda como artifact y con `addon/publish.mjs` lo sube por la API v2 de Chrome Web Store y lo envía a revisión. Usa el environment `chrome-web-store`, sin secrets: el workflow obtiene un token temporal de una cuenta de servicio de Google Cloud por Workload Identity Federation (variables `GCP_WIF_PROVIDER`, `GCP_SERVICE_ACCOUNT`), limitado a este repositorio, y la tienda acepta esa cuenta porque está registrada en el Developer Dashboard. Variables `CWS_PUBLISHER_ID`, `CWS_ITEM_ID`. El tag dice qué versión se publicó.

---

## 13. Interfaz

- **Rutas:** quien vuelve con algo conectado entra por `/lobby`; `/lobby` y `/matching` sin fuentes conectadas redirigen a `/`. `/account` solo con sesión; sin sesión vuelve a `/lobby` o `/` y abre el inicio de sesión. `/privacy` y las guías comparten el layout del grupo `(info)`.
- **Diálogos globales:** inicio de sesión, conectar Epic (`StoreConnectDialog`), importar juegos, familia de Steam, conectar o sincronizar Steam (`SteamAccessDialog`) y specs se montan una sola vez en `src/routes/+layout.svelte`; cualquier vista abre uno con `sessionStore.activeDialog`.
- **Grilla de `/matching`:** virtualizada con `@tanstack/svelte-virtual`; las portadas de las próximas tres pantallas en la dirección del scroll se descargan antes de montar sus filas (`CoverPreloader` en `src/lib/cover-loading.ts`), salvo en un scroll rápido, en el que las portadas nuevas esperan a que se frene; una portada ya cargada se muestra siempre, y una nueva aparece con una transición corta al llegar; sin desenfoques ni sombras pesadas al pasar el mouse.
- **Componentes compartidos:** `GameCover`, `Avatar`, `FriendList`, `SpecsFields`, el popup de inicio de sesión, la clase `pill-btn`, los íconos de tienda desde `platforms.ts`.
- **Guías de Steam:** tres temas (`privacy`, `qcoop-connector`, `session-key`) definidos una sola vez en `src/lib/components/help/` (`STEAM_GUIDES` en `steam-guide-topics.ts`, contenido en `SteamGuideBody.svelte`), con capturas de Steam en `static/help/steam/` sin datos de ninguna cuenta. Las páginas `/help/steam` y `/help/steam/<tema>` se prerenderizan en el build, son públicas y no leen datos ni llaman a la API; un tema desconocido da 404. Cada enlace "How?" (`HelpLink`) abre la página de la guía en una pestaña nueva, así el diálogo abierto no pierde lo escrito. Están en los pasos de acceso a Steam y en los avisos de biblioteca, lista de amigos y cuenta adicional privadas; el aviso de un amigo privado ofrece copiar el enlace a la guía de privacidad.
- **Internacionalización:** Paraglide JS (`@inlang/paraglide-js`) con español neutro (`es`) como idioma base y soporte para `en`, `pt` y `ja`. Detecta el idioma por orden `cookie` (`qcoop_locale`) → idioma del navegador (`Accept-Language` / `navigator.languages`) → `es`, sin prefijos en las URLs. El selector de idioma vive en `AppHeader`. Las páginas prerenderizadas (`/help/steam` y `/help/steam/<tema>`) se generan en `es` en el build y adoptan el idioma activo al hidratarse en el navegador. Los errores de la API, Better Auth, popups de Steam y validaciones de unión de amigos incluyen `code` (y `params` opcional) junto al texto en inglés de respaldo (`error`/`reason`); el cliente los traduce con `src/lib/api-errors.ts` sin importar Paraglide en `/api/*` ni en `src/lib/domain/`. `tests/i18n.test.ts` verifica paridad de claves, valores no vacíos, placeholders entre los cuatro catálogos y la traducción de códigos de error.
- **Página de privacidad:** `/privacy` explica por opción (inicio de sesión con Steam, Epic, acceso a Steam, QCoop Connector, cuenta, familia, cuentas adicionales y datos solo del navegador) qué se lee, qué se guarda, quién lo ve y cómo quitarlo, y después lo que nunca se guarda, las cookies y los servicios externos. Repite lo que dicen las secciones 4, 5, 6, 7 y 12: un cambio en datos, cookies, visibilidad o permisos del Connector se corrige también ahí, en los cuatro idiomas.
- **Reglas de interfaz y redacción:** sección 3 de [AGENTS.md](../AGENTS.md). Las aclaraciones destacan frases clave en tres tonos (`hl`, `hl-safe`, `hl-caution`).

---

## 14. Registro de decisiones

| Fecha      | Decisión                                                                                                                                                                                                                                                                                                                                   | Dónde                     |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------- |
| 2026-12    | Epic sin guardar tokens: uso en memoria y revocación inmediata; amistad de Epic en ambas direcciones para ver bibliotecas                                                                                                                                                                                                                  | Ticket 005                |
| 2026-12    | Una sola API Hono; nada de endpoints `+server.ts` paralelos                                                                                                                                                                                                                                                                                | AGENTS.md                 |
| 2026-12-08 | Uniones de amigos: automáticas para cuentas de un mismo usuario de QuickCoop, manuales en `localStorage`, sin guardarlas en la base                                                                                                                                                                                                        | PR #47                    |
| 2026-12-11 | Grilla de `/matching` virtualizada, portadas al tamaño de la tarjeta, carga diferida al hacer scroll                                                                                                                                                                                                                                       | PR #48, #49, #50          |
| 2026-12-13 | Un solo predicado co-op, estado de amigo según si alguna cuenta se puede leer, requisitos y límites de specs en el dominio                                                                                                                                                                                                                 | PR #57                    |
| 2026-12-13 | Migraciones versionadas con drizzle-kit; producción con `pnpm db:migrate` a mano; borrado de columnas de tokens                                                                                                                                                                                                                            | PR #60, #62               |
| 2026-12-13 | API dividida en routers, registro de tiendas, stores separados por tema                                                                                                                                                                                                                                                                    | PR #66 a #68              |
| 2026-12-14 | Dependencias explícitas (`deps` como primer parámetro) en vez de un contexto por petición, para que el código se entienda sin magia                                                                                                                                                                                                        | PR #69 a #72              |
| 2026-12-14 | `/account` solo con sesión; iniciar sesión lleva a `/lobby`                                                                                                                                                                                                                                                                                | PR #73                    |
| 2026-12-14 | Familia de Steam: tres vías por confiabilidad; `steamLoginSecure` usado una vez; extensión renombrada a QCoop Connector; solo usuarios con cuenta                                                                                                                                                                                          | PR #75                    |
| 2026-12-15 | Cuentas adicionales (opción B): hasta 3 por tienda, propiedad probada iniciando sesión, cuentan para amigos de QuickCoop                                                                                                                                                                                                                   | PR #77                    |
| 2026-12-15 | El servidor decide quién ve una biblioteca de Steam: dueño, amigos de Steam y amigos de QuickCoop; prueba de Steam 30 días para ver, 24 h para vincular                                                                                                                                                                                    | PR #78                    |
| 2026-12-16 | Acceso a Steam: una lectura con Connector, `steamLoginSecure` o clave propia trae juegos, amigos y familia; se guardan juegos y SteamID de amigos y se usan cuando Steam los oculta; el Connector entrega la sesión (permiso `cookies`); una sesión vincula Steam si no estaba vinculado, y la familia se lee solo con esa lectura         | `feat/steam-access-own`   |
| 2026-12-16 | Base aparte `qcoop-dev` para `development` y el servidor local; cada despliegue migra su base en el build de Vercel; CI exige la migración de cada cambio de esquema; las ramas con `/` dejan de desplegar previews                                                                                                                        | `chore/deploy-migrations` |
| 2026-12-16 | Juegos para adultos: solo contenido sexual (descriptores 3 y 4), ocultos por defecto y visibles si el dueño lo activa. Juegos ocultos por nombre en todas las tiendas, para todos. El servidor aplica ambas elecciones a cada biblioteca antes de entregarla; solo usuarios con cuenta                                                     |
| 2026-12-16 | Juegos de amigos en "solo amigos": se leen con el acceso a Steam de quien mira en la misma lectura, con la visibilidad de cada dueño, y se guardan solo en IndexedDB de ese navegador; una biblioteca cargada decide sobre la marca de privado                                                                                             | `feat/steam-access-own`   |
| 2026-12-16 | Acceso a Steam sin cuenta: la misma lectura (Connector, sesión o clave propia de la API) en `POST /api/steam/access/browser`, para la cuenta de la cookie de Steam; el servidor no guarda nada y el navegador guarda juegos propios, amigos y juegos de amigos en IndexedDB `steamReads`                                                   | `feat/steam-access-own`   |
| 2026-12-17 | Bases movidas de Tokio a `aws-us-east-1` (`quickcoop`, `quickcoop-dev`) y funciones fijadas en `iad1`, porque cada petición hacía varios viajes de ~150 ms entre Virginia y Tokio                                                                                                                                                          | `chore/db-us-east`        |
| 2026-12-17 | `GetOwnedGames` con `include_all_free_games`: la página de juegos de Steam Community lo usa, y sin él una cuenta con solo juegos gratis se ve vacía; `include_family_licenses` no, porque los prestados son de la familia                                                                                                                  | `feat/steam-access-own`   |
| 2026-12-18 | Guías de Steam en `/help/steam/<tema>`, prerenderizadas y con una sola fuente de contenido; "How?" las abre junto al diálogo, o en su lugar en pantallas angostas, y fuera de un diálogo en uno propio                                                                                                                                     | `feat/steam-access-own`   |
| 2026-12-19 | Moneda preferida elegida por el usuario (opcional al registrarse, cambiable en `/account`), sin país ni IP: cada moneda de Steam se lee en la tienda de un país fijo, y las regiones que comparten dólares ven los precios de EE. UU. Precios leídos en lote con `filters=price_overview` y guardados 6 h por moneda y juego en `kv_cache` | `feat/steam-access-own`   |
| 2026-12-19 | Internacionalización con Paraglide JS (`@inlang/paraglide-js`), idioma base español neutro (`es`) y locales `en`, `pt`, `ja`; detección por cookie `qcoop_locale` + idioma del navegador sin prefijos de URL, y test de paridad en `tests/i18n.test.ts`                                                                                    | `feat/translations`       |
| 2026-12-19 | Errores de la API, Better Auth, popups y dominio con `code` (y `params` opcional) junto al `error`/`reason` de respaldo en inglés; traducción en cliente vía `src/lib/api-errors.ts` manteniendo `/api/*` y `src/lib/domain/` libres de Paraglide                                                                                          | `feat/translations`       |

| 2026-12-19 | Código compactado sin cambiar contratos: errores y validación de la API centralizados (`onError`, `onFailure`, `@hono/zod-validator`), cliente tipado desde los routers con `hc<AppType>`, stores sobre queries de TanStack Query en vez de carga y caché propias, consultas de la base en Drizzle con `db.batch`, y librerías en vez de código propio (`p-limit`, `entities`, `idb`, `hono/streaming`). El popup de inicio de sesión con Steam envía su respuesta como objeto | `refactor/compact` |
| 2026-12-19 | Segunda compactación sin cambiar contratos: un solo `DomainError` para los errores de dominio; `db/accounts.ts` reúne cuentas externas y adicionales; `syncEpicWithCode` lee Epic, revoca el token y después guarda, para la cuenta principal y la adicional; los stores llaman al cliente tipado directo (`api` + `unwrap`); el matching usa siempre `filterPlayableTogether`; se quita `pnpm db:renormalize`, ya aplicado en producción | `refactor/compact` |
| 2026-12-19 | `runMigrations` deja de marcar como migradas las bases anteriores a `0000_baseline`: `quickcoop` y `quickcoop-dev` ya tienen su historial en `__drizzle_migrations` | `refactor/compact` |
| 2026-12-19 | Interfaz compactada: un solo `StoreConnectDialog` para Steam, Epic y cuentas adicionales; diálogos globales montados en el layout raíz con `sessionStore.activeDialog`; "How?" abre la guía en una pestaña nueva en vez del panel junto al diálogo; `/matching` sin fuentes redirige a `/` como `/lobby` | `refactor/compact` |
| 2026-12-19 | QCoop Connector se publica desde un tag `addon-v<version>` con GitHub Actions; CI exige subir la versión al cambiar la extensión, y un test cruza las `features` que pide la app con las que anuncia la extensión | `refactor/compact` |
| 2026-12-19 | QCoop Connector con una sola fuente y dos builds: la publicada para `quickcoop.me` y una de desarrollo solo para `localhost:5173`, con nombre, ícono y aviso propios; el origen de la app sale del manifest | `refactor/compact` |
| 2026-12-19 | La publicación en Chrome Web Store se autentica con una cuenta de servicio por Workload Identity Federation y no con un refresh token de OAuth: no hay secretos guardados en GitHub ni tokens que venzan | `refactor/compact` |
| 2026-12-20 | Eliminación de cuenta habilitada con Better Auth (`user.deleteUser.enabled`) y confirmación con contraseña en `/account`; se verificó `PRAGMA foreign_keys = 1` y `ON DELETE CASCADE` en `quickcoop` y `quickcoop-dev` (sin migración necesaria) | `delete_account_feature` |
| 2026-12-20 | `/privacy` reescrita por opción (qué se lee, qué se guarda, quién lo ve, cómo quitarlo), con los permisos de QCoop Connector, las cookies y los servicios externos; incluye cómo eliminar la cuenta | `refactor/text-changes` |
| 2026-12-21 | Steam en `/account` como niveles de acceso (público, con clave de Web API, completo) en un solo diálogo; `steam_access.via` guarda con qué se hizo la última lectura; la fila de Steam sigue el formato de Epic (Actualizar junto a Desconectar, juegos y fecha con hora) | `feat/steam-access-levels` |
| 2026-12-21 | Una sesión de Steam sin amigos también confirma al dueño al vincular: Steam omite la lista vacía en `GetFriendsList` | `feat/steam-access-levels` |
| 2026-12-21 | Vincular Steam con una sesión (Connector o `steamLoginSecure`) pide confirmar la cuenta con su nombre y avatar (`POST /api/steam/access/account`) | `feat/steam-access-levels` |
| 2026-12-21 | Errores de sesión de Steam separados: vencida (`access_session_expired`, por el `exp` del JWT) y rechazada por Steam (`steam_session_rejected`), con textos propios cuando la sesión viene de QCoop Connector | `feat/steam-access-levels` |
| 2026-12-21 | Diálogo de acceso a Steam por pasos; con Steam vinculado abre en sincronizar, con el estado de la lectura en íconos; "Mostrar instrucciones" se guarda en `localStorage` (`showSteamSteps`) | `feat/steam-access-levels` |
| 2026-12-21 | "Sincronizar Steam" muestra los niveles como una pista con lo que suma cada uno; sin "Cambiar el nivel de acceso". El resumen de `steam_access` cuenta juegos y amigos solo del usuario (la subconsulta contaba los de todos) | `feat/steam-access-levels` |
| 2026-12-21 | Sin la clave de Web API propia del usuario como forma de acceso (ni su guía): no lee una lista de amigos en "solo amigos". Dos niveles, público y completo; el acceso público se completa poniendo el perfil en público. Sin la columna `steam_access.via` ni su migración, que no llegaron a `development` | `feat/steam-access-levels` |
| 2026-12-21 | Quien no tiene cuenta también conecta Steam con su sesión (acceso completo), sin iniciar sesión con Steam antes: el servidor firma `qcoop_steam_proof` solo si Steam responde la lista de amigos a esa sesión. Un solo diálogo conecta Steam con y sin cuenta; el nivel inicial es el público | `feat/steam-access-levels` |
| 2026-12-22 | La copia de un juego en una cuenta de Steam fuera de la familia cuenta como propia en las reglas de copias, igual que la de otra tienda | `fix/family-copies-secondary` |
| 2026-12-25 | Modo de prueba local (`pnpm dev:test`) con Steam simulado y base en memoria, para probar en el navegador casos que exigirían cuentas reales con datos exactos | `feat/local-test-mode` |
| 2026-12-25 | Cuentas adicionales de Steam con biblioteca privada: se leen con su propia sesión, sin amigos ni familia. La lectura guardada la ven solo el dueño y sus amigos de QuickCoop | `feat/secondary-steam-access` |
| 2026-12-25 | `/matching` muestra aparte los juegos gratuitos que no todos tienen y los que no se pueden jugar a la vez por falta de copias, con el motivo | `feat/matching-sections` |
| 2026-12-26 | `/matching` se filtra también por origen y se ordena por nombre, nota o precio; se recuerda el orden y no los filtros, porque un filtro olvidado escondería juegos. Las portadas ya vistas no vuelven a mostrar el bloque de carga | `feat/matching-v2` |

### Pendiente conocido

- "Juegos gratis" puede estar incompleta la primera vez que se elige a un amigo con muchos juegos que el catálogo no tiene: cada carga consulta en Steam una parte.
- Los precios de Epic (ITAD) y de quien no tiene cuenta siguen en dólares de EE. UU.: la moneda preferida solo cambia los de Steam y solo con cuenta.
- Las regiones de Steam que cobran en dólares con precios propios (Latinoamérica, CIS, Asia del Sur, MENA) ven los precios en dólares de EE. UU.

- Los juegos de amigos guardados en IndexedDB aplican lo que cada dueño ocultó al momento de la lectura: un juego que el amigo oculta después sigue en esa copia hasta la próxima lectura.
- La lectura pide a Steam una biblioteca por amigo, hasta `MAX_FRIEND_LIBRARIES`; con muchos amigos tarda varios segundos.
- Borrar las columnas que ya no se escriben ni se leen (`games.max_players`, `steam_family_groups.steam_family_group_id`, `user_games.playtime_minutes`) en un release posterior al que dejó de usarlas.
- Quitar de QCoop Connector la lectura de la familia en la página (`steam-family`, y con ella el permiso `scripting`) cuando producción use la versión con `steam-access`.
- Sin cuenta, los juegos propios leídos con acceso traen detalles del catálogo de hasta `STEAM_LIBRARY_MAX_NEW` juegos nuevos por lectura; los demás quedan con nombre y portada hasta la próxima lectura.
- Sin cuenta, la lista de amigos guardada en el navegador se usa solo cuando Steam la marca privada; una lista pública se sigue leyendo en vivo.
- Juegos del catálogo marcados con la regla anterior de adultos que nadie vuelve a cargar con enriquecimiento siguen marcados hasta entonces.
