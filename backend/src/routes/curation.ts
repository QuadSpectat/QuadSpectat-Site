import { Router, Request, Response, NextFunction } from 'express'
import express from 'express'
import { createHash, timingSafeEqual } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { requireAuth } from '../middleware/auth'
import { ipRateLimit } from '../middleware/rateLimit'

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
interface Featured { slug: string; since: string; note: { he: string; en: string } }
interface HistoryItem { slug: string; since: string; until: string }
interface Curation { version: 1; updated: string | null; photos: Record<string, Entry>; featured?: Featured; featuredHistory?: HistoryItem[] }
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const MAX_NOTE = 160
const MAX_HISTORY = 50
const validDate = (d: unknown): d is string => typeof d === 'string' && DATE_RE.test(d) && !Number.isNaN(Date.parse(`${d}T00:00:00Z`)) && new Date(`${d}T00:00:00Z`).toISOString().slice(0, 10) === d
const today = () => new Date().toISOString().slice(0, 10)
/** Plain text only: no angle brackets (HTML), no control characters, at most MAX_NOTE characters. */
const cleanNote = (v: unknown): string | null => {
  if (v === undefined || v === null || v === '') return ''
  if (typeof v !== 'string' || v.length > MAX_NOTE || /[<>\u0000-\u001f\u007f]/.test(v)) return null
  return v.trim()
}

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
export function validateCuration(body: unknown): { ok: true; value: Curation; featured: Featured | null | undefined } | { ok: false; error: string } {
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
  // optional featured photo (the site's entrance wall): absent = keep what is stored, null = clear, object = set
  let featured: Featured | null | undefined
  if ('featured' in b) {
    const f = b.featured
    if (f === null) featured = null
    else {
      if (!f || typeof f !== 'object' || Array.isArray(f)) return { ok: false, error: 'featured must be an object or null' }
      const r = f as Record<string, unknown>
      const extra = Object.keys(r).filter((k) => !['slug', 'since', 'note'].includes(k))
      if (extra.length) return { ok: false, error: `Unknown featured field "${extra[0]}"` }
      if (typeof r.slug !== 'string' || !SLUG_RE.test(r.slug)) return { ok: false, error: 'Bad featured slug' }
      if (!validDate(r.since)) return { ok: false, error: 'featured.since must be a real date YYYY-MM-DD' }
      const n = (r.note ?? {}) as Record<string, unknown>
      if (!n || typeof n !== 'object' || Array.isArray(n)) return { ok: false, error: 'featured.note must be an object' }
      const extraN = Object.keys(n).filter((k) => !['he', 'en'].includes(k))
      if (extraN.length) return { ok: false, error: `Unknown note field "${extraN[0]}"` }
      const he = cleanNote(n.he), en = cleanNote(n.en)
      if (he === null || en === null) return { ok: false, error: `The note must be plain text (no < > or control characters) of at most ${MAX_NOTE} characters` }
      featured = { slug: r.slug, since: r.since, note: { he, en } }
    }
  }
  // featuredHistory is managed by the server; a client copy is only checked for shape and then ignored
  if ('featuredHistory' in b && b.featuredHistory !== undefined) {
    const h = b.featuredHistory
    if (!Array.isArray(h) || h.length > MAX_HISTORY) return { ok: false, error: `featuredHistory must be a list of at most ${MAX_HISTORY}` }
    for (const it of h) {
      const r = it as Record<string, unknown>
      if (!r || typeof r !== 'object' || typeof r.slug !== 'string' || !SLUG_RE.test(r.slug) || !validDate(r.since) || !validDate(r.until)) return { ok: false, error: 'Bad featuredHistory entry' }
    }
  }
  return { ok: true, value: { version: 1, updated: new Date().toISOString(), photos: out }, featured }
}

const sha = (s: string) => createHash('sha256').update(s).digest()
function tokenMatches(given: unknown, expected: string): boolean {
  if (typeof given !== 'string' || !given) return false
  return timingSafeEqual(sha(given), sha(expected))   // equal-length digests: constant-time
}

/** Slugs the website needs in the gallery (the home hero is hard-coded to qs-003): they cannot be moved to the pool or removed. */
export function lockedSlugs(): string[] {
  return (process.env.LOCKED_SLUGS ?? 'qs-003').split(',').map((x) => x.trim()).filter((x) => SLUG_RE.test(x))
}

