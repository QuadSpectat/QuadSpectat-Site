import { Router, Request, Response, NextFunction } from 'express'
import express from 'express'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { requireAuth } from '../middleware/auth'

/**
 * Private pricing files (owner only). Every route needs the admin JWT. The files live on the persistent volume
 * (DATA_DIR/pricing) and are NEVER part of the git repo (this repo is public). Admin uploads them from the admin page
 * or with tools/push_pricing.py.
 */
const MAX_BYTES = 8 * 1024 * 1024
const NAME_RE = /^[A-Za-z0-9_.-]{1,60}$/
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
}

export function pricingDir(): string {
  const base = process.env.DATA_DIR ? path.join(process.env.DATA_DIR, 'pricing') : path.join(__dirname, '..', '..', '.data', 'pricing')
  fs.mkdirSync(base, { recursive: true })
  return base
}

function safePath(name: unknown): string | null {
  if (typeof name !== 'string' || !NAME_RE.test(name) || name.startsWith('.') || name.includes('..')) return null
  if (!(path.extname(name).toLowerCase() in TYPES)) return null
  const dir = pricingDir()
  const full = path.join(dir, name)
  return path.dirname(full) === dir ? full : null
}

const router = Router()
router.use(requireAuth)
router.use((_req, res, next) => { res.setHeader('Cache-Control', 'private, no-store'); res.setHeader('X-Content-Type-Options', 'nosniff'); next() })

router.get('/', (_req: Request, res: Response) => {
  const dir = pricingDir()
  const files = fs.readdirSync(dir)
    .filter((n) => NAME_RE.test(n) && path.extname(n).toLowerCase() in TYPES && !n.endsWith('.tmp'))
    .map((n) => {
      const st = fs.statSync(path.join(dir, n))
      return { name: n, bytes: st.size, sha256: createHash('sha256').update(fs.readFileSync(path.join(dir, n))).digest('hex'), updated: st.mtime.toISOString() }
    })
    .sort((a, b) => a.name.localeCompare(b.name))
  res.json({ files })
})

router.get('/file/:name', (req: Request, res: Response) => {
  const p = safePath(req.params.name)
  if (!p) { res.status(400).json({ error: 'Invalid file name' }); return }
  if (!fs.existsSync(p)) { res.status(404).json({ error: 'Not found' }); return }
  const ext = path.extname(p).toLowerCase()
  res.setHeader('Content-Type', TYPES[ext])
  // uploaded HTML is the owner's own file, but treat it as untrusted: no network, no other origin, opaque origin (the admin page also sandboxes it)
  if (ext === '.html') res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; font-src data:; sandbox allow-scripts allow-popups")
  res.setHeader('Content-Disposition', `inline; filename="${path.basename(p)}"`)
  res.sendFile(p)
})

router.put('/file/:name', express.raw({ type: () => true, limit: MAX_BYTES }), (req: Request, res: Response) => {
  const p = safePath(req.params.name)
  if (!p) { res.status(400).json({ error: 'Invalid file name (letters, digits, _ . - ; extension .html .csv .json .md)' }); return }
  const body = req.body
  if (!Buffer.isBuffer(body) || body.length === 0) { res.status(400).json({ error: 'Empty body' }); return }
  const tmp = `${p}.${process.pid}.tmp`
  fs.writeFileSync(tmp, body)
  fs.renameSync(tmp, p)
  res.json({ name: path.basename(p), bytes: body.length, sha256: createHash('sha256').update(body).digest('hex'), updated: new Date().toISOString() })
})

router.delete('/file/:name', (req: Request, res: Response) => {
  const p = safePath(req.params.name)
  if (!p) { res.status(400).json({ error: 'Invalid file name' }); return }
  if (!fs.existsSync(p)) { res.status(404).json({ error: 'Not found' }); return }
  fs.unlinkSync(p)
  res.json({ deleted: path.basename(p) })
})

router.use((err: { status?: number; type?: string }, _req: Request, res: Response, next: NextFunction) => {
  if (err?.type === 'entity.too.large') { res.status(413).json({ error: 'File is larger than 8 MB' }); return }
  next(err)
})

export default router
