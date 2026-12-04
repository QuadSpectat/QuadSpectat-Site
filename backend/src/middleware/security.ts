import { Request, Response, NextFunction } from 'express'

/** Origins allowed to call the API from a browser. Production: the real site origins only; dev origins only outside production. */
const PROD_ORIGINS = [
  'https://quadspectat.com',
  'https://www.quadspectat.com',
  'https://quadspectat-or9oi.ondigitalocean.app',   // the DigitalOcean default app URL
]
const DEV_ORIGINS = ['http://localhost:5173', 'http://127.0.0.1:5173', 'http://localhost:4173', 'http://127.0.0.1:4173']

export function allowedOrigins(): string[] {
  const extra = (process.env.CORS_EXTRA_ORIGINS ?? '').split(',').map((s) => s.trim()).filter((s) => /^https?:\/\/[^\s*]+$/.test(s))
  return [...PROD_ORIGINS, ...(process.env.NODE_ENV === 'production' ? [] : DEV_ORIGINS), ...extra]
}

export function cors(req: Request, res: Response, next: NextFunction) {
  const origin = req.headers.origin
  if (origin && allowedOrigins().includes(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin)
    res.setHeader('Vary', 'Origin')
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Build-Token')
  if (req.method === 'OPTIONS') { res.sendStatus(204); return }
  next()
}

/** Helmet-like headers for every API response (JSON/binary only, nothing here is meant to be framed or sniffed). */
export function securityHeaders(_req: Request, res: Response, next: NextFunction) {
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Referrer-Policy', 'no-referrer')
  res.setHeader('X-Frame-Options', 'DENY')
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin')   // the site/viewer on other origins load tiles and layers
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()')
  next()
}

/** Admin routes: never cached by browsers or proxies. */
export function noStore(_req: Request, res: Response, next: NextFunction) {
  res.setHeader('Cache-Control', 'private, no-store')
  next()
}
