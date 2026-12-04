import express, { Request, Response, NextFunction } from 'express'
import { env } from './env'
import modelsRouter from './routes/models'
import uploadsRouter from './routes/uploads'
import shareRouter from './routes/share'
import layersRouter from './routes/layers'
import orthophotosRouter, { warmupOrthophotos } from './routes/orthophotos'
import authRouter from './routes/auth'
import viewsRouter from './routes/views'
import { clientsAdmin, clientsPublic } from './routes/clients'
import pricingRouter from './routes/pricing'
import curationRouter from './routes/curation'
import { requireAuth } from './middleware/auth'
import { cors, securityHeaders, noStore } from './middleware/security'
import { LAYER_LIMITS, mb } from './layerLimits'

const app = express()

// ── CORS + security headers ────────────────────────────────────────────────────────
app.use(cors)
app.use(securityHeaders)

// Layer files are read as raw bytes BEFORE the global JSON parser. A browser labels a .json file
// "application/json"; with express.json() first it consumed the stream, req.body became an object and an EMPTY
// object was stored while the UI reported success (and any .json over 100 KB failed with 500).
// Auth runs first so an anonymous caller cannot make the server buffer 25 MB.
app.use('/api/layers/upload', requireAuth, express.raw({ type: () => true, limit: LAYER_LIMITS.maxBytes }),
  (err: { status?: number; type?: string }, _req: Request, res: Response, next: NextFunction) => {
    if (err?.type === 'entity.too.large') {
      res.status(413).json({ error: `The file is larger than the ${mb(LAYER_LIMITS.maxBytes)} limit per layer. Simplify it or split it into several layers.` })
      return
    }
    next(err)
  })

// Private pricing files: admin JWT on every route, raw bodies (parsed inside the router), mounted BEFORE the JSON parser
app.use('/api/pricing', pricingRouter)
app.use('/api/curation', curationRouter)

app.use(express.json())

app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok' })
})

app.use('/api/auth', noStore, authRouter)
app.use('/api/models', modelsRouter)
app.use('/api/uploads', uploadsRouter)
app.use('/api/share', shareRouter)
app.use('/api/layers', layersRouter)
app.use('/api/views', viewsRouter)
app.use('/api/orthophotos', orthophotosRouter)
app.use('/api/clients', noStore, clientsAdmin)   // admin: manage client pages
app.use('/api/client', clientsPublic)   // public: what a client's private link loads

// Central error handler — include message outside production for easier debugging
app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  // body-parser style client errors (bad JSON, body too large...) are the caller's fault: answer 4xx, not 500
  const st = (err as { status?: number; statusCode?: number } | null)?.status ?? (err as { statusCode?: number } | null)?.statusCode
  if (typeof st === 'number' && st >= 400 && st < 500) {
    res.status(st).json({ error: st === 413 ? 'Request body too large' : st === 400 ? 'Bad request' : 'Request rejected' })
    return
  }
  console.error(err)
  const message = err instanceof Error ? err.message : 'Internal server error'
  res.status(500).json({ error: process.env.NODE_ENV === 'production' ? 'Internal server error' : message })
})

app.listen(Number(env.PORT), () => {
  console.log(`Backend running on http://localhost:${env.PORT}`)
  warmupOrthophotos().catch(console.error)
})
