import { Router, Request, Response, NextFunction } from 'express'
import express from 'express'
import { createHash, timingSafeEqual } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { requireAuth } from '../middleware/auth'

/**
 * Photo curation for the website (owner only): which photos are in the gallery (core, in a series), in the hidden pool
 * or removed. Files live on the persistent volume (DATA_DIR/curation), NEVER in git (public repo).
 *   curation.json         the owner's decisions  { version:1, updated, photos: { slug: { status, series?, order? } } }
 *   curation.prev.json    the previous curation.json (one step back)
 *   curation.published.json  the curation.json as of the last successful publish ("changed since last publish")
 *   catalog.json          uploaded by the owner's script: series list + photos with titles and small thumbs (for the admin UI)
 * The website build reads GET /api/curation/build with the header X-Build-Token (env CURATION_BUILD_TOKEN, no JWT).
 */
const MAX_CATALOG = 8 * 1024 * 1024
const MAX_PHOTOS = 2000
const SLUG_RE = /^qs-[a-z0-9-]{1,80}$/
const SERIES_RE = /^[a-z0-9-]{1,60}$/
const STATUSES = ['core', 'pool', 'excluded'] as const
type Status = (typeof STATUSES)[number]
interface Entry { status: Status; series?: string; order?: number }
interface Curation { version: 1; updated: string | null; photos: Record<string, Entry> }

export function curationDir(): string {
  const base = process.env.DATA_DIR ? path.join(process.env.DATA_DIR, 'curation') : path.join(__dirname, '..', '..', '.data', 'curation')
  fs.mkdirSync(base, { recursive: true })
  return base
}
const file = (n: string) => path.join(curationDir(), n)
const empty = (): Curation => ({ version: 1, updated: null, photos: {} })

function readJson<T>(n: string): T | null {
  try { return JSON.parse(fs.readFileSync(file(n), 'utf8')) as T } catch { return null }
}
function writeAtomic(n: string, data: string | Buffer) {
  const p = file(n); const tmp = `${p}.${process.pid}.tmp`
  fs.writeFileSync(tmp, data); fs.renameSync(tmp, p)
}

/** Strict schema check; returns the cleaned object or an error text. */
export function validateCuration(body: unknown): { ok: true; value: Curation } | { ok: false; error: string } {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { ok: false, error: 'Body must be an object' }
  const b = body as Record<string, unknown>
  if (b.version !== 1) return { ok: false, error: 'version must be 1' }
  const photos = b.photos
  if (!photos || typeof photos !== 'object' || Array.isArray(photos)) return { ok: false, error: 'photos must be an object' }
  const keys = Object.keys(photos as object)
  if (keys.length > MAX_PHOTOS) return { ok: false, error: `At most ${MAX_PHOTOS} photos` }
  const out: Record<string, Entry> = {}
  for (const slug of keys) {
    if (!SLUG_RE.test(slug)) return { ok: false, error: `Bad slug: ${slug.slice(0, 40)}` }
    const e = (photos as Record<string, unknown>)[slug]
    if (!e || typeof e !== 'object' || Array.isArray(e)) return { ok: false, error: `Bad entry for ${slug}` }
    const r = e as Record<string, unknown>
    const extra = Object.keys(r).filter((k) => !['status', 'series', 'order'].includes(k))
    if (extra.length) return { ok: false, error: `Unknown field "${extra[0]}" for ${slug}` }
    if (typeof r.status !== 'string' || !(STATUSES as readonly string[]).includes(r.status)) return { ok: false, error: `Bad status for ${slug}` }
    const entry: Entry = { status: r.status as Status }
    if (r.series !== undefined) {
      if (typeof r.series !== 'string' || !SERIES_RE.test(r.series)) return { ok: false, error: `Bad series for ${slug}` }
      if (entry.status !== 'core') return { ok: false, error: `series is only allowed for core (${slug})` }
      entry.series = r.series
    }
    if (r.order !== undefined) {
      if (typeof r.order !== 'number' || !Number.isFinite(r.order) || r.order < 0 || r.order > 1e6) return { ok: false, error: `Bad order for ${slug}` }
      entry.order = r.order
    }
    out[slug] = entry
  }
  return { ok: true, value: { version: 1, updated: new Date().toISOString(), photos: out } }
}

const sha = (s: string) => createHash('sha256').update(s).digest()
function tokenMatches(given: unknown, expected: string): boolean {
  if (typeof given !== 'string' || !given) return false
  return timingSafeEqual(sha(given), sha(expected))   // equal-length digests: constant-time
}

