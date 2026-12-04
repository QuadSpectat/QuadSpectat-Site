/**
 * Regression test for the admin hardening pass: JWT algorithm pinning, CORS allow-list, security headers, login limiter body,
 * bad login bodies, build-route rate limit, the locked home photo (qs-003) and the CSP on uploaded pricing HTML.
 * Runs against a LOCAL backend (never production) started with throwaway secrets and a THROWAWAY DATA_DIR:
 *   API=http://127.0.0.1:3032/api ADMIN_USER=admin ADMIN_PASS=<throwaway> JWT_SECRET=<the secret the server was started with> \
 *   BUILD_TOKEN=<token the server was started with> [EXPECT_PROD=1 when the server runs with NODE_ENV=production] node scripts/test-hardening.mjs
 * The login-limiter check at the end uses up the failed-login budget of this IP, so run it against a throwaway server only.
 */
import { createHmac } from 'node:crypto'
const API = process.env.API ?? 'http://127.0.0.1:3032/api'
const USER = process.env.ADMIN_USER ?? 'admin', PASS = process.env.ADMIN_PASS, SECRET = process.env.JWT_SECRET, BUILD_TOKEN = process.env.BUILD_TOKEN
const PROD = process.env.EXPECT_PROD === '1'
if (!PASS || !SECRET) { console.error('ADMIN_PASS and JWT_SECRET are required'); process.exit(2) }
let failed = 0
const ok = (name, cond, extra = '') => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? '  ' + extra : ''}`); if (!cond) failed++ }
const call = async (method, path, { token, body, raw, headers = {} } = {}) => {
  const res = await fetch(API + path, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...headers }, body: raw !== undefined ? raw : body !== undefined ? JSON.stringify(body) : undefined })
  const text = await res.text(); let json; try { json = JSON.parse(text) } catch { json = null }
  return { status: res.status, text, json, headers: res.headers }
}
const b64 = (o) => Buffer.from(typeof o === 'string' ? o : JSON.stringify(o)).toString('base64url')
const forge = (alg, secret) => {
  const head = b64({ alg, typ: 'JWT' }), pay = b64({ username: USER, exp: Math.floor(Date.now() / 1000) + 3600 })
  if (alg === 'none') return `${head}.${pay}.`
  const h = { HS256: 'sha256', HS384: 'sha384', HS512: 'sha512' }[alg]
  return `${head}.${pay}.${createHmac(h, secret).update(`${head}.${pay}`).digest('base64url')}`
}

// ── JWT algorithm pinning ───────────────────────────────────────
let r = await call('GET', '/curation', { token: forge('HS256', SECRET) })
ok('control: a correctly signed HS256 token is accepted', r.status === 200)
r = await call('GET', '/curation', { token: forge('none') })
ok('alg none is rejected', r.status === 401)
r = await call('GET', '/curation', { token: forge('HS512', SECRET) })
ok('HS512 (even with the right secret) is rejected: algorithms are pinned to HS256', r.status === 401)
r = await call('GET', '/curation', { token: forge('HS256', 'a-different-secret') })
ok('HS256 with a wrong secret is rejected', r.status === 401)
r = await call('GET', '/pricing', { token: forge('HS384', SECRET) })
ok('pricing routes also reject a non-HS256 token', r.status === 401)

// ── login: valid, bad bodies ────────────────────────────────
r = await call('POST', '/auth/login', { body: { username: USER, password: PASS } })
const T = r.json?.token
ok('login with the throwaway admin works', r.status === 200 && !!T)
const head = JSON.parse(Buffer.from(String(T).split('.')[0], 'base64url').toString())
ok('issued token header is HS256', head.alg === 'HS256')
r = await call('POST', '/auth/login', { raw: 'null', headers: { 'Content-Type': 'application/json' } })
ok('login body "null" -> 400 (was 500)', r.status === 400, `status ${r.status}`)
r = await call('POST', '/auth/login', { raw: 'not json at all', headers: { 'Content-Type': 'application/json' } })
ok('login non-JSON body -> 400', r.status === 400, `status ${r.status}`)
r = await call('POST', '/auth/login', { raw: '[1,2]', headers: { 'Content-Type': 'application/json' } })
ok('login array body -> 400', r.status === 400, `status ${r.status}`)
r = await call('POST', '/auth/login', { raw: '{}', headers: { 'Content-Type': 'application/json' } })
ok('login empty object -> 401 (counts as a failed attempt)', r.status === 401)

// ── CORS + security headers ────────────────────────────────
const probe = (origin) => call('GET', '/health', { headers: { Origin: origin } })
r = await probe('https://quadspectat.com')
ok('CORS: quadspectat.com is allowed', r.headers.get('access-control-allow-origin') === 'https://quadspectat.com')
r = await probe('https://www.quadspectat.com')
ok('CORS: www.quadspectat.com is allowed', r.headers.get('access-control-allow-origin') === 'https://www.quadspectat.com')
r = await probe('https://quadspectat-or9oi.ondigitalocean.app')
ok('CORS: the DigitalOcean default app URL is allowed', r.headers.get('access-control-allow-origin') === 'https://quadspectat-or9oi.ondigitalocean.app')
r = await probe('https://evil.example')
ok('CORS: an unknown origin gets no Allow-Origin header', !r.headers.get('access-control-allow-origin'))
r = await probe('https://quadspectat.github.io')
ok('CORS: the old github.io origin is no longer allowed', !r.headers.get('access-control-allow-origin'))
r = await probe('http://localhost:5173')
ok(PROD ? 'CORS: localhost is NOT allowed in production' : 'CORS: localhost dev origin allowed outside production', PROD ? !r.headers.get('access-control-allow-origin') : r.headers.get('access-control-allow-origin') === 'http://localhost:5173')
r = await call('GET', '/health')
ok('security headers on API responses', r.headers.get('x-content-type-options') === 'nosniff' && r.headers.get('referrer-policy') === 'no-referrer' && r.headers.get('x-frame-options') === 'DENY')
r = await call('POST', '/auth/login', { body: { username: USER, password: PASS } })
ok('auth responses are not cacheable', /no-store/.test(r.headers.get('cache-control') ?? ''))

// ── locked home photo ──────────────────────────────────────
r = await call('GET', '/curation', { token: T })
ok('GET /curation lists the locked slugs (default qs-003)', Array.isArray(r.json?.locked) && r.json.locked.includes('qs-003'))
const put = (photos) => call('PUT', '/curation', { token: T, body: { version: 1, photos } })
r = await put({ 'qs-003': { status: 'pool' } })
ok('moving qs-003 to the pool is refused', r.status === 400 && /qs-003/.test(r.json?.error ?? ''), r.json?.error)
r = await put({ 'qs-003': { status: 'excluded' } })
ok('removing qs-003 is refused', r.status === 400)
r = await put({ 'qs-003': { status: 'core', series: 'from-above' }, 'qs-other-1': { status: 'pool' } })
ok('qs-003 as gallery is fine, other photos may go to the pool', r.status === 200)
r = await put({})
ok('a curation without qs-003 is fine (default)', r.status === 200)

// ── pricing html CSP ───────────────────────────────────────
r = await call('PUT', '/pricing/file/hardening-test.html', { token: T, raw: '<p>x</p>', headers: { 'Content-Type': 'application/octet-stream' } })
ok('upload a test html', r.status === 200)
r = await call('GET', '/pricing/file/hardening-test.html', { token: T })
const csp = r.headers.get('content-security-policy') ?? ''
ok('html files are served with a restrictive CSP (no network, sandboxed)', /default-src 'none'/.test(csp) && /sandbox/.test(csp) && !/allow-same-origin/.test(csp), csp)
ok('html files are not cached', /no-store/.test(r.headers.get('cache-control') ?? ''))
await call('DELETE', '/pricing/file/hardening-test.html', { token: T })

// ── build route rate limit (needs the build token to be set on the server) ──
if (BUILD_TOKEN) {
  let last
  for (let i = 0; i < 62; i++) last = await call('GET', '/curation/build', { headers: { 'X-Build-Token': BUILD_TOKEN } })
  ok('build route: the 61st+ request within a minute is 429', last.status === 429 && last.json?.error === 'too_many_requests' && typeof last.json?.retryAfterSec === 'number', `status ${last.status}`)
}

// ── login limiter body (uses up this IP's failed-login budget: keep LAST) ──
let rl
for (let i = 0; i < 12; i++) rl = await call('POST', '/auth/login', { body: { username: USER, password: 'wrong-' + i } })
ok('after the failed attempts the login answers 429', rl.status === 429)
ok('429 body is {error:"too_many_attempts", retryAfterSec}', rl.json?.error === 'too_many_attempts' && typeof rl.json?.retryAfterSec === 'number' && rl.json.retryAfterSec > 0 && rl.json.retryAfterSec <= 900, JSON.stringify(rl.json))
ok('429 has a Retry-After header', Number(rl.headers.get('retry-after')) > 0)
rl = await call('POST', '/auth/login', { body: { username: USER, password: PASS } })
ok('even the correct password gets 429 while locked (documented behaviour)', rl.status === 429)

console.log(failed ? `\n${failed} check(s) FAILED` : '\nAll checks passed')
process.exit(failed ? 1 : 0)
