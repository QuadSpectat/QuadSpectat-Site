import { Request, Response, NextFunction } from 'express'
import { clientIp } from './loginLimiter'

/** Small in-memory per-IP limiter (one Fly machine): at most `max` requests per `windowMs`, then 429 {error:'too_many_requests', retryAfterSec}. */
export function ipRateLimit(max: number, windowMs = 60_000) {
  const hits = new Map<string, { n: number; resetAt: number }>()
  return (req: Request, res: Response, next: NextFunction) => {
    const now = Date.now(), ip = clientIp(req)
    let e = hits.get(ip)
    if (!e || e.resetAt <= now) { e = { n: 0, resetAt: now + windowMs }; hits.set(ip, e) }
    if (hits.size > 5000) for (const [k, v] of hits) if (v.resetAt <= now) hits.delete(k)
    if (++e.n > max) {
      const retryAfterSec = Math.max(1, Math.ceil((e.resetAt - now) / 1000))
      res.setHeader('Retry-After', String(retryAfterSec))
      res.status(429).json({ error: 'too_many_requests', retryAfterSec })
      return
    }
    next()
  }
}
