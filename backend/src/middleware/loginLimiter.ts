import { Request, Response, NextFunction } from 'express'

/**
 * Tiny in-memory limiter for the admin login: 10 failed attempts per 15 minutes per client IP, then 429.
 * (The login now also guards the private pricing files, so brute-forcing it must be slow.) A successful login clears the counter.
 * In-memory is enough: one Fly machine; a restart only resets the counters.
 */
const WINDOW_MS = 15 * 60 * 1000
const MAX_FAILS = 10
const hits = new Map<string, { fails: number; resetAt: number }>()

export function clientIp(req: Request): string {
  const fly = req.headers['fly-client-ip']
  if (typeof fly === 'string' && fly) return fly
  const xff = req.headers['x-forwarded-for']
  if (typeof xff === 'string' && xff) return xff.split(',')[0].trim()
  return req.ip || req.socket.remoteAddress || 'unknown'
}

function entry(ip: string) {
  const now = Date.now()
  let e = hits.get(ip)
  if (!e || e.resetAt <= now) { e = { fails: 0, resetAt: now + WINDOW_MS }; hits.set(ip, e) }
  if (hits.size > 5000) for (const [k, v] of hits) if (v.resetAt <= now) hits.delete(k)
  return e
}

export function loginLimiter(req: Request, res: Response, next: NextFunction) {
  const e = entry(clientIp(req))
  if (e.fails >= MAX_FAILS) {
    const retryAfterSec = Math.max(1, Math.ceil((e.resetAt - Date.now()) / 1000))
    res.setHeader('Retry-After', String(retryAfterSec))
    res.status(429).json({ error: 'too_many_attempts', retryAfterSec })
    return
  }
  next()
}
export const noteLoginFailure = (req: Request) => { entry(clientIp(req)).fails++ }
export const noteLoginSuccess = (req: Request) => { hits.delete(clientIp(req)) }
