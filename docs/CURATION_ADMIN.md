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

## Setup (owner)
1. Secrets on Fly: `fly secrets set CURATION_BUILD_TOKEN=<long random string> DO_API_TOKEN=<DigitalOcean token with only Apps read+write> DO_APP_ID=baf23b5e-1a55-4c0e-8da4-c17571059754` (then `fly deploy` the backend).
2. DigitalOcean: add a BUILD_TIME env var on the `site` component, e.g. `CURATION_URL=https://quadspectat-api.fly.dev/api/curation/build` and `CURATION_BUILD_TOKEN=<same token>` (encrypted). The website build fetches the URL with the header `X-Build-Token` and applies the decisions (that side is built by the website branch, not here).
3. Upload the catalog from the PC with the catalog script, or `python tools\push_pricing.py --catalog catalog.json` (credentials from `ADMIN_USER` / `ADMIN_PASS`).
4. Open Admin > Curation, change photos, press **Publish now** (or wait for the weekly rebuild).

Tests: `backend/scripts/test-featured.mjs` covers the featured photo (schema, catalog and excluded rules, promotion, history rotation and cap, build route output; run it only against a throw-away local backend, it rewrites `curation.json`); `backend/scripts/test-pricing.mjs` covers all routes, the build-token route (right/wrong/missing token, disabled when unset) and the login limiter.
Not covered by a test: the real DigitalOcean call (needs a token); only the "not configured" answer is tested.
