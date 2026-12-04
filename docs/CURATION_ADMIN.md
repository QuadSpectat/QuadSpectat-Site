# Photo curation in the admin (gallery / pool / removed)

The admin has a **Curation** tab to move photos between the website **gallery** (core, shown in a series/room), the hidden **pool**
(the weekly exhibitions draw from it) and **removed** (never shown). The website reads the decisions at build time.

Data lives on the Fly volume (`$DATA_DIR/curation`, dev: `backend/.data/curation`, git-ignored). **Nothing from it is committed to this public repo.**

## Files and routes
| File | Content |
|---|---|
| `curation.json` | `{ "version":1, "updated":"ISO", "photos": { "<slug>": { "status":"core"\|"pool"\|"excluded", "series":"<series slug, core only>", "order": <number, optional> } }, "featured": { "slug":"qs-...", "since":"YYYY-MM-DD", "note": { "he":"", "en":"" } }, "featuredHistory": [ { "slug", "since", "until" } ] }` (`featured` and `featuredHistory` are optional, see below) |
| `curation.prev.json` | the previous `curation.json` (one step back) |
| `curation.published.json` | the curation as of the last successful publish (for "changed since last publish") |
| `catalog.json` | uploaded from the PC: `{ generated, series:[{slug,name:{he,en}}], photos:[{slug,title:{he,en},series,status,thumb:"data:image/jpeg;base64,..."}] }` (about 3 MB, max 8 MB) |

- Admin JWT: `GET/PUT /api/curation` (PUT is validated strictly: slug `^qs-[a-z0-9-]+$`, status enum, series `^[a-z0-9-]{1,60}$` and only for core, finite order, max 2000 photos, unknown fields rejected; atomic write, the old file is kept as `curation.prev.json`),
  `GET /api/curation/published`, `GET/PUT /api/curation/catalog`, `POST /api/curation/publish`.
- **No JWT, build token:** `GET /api/curation/build` with header `X-Build-Token: <CURATION_BUILD_TOKEN>` (constant-time comparison). It returns only `{version, updated, photos:{slug:{status,series?,order?}}, featured?}` (no catalog, no thumbnails, never `featuredHistory`). It answers 404 when `CURATION_BUILD_TOKEN` is unset (disabled) and 401 for a missing or wrong token.
- `POST /api/curation/publish`: if `DO_API_TOKEN` and `DO_APP_ID` are set it calls DigitalOcean `POST /v2/apps/{DO_APP_ID}/deployments` with `{"force_build":true}` and returns `{ok, deploymentId}` (and stores the published snapshot); otherwise HTTP 501 "Publish is not configured". Tokens are never logged.

