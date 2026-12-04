/**
 * Regression test for the private pricing files (/api/pricing) and photo curation (/api/curation) plus the login limiter.
 * Runs against a LOCAL backend (never production), started with throwaway secrets:
 *   API=http://127.0.0.1:3011/api ADMIN_USER=admin ADMIN_PASS=<throwaway> BUILD_TOKEN=<token the server was started with> node scripts/test-pricing.mjs
 *   (BUILD_TOKEN unset => expects GET /curation/build to be disabled (404); LIMITER=1 also runs the login limiter test, last.)
 * Exit code 1 when any check fails.
 */
const API = process.env.API ?? 'http://127.0.0.1:3011/api'
const USER = process.env.ADMIN_USER ?? 'admin', PASS = process.env.ADMIN_PASS
const BUILD_TOKEN = process.env.BUILD_TOKEN
if (!PASS) { console.error('ADMIN_PASS is required'); process.exit(2) }
let failed = 0
const ok = (name, cond, extra = '') => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? '  ' + extra : ''}`); if (!cond) failed++ }
const call = async (method, path, { token, body, headers = {}, raw } = {}) => {
  const res = await fetch(API + path, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body !== undefined && !raw ? { 'Content-Type': 'application/json' } : {}), ...headers }, body: body === undefined ? undefined : raw ? body : JSON.stringify(body) })
  const text = await res.text(); let json; try { json = JSON.parse(text) } catch { json = null }
  return { status: res.status, text, json, headers: res.headers }
}

const login = await call('POST', '/auth/login', { body: { username: USER, password: PASS } })
const T = login.json?.token
ok('login with the throwaway admin works', login.status === 200 && !!T)

// ── no token / bad token => 401 everywhere ─────────────────────────────────────────
const guarded = [['GET', '/pricing'], ['GET', '/pricing/file/a.html'], ['PUT', '/pricing/file/a.html'], ['DELETE', '/pricing/file/a.html'],
  ['GET', '/curation'], ['PUT', '/curation'], ['GET', '/curation/catalog'], ['PUT', '/curation/catalog'], ['POST', '/curation/publish'], ['GET', '/curation/published']]
for (const [m, p] of guarded) {
  const a = await call(m, p, { body: m === 'PUT' ? '{}' : undefined, raw: true }); const b = await call(m, p, { token: 'bad.token.here', body: m === 'PUT' ? '{}' : undefined, raw: true })
  ok(`${m} ${p} without token -> 401`, a.status === 401); ok(`${m} ${p} bad token -> 401`, b.status === 401)
}

// ── pricing files ────────────────────────────────────────────────────────────────────
const html = '<!doctype html><title>t</title><p>private לבדיקה</p>'
let r = await call('PUT', '/pricing/file/test_card.html', { token: T, body: html, raw: true, headers: { 'Content-Type': 'text/html' } })
ok('upload html', r.status === 200 && r.json?.bytes === Buffer.byteLength(html))
r = await call('PUT', '/pricing/file/test_data.json', { token: T, body: '{"a":1}', raw: true, headers: { 'Content-Type': 'application/json' } })
ok('upload .json keeps the raw body (not parsed)', r.status === 200 && r.json?.bytes === 7)
r = await call('GET', '/pricing', { token: T })
ok('list shows both files with sha256', r.status === 200 && r.json?.files?.some((f) => f.name === 'test_card.html' && /^[0-9a-f]{64}$/.test(f.sha256)) && r.json.files.some((f) => f.name === 'test_data.json'))
r = await call('GET', '/pricing/file/test_card.html', { token: T })
ok('serve html: type, nosniff, no-store, content', r.status === 200 && r.headers.get('content-type').startsWith('text/html') && r.headers.get('x-content-type-options') === 'nosniff' && /no-store/.test(r.headers.get('cache-control')) && r.text === html)
for (const bad of ['..%2Fsecret.html', '%2e%2e%2f%2e%2e%2fenv.json', 'a%2Fb.html', '.hidden.html', 'x.exe', 'noext', 'a b.html', 'a'.repeat(70) + '.html']) {
  const x = await call('PUT', `/pricing/file/${bad}`, { token: T, body: 'x', raw: true }); ok(`reject name ${decodeURIComponent(bad).slice(0, 30)}`, x.status === 400 || x.status === 404)
}
r = await call('GET', '/pricing/file/..%2F..%2Fpackage.json', { token: T }); ok('traversal on GET rejected', r.status === 400 || r.status === 404)
const big = Buffer.alloc(8 * 1024 * 1024 + 10, 65)
r = await call('PUT', '/pricing/file/big.html', { token: T, body: big, raw: true, headers: { 'Content-Type': 'text/html' } }); ok('over 8 MB -> 413', r.status === 413)
r = await call('PUT', '/pricing/file/empty.html', { token: T, body: '', raw: true }); ok('empty body rejected', r.status === 400)
r = await call('DELETE', '/pricing/file/test_card.html', { token: T }); ok('delete html', r.status === 200)
r = await call('DELETE', '/pricing/file/test_data.json', { token: T }); ok('delete json', r.status === 200)
r = await call('GET', '/pricing/file/test_card.html', { token: T }); ok('deleted file -> 404', r.status === 404)

// ── curation ─────────────────────────────────────────────────────────────────────────
r = await call('GET', '/curation', { token: T }); ok('empty curation answers a default', r.status === 200 && r.json?.version === 1 && typeof r.json.photos === 'object')
const good = { version: 1, photos: { 'qs-city-frames-37': { status: 'core', series: 'city-frames', order: 3 }, 'qs-artistic-14': { status: 'pool' }, 'qs-cars-04': { status: 'excluded' } } }
r = await call('PUT', '/curation', { token: T, body: good }); ok('valid curation saved', r.status === 200 && r.json?.photos === 3)
r = await call('GET', '/curation', { token: T }); ok('curation round trip', r.json?.photos?.['qs-city-frames-37']?.series === 'city-frames' && r.json.updated)
r = await call('PUT', '/curation', { token: T, body: { version: 1, photos: { 'qs-cars-04': { status: 'core', series: 'cars' } } } }); ok('second save works (keeps previous as prev)', r.status === 200)
const badBodies = { 'bad slug': { version: 1, photos: { 'x-1': { status: 'pool' } } }, 'bad slug path': { version: 1, photos: { '../qs-a': { status: 'pool' } } },
  'bad status': { version: 1, photos: { 'qs-a-1': { status: 'hidden' } } }, 'series on pool': { version: 1, photos: { 'qs-a-1': { status: 'pool', series: 'x' } } },
  'bad series': { version: 1, photos: { 'qs-a-1': { status: 'core', series: 'Bad Series!' } } }, 'unknown field': { version: 1, photos: { 'qs-a-1': { status: 'pool', note: 'x' } } },
  'bad order': { version: 1, photos: { 'qs-a-1': { status: 'core', order: -1 } } }, 'wrong version': { version: 2, photos: {} }, 'array': [] }
for (const [n, b] of Object.entries(badBodies)) { const x = await call('PUT', '/curation', { token: T, body: b }); ok(`reject: ${n}`, x.status === 400) }
const many = { version: 1, photos: Object.fromEntries(Array.from({ length: 2001 }, (_, i) => [`qs-m-${i}`, { status: 'pool' }])) }
r = await call('PUT', '/curation', { token: T, body: many }); ok('more than 2000 photos rejected', r.status === 400)
r = await call('PUT', '/curation', { token: T, body: '{not json', raw: true, headers: { 'Content-Type': 'application/json' } }); ok('invalid JSON -> 400', r.status === 400)
const cat = { generated: 'test', series: [{ slug: 'cars', name: { he: 'מכוניות', en: 'Cars' } }], photos: [{ slug: 'qs-cars-04', title: { he: 'א', en: 'a' }, series: 'cars', status: 'core', thumb: 'data:image/jpeg;base64,AAAA' }] }
r = await call('PUT', '/curation/catalog', { token: T, body: JSON.stringify(cat), raw: true, headers: { 'Content-Type': 'application/json' } }); ok('catalog upload', r.status === 200 && r.json?.photos === 1)
r = await call('GET', '/curation/catalog', { token: T }); ok('catalog read back', r.status === 200 && r.json?.photos?.[0]?.slug === 'qs-cars-04')
r = await call('PUT', '/curation/catalog', { token: T, body: '{"x":1}', raw: true, headers: { 'Content-Type': 'application/json' } }); ok('catalog without series/photos rejected', r.status === 400)
r = await call('PUT', '/curation/catalog', { token: T, body: big, raw: true, headers: { 'Content-Type': 'application/json' } }); ok('catalog over 8 MB -> 413', r.status === 413)
r = await call('POST', '/curation/publish', { token: T }); ok('publish without DO env -> 501 with a clear message', r.status === 501 && /not configured/i.test(r.json?.error ?? ''))

// ── build token route ───────────────────────────────────────────────────────────────
if (!BUILD_TOKEN) {
  r = await call('GET', '/curation/build', { headers: { 'X-Build-Token': 'anything' } }); ok('build route disabled when the env var is unset (404)', r.status === 404)
} else {
  r = await call('GET', '/curation/build'); ok('build without token -> 401', r.status === 401)
  r = await call('GET', '/curation/build', { headers: { 'X-Build-Token': 'wrong' } }); ok('build wrong token -> 401', r.status === 401)
  r = await call('GET', '/curation/build', { headers: { 'X-Build-Token': BUILD_TOKEN + 'x' } }); ok('build near-miss token -> 401', r.status === 401)
  r = await call('GET', '/curation/build', { token: T }); ok('admin JWT alone does not open the build route', r.status === 401)
  r = await call('GET', '/curation/build', { headers: { 'X-Build-Token': BUILD_TOKEN } })
  ok('build with the right token returns only slug/status/series/order', r.status === 200 && r.json?.photos?.['qs-cars-04']?.status === 'core' && !/thumb|title|catalog/.test(r.text))
}
await call('PUT', '/curation', { token: T, body: { version: 1, photos: {} } })   // leave it empty

// ── login limiter (last; blocks this IP for 15 minutes) ──────────────────────────────
if (process.env.LIMITER === '1') {
  let last = 0; for (let i = 0; i < 12; i++) last = (await call('POST', '/auth/login', { body: { username: USER, password: 'wrong-' + i } })).status
  ok('login limiter answers 429 after repeated failures', last === 429)
}
console.log(failed ? `\n${failed} check(s) FAILED` : '\nall checks passed'); process.exit(failed ? 1 : 0)
