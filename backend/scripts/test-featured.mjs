/**
 * Regression test for the Featured photo (entrance wall) part of /api/curation: schema, catalog and excluded rules,
 * automatic promotion to the gallery, server-side history rotation and the build route output.
 * Runs against a LOCAL backend (never production) started with throwaway secrets and a THROWAWAY DATA_DIR:
 *   API=http://127.0.0.1:3012/api ADMIN_USER=admin ADMIN_PASS=<throwaway> BUILD_TOKEN=<token the server was started with> node scripts/test-featured.mjs
 * It uploads a tiny test catalog and rewrites curation.json, so never point it at a server with real data.
 * Exit code 1 when any check fails.
 */
const API = process.env.API ?? 'http://127.0.0.1:3012/api'
const USER = process.env.ADMIN_USER ?? 'admin', PASS = process.env.ADMIN_PASS
const BUILD_TOKEN = process.env.BUILD_TOKEN
if (!PASS) { console.error('ADMIN_PASS is required'); process.exit(2) }
let failed = 0
const ok = (name, cond, extra = '') => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? '  ' + extra : ''}`); if (!cond) failed++ }
const call = async (method, path, { token, body, headers = {} } = {}) => {
  const res = await fetch(API + path, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...headers }, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body) })
  const text = await res.text(); let json; try { json = JSON.parse(text) } catch { json = null }
  return { status: res.status, text, json }
}
const today = new Date().toISOString().slice(0, 10)

const login = await call('POST', '/auth/login', { body: { username: USER, password: PASS } })
const T = login.json?.token
ok('login with the throwaway admin works', login.status === 200 && !!T)

// ── test catalog ───────────────────────────────────────────────────────────────────
const catalog = {
  version: 1, generated: 'test',
  series: [{ slug: 's1', name: { he: 'א', en: 'One' } }, { slug: 's2', name: { he: 'ב', en: 'Two' } }],
  photos: [
    { slug: 'qs-test-a', title: { he: 'א', en: 'A' }, series: 's1', status: 'core' },
    { slug: 'qs-test-b', title: { he: 'ב', en: 'B' }, series: 's1', status: 'pool' },
    { slug: 'qs-test-c', title: { he: 'ג', en: 'C' }, series: 's2', status: 'pool' },
    { slug: 'qs-test-d', title: { he: 'ד', en: 'D' }, status: 'pool' },   // pool and no series: cannot be promoted by itself
  ],
}
let r = await call('PUT', '/curation/catalog', { token: T, body: catalog })
ok('upload test catalog', r.status === 200 && r.json?.photos === 4)
r = await call('PUT', '/curation', { token: T, body: { version: 1, photos: {}, featured: null } })
ok('start from a clean curation', r.status === 200)
const put = (body) => call('PUT', '/curation', { token: T, body: { version: 1, photos: {}, ...body } })
const get = async () => (await call('GET', '/curation', { token: T })).json
const feat = (slug, extra = {}) => ({ slug, since: today, note: { he: 'הערה', en: 'a note' }, ...extra })

// ── schema ─────────────────────────────────────────────────────────────────────────
r = await put({ featured: feat('qs-test-a') })
ok('valid featured on a gallery photo', r.status === 200 && r.json?.featured?.slug === 'qs-test-a')
let c = await get()
ok('GET returns featured with since and note', c.featured?.slug === 'qs-test-a' && c.featured.since === today && c.featured.note.he === 'הערה' && c.featured.note.en === 'a note')
const bad = [
  ['featured is a string', 'qs-test-a'], ['featured is an array', []], ['bad slug', feat('../etc/passwd')], ['bad slug (uppercase)', feat('QS-TEST-A')], ['slug without qs- prefix', feat('test-a')],
  ['since is not a date', feat('qs-test-a', { since: 'yesterday' })], ['since 2026-02-31', feat('qs-test-a', { since: '2026-02-31' })], ['since with time', feat('qs-test-a', { since: '2026-12-04T10:00:00Z' })],
  ['note with <', feat('qs-test-a', { note: { he: '<b>x</b>', en: '' } })], ['note with >', feat('qs-test-a', { note: { he: '', en: 'a > b' } })],
  ['note 161 chars', feat('qs-test-a', { note: { he: '', en: 'x'.repeat(161) } })], ['note with control char', feat('qs-test-a', { note: { he: 'a\u0007b', en: '' } })],
  ['note not a string', feat('qs-test-a', { note: { he: 5, en: '' } })], ['unknown featured field', feat('qs-test-a', { badge: 'new' })], ['unknown note field', feat('qs-test-a', { note: { fr: 'x' } })],
  ['note is an array', feat('qs-test-a', { note: ['x'] })],
]
for (const [name, f] of bad) { const x = await put({ featured: f }); ok(`reject: ${name}`, x.status === 400, x.json?.error ? `(${x.json.error.slice(0, 50)})` : '') }
r = await put({ featured: feat('qs-test-a', { note: { he: 'x'.repeat(160), en: '' } }) })
ok('note of exactly 160 chars accepted', r.status === 200)
r = await put({ featured: feat('qs-test-a', { note: {} }) }); ok('empty note object accepted (both empty)', r.status === 200)
r = await put({ featured: { slug: 'qs-test-a', since: today } }); ok('note may be omitted', r.status === 200)
r = await put({ featuredHistory: 'x' }); ok('reject bad featuredHistory shape', r.status === 400)
r = await put({ featuredHistory: Array.from({ length: 51 }, () => ({ slug: 'qs-test-a', since: today, until: today })) }); ok('reject featuredHistory over 50', r.status === 400)

// ── catalog, excluded and promotion rules ──────────────────────────────────────────
r = await put({ featured: feat('qs-not-in-catalog') }); ok('featured photo missing from the catalog -> 400', r.status === 400 && /catalog/i.test(r.json?.error ?? ''))
r = await put({ photos: { 'qs-test-a': { status: 'excluded' } }, featured: feat('qs-test-a') }); ok('excluded photo cannot be featured -> 400', r.status === 400 && /removed|excluded|gallery/i.test(r.json?.error ?? ''))
r = await put({ featured: feat('qs-test-d') }); ok('pool photo without any series -> 400', r.status === 400 && /series/i.test(r.json?.error ?? ''))
r = await put({ photos: { 'qs-test-d': { status: 'pool' } }, featured: feat('qs-test-d') }); ok('pool entry without series -> 400', r.status === 400)
r = await put({ featured: feat('qs-test-b') })
c = await get()
ok('pool photo (catalog series s1) is promoted to the gallery', r.status === 200 && c.photos['qs-test-b']?.status === 'core' && c.photos['qs-test-b']?.series === 's1', JSON.stringify(c.photos['qs-test-b']))
r = await put({ photos: { 'qs-test-c': { status: 'pool' } }, featured: feat('qs-test-c') })
c = await get()
ok('explicit pool entry is promoted with the catalog series', r.status === 200 && c.photos['qs-test-c']?.status === 'core' && c.photos['qs-test-c']?.series === 's2', JSON.stringify(c.photos['qs-test-c']))
r = await put({ photos: { 'qs-test-d': { status: 'pool', series: 's1' } }, featured: feat('qs-test-d') })
ok('pool entry carrying a series is refused by the existing schema rule', r.status === 400 && /series is only allowed for core/.test(r.json?.error ?? ''))
r = await put({ photos: { 'qs-test-d': { status: 'core', series: 's1' } }, featured: feat('qs-test-d') })
c = await get()
ok('the UI path: a core entry with the chosen series makes a series-less pool photo featurable', r.status === 200 && c.photos['qs-test-d']?.status === 'core' && c.photos['qs-test-d']?.series === 's1')
r = await put({ photos: { 'qs-test-a': { status: 'core', series: 's2' } }, featured: feat('qs-test-a') })
c = await get()
ok('gallery photo stays in the series the owner chose', r.status === 200 && c.photos['qs-test-a']?.series === 's2')

// ── history rotation (server side) ─────────────────────────────────────────────────
await put({ featured: null }); await call('PUT', '/curation', { token: T, body: { version: 1, photos: {}, featured: null } })
// fresh sequence: a -> b -> clear -> c
let hist = (await get()).featuredHistory ?? []
const base = hist.length
await put({ featured: feat('qs-test-a', { since: '2026-01-01' }) })
await put({ featured: feat('qs-test-b', { since: '2026-02-02' }) })
c = await get()
ok('replacing the featured photo moves the old one into the history', c.featured.slug === 'qs-test-b' && c.featuredHistory.length === Math.min(50, base + 1) && c.featuredHistory[0].slug === 'qs-test-a' && c.featuredHistory[0].since === '2026-01-01' && c.featuredHistory[0].until === today)
await put({ featured: feat('qs-test-b', { since: '2026-03-03', note: { he: 'חדש', en: 'new text' } }) })
c = await get()
ok('same slug again (new date/note) does not add history', c.featured.since === '2026-03-03' && c.featured.note.en === 'new text' && c.featuredHistory.length === Math.min(50, base + 1))
r = await call('PUT', '/curation', { token: T, body: { version: 1, photos: {} } })
c = await get()
ok('body without the featured key keeps the stored one', r.status === 200 && c.featured?.slug === 'qs-test-b' && c.featuredHistory.length === Math.min(50, base + 1))
r = await put({ featured: null })
c = await get()
ok('featured:null clears it and pushes it into the history (newest first)', r.status === 200 && c.featured === undefined && c.featuredHistory[0].slug === 'qs-test-b' && c.featuredHistory[1].slug === 'qs-test-a' && c.featuredHistory.length === Math.min(50, base + 2))
await put({ featured: feat('qs-test-c') })
r = await put({ featured: feat('qs-test-a'), featuredHistory: [{ slug: 'qs-forged', since: '2020-01-01', until: '2020-01-02' }] })
c = await get()
ok('a client featuredHistory is ignored (server is the only writer)', r.status === 200 && !c.featuredHistory.some((h) => h.slug === 'qs-forged') && c.featuredHistory[0].slug === 'qs-test-c')
// cap at 50
for (let i = 0; i < 60; i++) await put({ featured: feat(i % 2 ? 'qs-test-a' : 'qs-test-b') })
c = await get()
ok('history is capped at 50, newest first', c.featuredHistory.length === 50 && c.featuredHistory.every((h) => /^qs-/.test(h.slug)), `len=${c.featuredHistory?.length}`)
// feature again from the history
const again = c.featuredHistory[0].slug
r = await put({ featured: feat(again === c.featured.slug ? 'qs-test-c' : again) })
ok('feature again from the history works', r.status === 200)

// ── build route ───────────────────────────────────────────────────────────────────
if (BUILD_TOKEN) {
  const cur = await get()
  const b = await fetch(API + '/curation/build', { headers: { 'X-Build-Token': BUILD_TOKEN } }); const bj = await b.json()
  ok('build route returns featured', b.status === 200 && bj.featured?.slug === cur.featured.slug && bj.featured.note !== undefined)
  ok('build route never returns featuredHistory, catalog or thumbs', !('featuredHistory' in bj) && !('catalog' in bj) && !/data:image|thumb/.test(JSON.stringify(bj)))
  ok('build route returns only version, updated, photos, featured', Object.keys(bj).every((k) => ['version', 'updated', 'photos', 'featured'].includes(k)), Object.keys(bj).join(','))
  await put({ featured: null })
  const b2 = await (await fetch(API + '/curation/build', { headers: { 'X-Build-Token': BUILD_TOKEN } })).json()
  ok('build route has no featured key when cleared', !('featured' in b2) && !('featuredHistory' in b2))
  const noTok = await fetch(API + '/curation/build'); ok('build route without token -> 401', noTok.status === 401)
}
// no-token PUT is still refused
r = await call('PUT', '/curation', { body: { version: 1, photos: {}, featured: feat('qs-test-a') } }); ok('PUT without token -> 401', r.status === 401)

console.log(failed ? `\n${failed} FAILED` : '\nall checks passed')
process.exit(failed ? 1 : 0)