## The tab
Grid of photo cards (thumbnail, title, series, status badge Gallery / Pool / Removed), search, status and series filters, a **Changed since last publish** filter, multi-select with bulk actions,
per-card **Move to gallery** (asks the series/room), **Move to pool**, **Remove from site**, **Undo** (back to the catalog's state). Counters for gallery / pool / removed.
Changes autosave 2 s after the last click (indicator: saved / unsaved / saving); **Publish now** rebuilds the website. Hebrew (RTL) by default with an English switch.

## Locked photo (home hero)
The website hard-codes its home hero photo (`qs-003`, `site/src/lib/data.ts`). `PUT /api/curation` therefore refuses to put a slug from `LOCKED_SLUGS` (default `qs-003`) into the pool or to remove it (HTTP 400), `GET /api/curation` returns `locked: [...]`, and the Curation tab shows a lock icon on that card, hides its Pool/Remove buttons and prints a reminder. Without this guard a curation that moved it away made every website build crash.

## Featured photo (the entrance wall)
The **Featured photo** sub-tab of Curation picks the one photo the website home page opens on: large, lit alone on the wall, with only its museum label (title, room, year) and an optional one-line note.
The public site never says "photo of the week", "new" or "featured": this word exists only in the admin. Use it for your best photo of the week, or whenever you have a new very good one you want to present.

- `featured` = `{ "slug": "qs-...", "since": "YYYY-MM-DD", "note": { "he": "", "en": "" } }`. Notes: plain text, at most 160 characters each, no `<` or `>` and no control characters; both optional.
- `PUT /api/curation`: `featured` **absent** = the server keeps the stored one (so the photo grid can save without touching it), `featured: null` = clear it, an object = set it.
- Rules checked by the server (HTTP 400 with a clear message): valid slug and real calendar date; when `catalog.json` exists the slug must be in it; a featured photo cannot be `excluded`;
  a featured photo is always public: a pool photo is promoted to `core` (series = the one sent, or the catalog's series; 400 "choose a series" when none is known).
- **History** (admin only, server-written, newest first, max 50): when the featured photo is replaced or cleared, the old one is pushed into `featuredHistory` with `until` = today. The same photo again (new date or note) does not add an entry. A `featuredHistory` sent by a client is checked for shape and ignored.
- The tab: current featured photo (thumbnail, title, date, note) with **Change** / **Clear** / **Publish now**; a searchable photo picker; a form (room, only when the photo is not in the gallery yet; date, default today; Hebrew and English note) with a **live preview of the public label**; **Save** and **Save and publish**;
  warnings when the catalog marks the photo as showing people (fields `people` or `flags` containing people/face/person) or its pixels are small (`width`/`height` < 3000 px on the long edge); the history list with **Feature again**.
- Website side: `site/scripts/fetch-curation.mjs` gets `featured` from `GET /api/curation/build`; the home page renders the entrance wall from it (that part is in the website repo).

## Deploy checklist (owner)
Do the steps in this order. Nothing in this repo deploys by itself from the `admin-pricing` branch.

**1. Secrets on Fly (backend)** (`fly secrets set ...`, never in git):
- `CURATION_BUILD_TOKEN` = 64 hex characters, made with `openssl rand -hex 32` (the website build sends it in the header `X-Build-Token`).
- `DO_API_TOKEN` = a DigitalOcean personal access token with the MINIMUM scope (a custom scope limited to Apps: read and write/deployments), nothing else. It is only used by "Publish now".
- `DO_APP_ID` = `baf23b5e-1a55-4c0e-8da4-c17571059754`.
- Optional: `LOCKED_SLUGS` (comma-separated, default `qs-003`: the home hero photo cannot be moved to the pool or removed), `CORS_EXTRA_ORIGINS` (extra browser origins, comma-separated).
- Already on Fly and unchanged: `JWT_SECRET`, `ADMIN_PASSWORD_HASH`. Use a long admin passphrase (a passphrase of 5+ random words); rotating `JWT_SECRET` logs every session out.
- Then `fly deploy` the backend (the dependency fixes of the hardening pass are in this deploy; the Dockerfile now installs `sharp@0.35.6` for the runtime).

**2. DigitalOcean: `site` component, BUILD_TIME environment variables** (the repo's `.do/app.yaml` carries no env, the dashboard is the source of truth):
- `CURATION_URL` = `https://quadspectat-api.fly.dev/api/curation/build`
- `CURATION_TOKEN` = the same value as `CURATION_BUILD_TOKEN` (encrypted)
- `CURATION_REQUIRED` = `true`  **(REQUIRED)**. Without it, an unreachable API or a wrong token only prints a warning and the build continues with the repo's `photos.json`: photos you removed or moved only in the admin would silently come back. With it, a failed fetch fails the build and DigitalOcean keeps the last good deploy online.
- NEVER set `PUBLIC_HANG_DATE` in production (it is a preview switch). `PUBLIC_SITE_VISIBLE=true` is set by you when the site goes public.

**3. DigitalOcean: rebuild the `viewer` component** so the new admin tabs appear (push `admin-pricing` to `main` or trigger a deployment).

**4. Upload data** (from your PC, credentials only from the environment): the catalog (`python push_catalog.py`) and the pricing bundle (`python tools\push_pricing.py <folder>` or the Pricing tab).

**5. Use it**: Admin > Curation, change photos, **Publish now**. The weekly rebuild workflow (see the website repo's plan) also rebuilds with your latest choices.

**Accounts: 2FA everywhere.** Turn on two-factor authentication on Fly.io, DigitalOcean, GitHub, Cloudflare and the domain registrar; keep recovery codes in a password manager. A stolen DigitalOcean or GitHub account is worse than a stolen admin password.

**Security headers (Cloudflare Transform Rules, Response Header Modification, for quadspectat.com).** DigitalOcean static sites cannot set response headers, so add them at Cloudflare (Rules > Transform Rules > Modify Response Header). Verified missing by the security audit (AUDIT3 S-02). Rule A, all paths:
- `Strict-Transport-Security: max-age=31536000; includeSubDomains`
- `X-Content-Type-Options: nosniff`
- `Referrer-Policy: strict-origin-when-cross-origin`
- `Permissions-Policy: camera=(), microphone=(), geolocation=()`

Rule B, only where the path starts with `/admin`, `/app` or `/api` (the admin and viewer must not be framed):
- `X-Frame-Options: DENY`
- `Content-Security-Policy: frame-ancestors 'none'` (add to the CSP below if you set one)

Suggested CSP for `/admin` (start in `Content-Security-Policy-Report-Only` for a week, then enforce; the admin loads Cesium, workers and blob URLs, so test the viewer before enforcing):
`default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; font-src 'self' data:; connect-src 'self' https://quadspectat-api.fly.dev https://*.digitaloceanspaces.com; worker-src 'self' blob:; frame-ancestors 'none'; base-uri 'self'; object-src 'none'`
The login token lives in `localStorage` for 8 hours (AUDIT3 S-03): this CSP and keeping dependencies updated are the mitigation; moving it to an HttpOnly cookie is a later improvement.

Tests: `backend/scripts/test-hardening.mjs` covers the hardening pass (JWT algorithm pinning, CORS allow-list, security headers, login 429 body and bad bodies, build-route rate limit, the locked home photo, CSP on uploaded HTML; the login-limiter part uses up the failed-login budget of the IP, so run it against a throw-away server only); `backend/scripts/test-featured.mjs` covers the featured photo (schema, catalog and excluded rules, promotion, history rotation and cap, build route output; run it only against a throw-away local backend, it rewrites `curation.json`); `backend/scripts/test-pricing.mjs` covers all routes, the build-token route (right/wrong/missing token, disabled when unset) and the login limiter.
Not covered by a test: the real DigitalOcean call (needs a token); only the "not configured" answer is tested.
