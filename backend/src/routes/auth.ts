import { Router, Request, Response, NextFunction } from 'express'
import jwt from 'jsonwebtoken'
import bcrypt from 'bcryptjs'

import { loginLimiter, noteLoginFailure, noteLoginSuccess } from '../middleware/loginLimiter'

const router = Router()

// POST /api/auth/login
router.post('/login', loginLimiter, async (req: Request, res: Response, next: NextFunction) => {
  try {
    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) { res.status(400).json({ error: 'Bad request' }); return }
    const { username, password } = req.body as { username?: unknown; password?: unknown }
    const adminUser    = process.env.ADMIN_USERNAME
    const passwordHash = process.env.ADMIN_PASSWORD_HASH
    const jwtSecret    = process.env.JWT_SECRET

    if (!adminUser || !passwordHash || !jwtSecret) {
      res.status(503).json({ error: 'Auth not configured on server' })
      return
    }

    if (
      typeof username !== 'string' ||
      typeof password !== 'string' ||
      username !== adminUser ||
      !(await bcrypt.compare(password, passwordHash))
    ) {
      noteLoginFailure(req)
      res.status(401).json({ error: 'Invalid credentials' })
      return
    }
    noteLoginSuccess(req)

    const token = jwt.sign({ username }, jwtSecret, { expiresIn: '8h', algorithm: 'HS256' })
    res.json({ token })
  } catch (err) {
    next(err)
  }
})

// GET /api/auth/me
router.get('/me', (req: Request, res: Response) => {
  const authHeader = req.headers.authorization
  const jwtSecret  = process.env.JWT_SECRET
  if (!authHeader?.startsWith('Bearer ') || !jwtSecret) {
    res.status(401).json({ error: 'Unauthorized' })
    return
  }
  try {
    const payload = jwt.verify(authHeader.slice(7), jwtSecret, { algorithms: ['HS256'] }) as { username: string }
    res.json({ username: payload.username })
  } catch {
    res.status(401).json({ error: 'Unauthorized' })
  }
})

export default router
