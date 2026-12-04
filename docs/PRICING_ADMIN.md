# Private pricing area in the admin

The admin page (`/admin`, already protected by the bcrypt + JWT login) has a **Pricing** tab. It stores private files
(the rate card, the calculator, the per-photo CSV...) on the server and shows them only to a logged-in admin.

**This repository is public. It contains only the code. The files live on the Fly volume (`$DATA_DIR/pricing`, i.e. `/var/lib/quadspectat/pricing`),
never in git.** Local dev uses `backend/.data/pricing` (git-ignored).

## How it works
- `GET /api/pricing` lists the files, `GET|PUT|DELETE /api/pricing/file/:name` read, upload/replace and delete. Every route needs the admin JWT.
- Names: letters, digits, `_ . -`, up to 60 characters, no leading dot; extensions `.html .csv .json .md`; max 8 MB; written atomically.
- Responses are `Cache-Control: private, no-store` and `X-Content-Type-Options: nosniff`.
- The tab opens HTML files in a **sandboxed frame** (`sandbox="allow-scripts"`, no same-origin): a private page can run its own scripts but cannot read the admin token.
  "New tab" opens a wrapper page that only contains the same sandboxed frame. CSV/JSON/MD are download buttons.
- Note: pages that load images from `file:///` paths on your PC (the calculator thumbnails) cannot show them online; the pages still work.
- The admin pages are `noindex`. The login has a limiter: 10 failed attempts per 15 minutes per IP, then HTTP 429.

## Uploading
1. In the admin: **Pricing > Upload / replace file** (several files at once are fine), or
2. From the PC: `set ADMIN_USER=admin`, `set ADMIN_PASS=...`, then `python tools\push_pricing.py "C:\Users\Mr. Ed\quadspectat_curation\private\pricing"`
   (add `--delete-missing` to remove server files that are no longer in the folder). The credentials come only from the environment and are never stored.

## Deploy (owner, nothing was deployed from this branch)
The full, ordered **Deploy checklist** (Fly secrets, DigitalOcean build env including `CURATION_REQUIRED=true`, 2FA, Cloudflare security headers) is in `docs/CURATION_ADMIN.md`; do it once for both tabs. For pricing only:
1. Backend: `fly deploy` (secrets `ADMIN_PASSWORD_HASH` and `JWT_SECRET` already exist on Fly; nothing new is needed for pricing).
2. Frontend: rebuild the DigitalOcean `viewer` component (push the branch to `main` or trigger a deployment).
3. Log in at `https://quadspectat.com/admin`, open the Pricing tab, upload the files.

## Security notes
- Hardening pass: JWT is pinned to HS256 (sign and verify), CORS allows only quadspectat.com, www.quadspectat.com and the DigitalOcean app URL (localhost only outside production), API responses carry `nosniff`, `Referrer-Policy: no-referrer` and `X-Frame-Options: DENY`, admin routes are `no-store`, uploaded HTML is served with `default-src 'none'` + `sandbox` CSP, and a wrong login 11 times in 15 minutes answers 429 with `{error:'too_many_attempts', retryAfterSec}` (the form shows a clear message).
- Production deploy: turn on 2FA for Fly, DigitalOcean, GitHub and Cloudflare.
- The login is bcrypt + JWT (8 h). Use a long password; rotating `JWT_SECRET` logs everyone out.
- Only code is in the public repo; data lives on the Fly volume. Back the volume up (`fly volumes snapshots`) or keep the originals on your PC (they are).
- Do not paste prices or credentials into issues, commits or the HANDOVER file.

Tests: `backend/scripts/test-pricing.mjs` (see its header) against a local backend started with throwaway secrets.