const router = Router()
router.use((_req, res, next) => { res.setHeader('Cache-Control', 'private, no-store'); res.setHeader('X-Content-Type-Options', 'nosniff'); next() })

// ── Website build (no JWT, build token) ──────────────────────────────────────────────
router.get('/build', ipRateLimit(60), (req: Request, res: Response) => {
  const expected = process.env.CURATION_BUILD_TOKEN
  if (!expected) { res.status(404).json({ error: 'Not found' }); return }            // disabled
  if (!tokenMatches(req.headers['x-build-token'], expected)) { res.status(401).json({ error: 'Unauthorized' }); return }
  const c = readJson<Curation>('curation.json') ?? empty()
  const photos: Record<string, Entry> = {}
  for (const [slug, e] of Object.entries(c.photos ?? {})) photos[slug] = { status: e.status, ...(e.series ? { series: e.series } : {}), ...(typeof e.order === 'number' ? { order: e.order } : {}) }
  res.json({ version: 1, updated: c.updated, photos, ...(c.featured ? { featured: c.featured } : {}) })   // never featuredHistory
})

// ── Admin (JWT) ─────────────────────────────────────────────────────────────────────
router.use(requireAuth)

router.get('/', (_req, res) => { res.json({ ...(readJson<Curation>('curation.json') ?? empty()), locked: lockedSlugs() }) })

router.put('/', express.json({ limit: '1mb' }), (req: Request, res: Response) => {
  const v = validateCuration(req.body)
  if (!v.ok) { res.status(400).json({ error: v.error }); return }
  for (const slug of lockedSlugs()) {
    const st = v.value.photos[slug]?.status
    if (st === 'pool' || st === 'excluded') { res.status(400).json({ error: `${slug} is the photo on the home page and must stay in the gallery; it cannot be moved to the pool or removed`, locked: slug }); return }
  }
  const prev = readJson<Curation>('curation.json')
  const value = v.value
  // featured: absent in the body = keep the stored one, null = clear it, object = set it
  const featured: Featured | undefined = v.featured === undefined ? prev?.featured : v.featured === null ? undefined : v.featured
  if (featured) {
    const cat = readJson<{ photos?: { slug: string; series?: string; status?: string }[] }>('catalog.json')
    const cp = cat?.photos?.find((p) => p.slug === featured.slug)
    if (cat && !cp) { res.status(400).json({ error: `The featured photo ${featured.slug} is not in the catalog` }); return }
    const e = value.photos[featured.slug]
    if (e?.status === 'excluded') { res.status(400).json({ error: 'A featured photo cannot be removed from the site; put it in the gallery first' }); return }
    if (e?.status === 'pool') {
      const series = e.series ?? cp?.series
      if (!series || !SERIES_RE.test(series)) { res.status(400).json({ error: 'A featured photo must be in the gallery: choose a series (room) for it' }); return }
      value.photos[featured.slug] = { status: 'core', series, ...(typeof e.order === 'number' ? { order: e.order } : {}) }   // featured implies public
    } else if (!e && cp && cp.status === 'pool') {
      if (!cp.series || !SERIES_RE.test(cp.series)) { res.status(400).json({ error: 'A featured photo must be in the gallery: choose a series (room) for it' }); return }
      value.photos[featured.slug] = { status: 'core', series: cp.series }
    }
  }
  // history rotation (server side, newest first): the previous featured photo moves into the history when it is replaced or cleared
  let history: HistoryItem[] = Array.isArray(prev?.featuredHistory) ? prev!.featuredHistory!.slice(0, MAX_HISTORY) : []
  if (prev?.featured && (!featured || featured.slug !== prev.featured.slug)) {
    history.unshift({ slug: prev.featured.slug, since: prev.featured.since, until: today() })
    history = history.slice(0, MAX_HISTORY)
  }
  if (featured) value.featured = featured
  if (history.length) value.featuredHistory = history
  if (fs.existsSync(file('curation.json'))) fs.copyFileSync(file('curation.json'), file('curation.prev.json'))
  writeAtomic('curation.json', JSON.stringify(value, null, 1))
  res.json({ ok: true, updated: value.updated, photos: Object.keys(value.photos).length, ...(value.featured ? { featured: value.featured } : {}), featuredHistory: value.featuredHistory ?? [] })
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