const router = Router()
router.use((_req, res, next) => { res.setHeader('Cache-Control', 'private, no-store'); res.setHeader('X-Content-Type-Options', 'nosniff'); next() })

// ── Website build (no JWT, build token) ──────────────────────────────────────────────
router.get('/build', (req: Request, res: Response) => {
  const expected = process.env.CURATION_BUILD_TOKEN
  if (!expected) { res.status(404).json({ error: 'Not found' }); return }            // disabled
  if (!tokenMatches(req.headers['x-build-token'], expected)) { res.status(401).json({ error: 'Unauthorized' }); return }
  const c = readJson<Curation>('curation.json') ?? empty()
  const photos: Record<string, Entry> = {}
  for (const [slug, e] of Object.entries(c.photos ?? {})) photos[slug] = { status: e.status, ...(e.series ? { series: e.series } : {}), ...(typeof e.order === 'number' ? { order: e.order } : {}) }
  res.json({ version: 1, updated: c.updated, photos })
})

// ── Admin (JWT) ─────────────────────────────────────────────────────────────────────
router.use(requireAuth)

router.get('/', (_req, res) => { res.json(readJson<Curation>('curation.json') ?? empty()) })

router.put('/', express.json({ limit: '1mb' }), (req: Request, res: Response) => {
  const v = validateCuration(req.body)
  if (!v.ok) { res.status(400).json({ error: v.error }); return }
  if (fs.existsSync(file('curation.json'))) fs.copyFileSync(file('curation.json'), file('curation.prev.json'))
  writeAtomic('curation.json', JSON.stringify(v.value, null, 1))
  res.json({ ok: true, updated: v.value.updated, photos: Object.keys(v.value.photos).length })
})

router.get('/published', (_req, res) => { res.json(readJson<Curation>('curation.published.json') ?? null) })

router.get('/catalog', (_req, res) => {
  const p = file('catalog.json')
  if (!fs.existsSync(p)) { res.status(404).json({ error: 'No catalog uploaded yet' }); return }
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.sendFile(p)
})

router.put('/catalog', express.raw({ type: () => true, limit: MAX_CATALOG }), (req: Request, res: Response) => {
  const body = req.body
  if (!Buffer.isBuffer(body) || !body.length) { res.status(400).json({ error: 'Empty body' }); return }
  let j: unknown
  try { j = JSON.parse(body.toString('utf8')) } catch { res.status(400).json({ error: 'Not valid JSON' }); return }
  const c = j as { series?: unknown; photos?: unknown }
  if (!c || !Array.isArray(c.series) || !Array.isArray(c.photos) || c.photos.length > MAX_PHOTOS) { res.status(400).json({ error: 'catalog needs series[] and photos[] (max 2000)' }); return }
  writeAtomic('catalog.json', body)
  res.json({ ok: true, bytes: body.length, photos: c.photos.length, series: c.series.length })
})

router.post('/publish', async (_req: Request, res: Response) => {
  const token = process.env.DO_API_TOKEN, appId = process.env.DO_APP_ID
  if (!token || !appId) { res.status(501).json({ error: 'Publish is not configured (set DO_API_TOKEN and DO_APP_ID on the server)' }); return }
  try {
    const r = await fetch(`https://api.digitalocean.com/v2/apps/${encodeURIComponent(appId)}/deployments`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify({ force_build: true }),
    })
    const text = await r.text()
    let j: { deployment?: { id?: string }; message?: string } = {}
    try { j = JSON.parse(text) } catch { /* keep empty */ }
    if (!r.ok) { res.status(502).json({ error: `DigitalOcean answered ${r.status}${j.message ? ': ' + j.message : ''}` }); return }
    const c = readJson<Curation>('curation.json') ?? empty()
    writeAtomic('curation.published.json', JSON.stringify(c))
    res.json({ ok: true, deploymentId: j.deployment?.id ?? null })
  } catch {
    res.status(502).json({ error: 'Could not reach DigitalOcean' })
  }
})

router.use((err: { status?: number; type?: string }, _req: Request, res: Response, next: NextFunction) => {
  if (err?.type === 'entity.too.large') { res.status(413).json({ error: 'Body too large' }); return }
  if (err?.type === 'entity.parse.failed') { res.status(400).json({ error: 'Not valid JSON' }); return }
  next(err)
})

export default router
