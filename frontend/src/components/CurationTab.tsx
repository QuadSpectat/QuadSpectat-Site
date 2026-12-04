import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Loader2, RefreshCw, Save, Rocket, Undo2, Check, Search, Star, Lock } from 'lucide-react'
import { cn } from '@/lib/utils'
import { getCatalog, getCuration, getPublished, putCuration, publishSite, type Catalog, type Curation, type CurationEntry, type Featured, type FeaturedHistoryItem, type PhotoStatus } from '@/lib/adminData'
import { FeaturedPanel } from '@/components/FeaturedPanel'

type Toast = (type: 'success' | 'error' | 'info', message: string) => void
type Lang = 'he' | 'en'

const T = {
  he: {
    intro: 'בחרו אילו תצלומים באתר (גלריה), במחסן (מאגר מתחלף) או מוסרים. השינויים נשמרים אוטומטית ועולים לאתר רק אחרי “פרסום עכשיו”.',
    noCatalog: 'עדיין לא הועלה קטלוג. הריצו את סקריפט הקטלוג במחשב (ראו docs/CURATION_ADMIN.md).',
    gallery: 'גלריה', pool: 'מחסן', removed: 'הוסר', all: 'הכול', search: 'חיפוש לפי שם או קוד…', changed: 'השתנה מאז הפרסום האחרון', series: 'סדרה',
    toGallery: 'להעביר לגלריה', toPool: 'להעביר למחסן', remove: 'להסיר מהאתר', undo: 'ביטול', selected: 'נבחרו', clear: 'ניקוי', apply: 'החלה', chooseSeries: 'לאיזו סדרה (חדר)?',
    save: 'שמירה', saved: 'נשמר', dirty: 'יש שינויים שלא נשמרו', saving: 'שומר…', publish: 'פרסום עכשיו', publishing: 'מפרסם…', confirmPublish: 'לבנות מחדש את האתר עם הבחירות האלה? (האתר עדיין מוסתר אם לא הפעלתם אותו)',
    published: 'הפרסום התחיל', failed: 'הפעולה נכשלה', lang: 'English', refresh: 'רענון', showing: 'מוצגים', of: 'מתוך', none: 'אין תצלומים בתצוגה הזו.', noSeries: 'בלי סדרה', tabPhotos: 'תצלומים', tabFeatured: 'תצלום בכניסה',
    lockedNote: 'התצלום בעמוד הבית ({slugs}) חייב להישאר בגלריה: אי אפשר להעביר אותו למחסן או להסיר אותו.', lockedTip: 'תצלום עמוד הבית: נעול בגלריה',
  },
  en: {
    intro: 'Choose which photos are on the site (gallery), in the vault (rotating pool) or removed. Changes save automatically and go live only after "Publish now".',
    noCatalog: 'No catalog uploaded yet. Run the catalog script on your PC (see docs/CURATION_ADMIN.md).',
    gallery: 'Gallery', pool: 'Pool', removed: 'Removed', all: 'All', search: 'Search by title or slug…', changed: 'Changed since last publish', series: 'Series',
    toGallery: 'Move to gallery', toPool: 'Move to pool', remove: 'Remove from site', undo: 'Undo', selected: 'selected', clear: 'Clear', apply: 'Apply', chooseSeries: 'Which series (room)?',
    save: 'Save', saved: 'Saved', dirty: 'Unsaved changes', saving: 'Saving…', publish: 'Publish now', publishing: 'Publishing…', confirmPublish: 'Rebuild the website with these choices? (The site stays hidden if you have not switched it on.)',
    published: 'Publish started', failed: 'Action failed', lang: 'עברית', refresh: 'Refresh', showing: 'Showing', of: 'of', none: 'No photos in this view.', noSeries: 'No series', tabPhotos: 'Photos', tabFeatured: 'Featured photo',
    lockedNote: 'The home page photo ({slugs}) must stay in the gallery: it cannot be moved to the pool or removed.', lockedTip: 'Home page photo: locked in the gallery',
  },
} as const

const BADGE: Record<PhotoStatus, string> = { core: 'bg-emerald-500/20 text-emerald-300', pool: 'bg-sky-500/20 text-sky-300', excluded: 'bg-red-500/20 text-red-300' }
const sameEntry = (a?: CurationEntry, b?: CurationEntry) => (a?.status ?? '') === (b?.status ?? '') && (a?.series ?? '') === (b?.series ?? '') && (a?.order ?? -1) === (b?.order ?? -1)

export function CurationTab({ toast }: { toast: Toast }) {
  const [lang, setLang] = useState<Lang>('he')
  const t = T[lang]
  const [catalog, setCatalog] = useState<Catalog | null>(null)
  const [edits, setEdits] = useState<Record<string, CurationEntry>>({})
  const [published, setPublished] = useState<Curation | null>(null)
  const [loading, setLoading] = useState(true)
  const [saveState, setSaveState] = useState<'saved' | 'dirty' | 'saving'>('saved')
  const [publishing, setPublishing] = useState(false)
  const [q, setQ] = useState('')
  const [statusF, setStatusF] = useState<'all' | PhotoStatus>('all')
  const [seriesF, setSeriesF] = useState('all')
  const [changedOnly, setChangedOnly] = useState(false)
  const [sel, setSel] = useState<Set<string>>(new Set())
  const [pick, setPick] = useState<{ slugs: string[]; series: string } | null>(null)
  const [view, setView] = useState<'photos' | 'featured'>('photos')
  const [featured, setFeatured] = useState<Featured | undefined>(undefined)
  const [history, setHistory] = useState<FeaturedHistoryItem[]>([])
  const [locked, setLocked] = useState<string[]>([])
  const [featBusy, setFeatBusy] = useState(false)
  const featuredRef = useRef<Featured | undefined>(undefined); featuredRef.current = featured
  const featDirty = useRef<'set' | 'clear' | null>(null)   // only send `featured` when the owner changed it (absent = the server keeps it)
  const timer = useRef<number | undefined>(undefined)
  const editsRef = useRef(edits); editsRef.current = edits

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const [cat, cur, pub] = await Promise.all([getCatalog(), getCuration(), getPublished()])
      setCatalog(cat); setEdits(cur.photos ?? {}); setPublished(pub); setFeatured(cur.featured); setHistory(cur.featuredHistory ?? []); setLocked(cur.locked ?? []); featDirty.current = null; setSaveState('saved')
    } catch (e) { toast('error', `${T[lang].failed}: ${(e as Error).message}`) } finally { setLoading(false) }
  }, [toast, lang])
  useEffect(() => { void load() }, [load])

  /** Saves photos (+ featured only when changed). Throws on failure so callers can show the server message. */
  const persist = useCallback(async () => {
    window.clearTimeout(timer.current)
    const fd = featDirty.current
    const r = await putCuration({ version: 1, updated: null, photos: editsRef.current, ...(fd === 'set' ? { featured: featuredRef.current } : fd === 'clear' ? { featured: null } : {}) })
    featDirty.current = null
    if (r.featuredHistory) setHistory(r.featuredHistory)
  }, [])
  const save = useCallback(async () => {
    setSaveState('saving')
    try { await persist(); setSaveState('saved') }
    catch (e) { setSaveState('dirty'); toast('error', `${t.failed}: ${(e as Error).message}`) }
  }, [persist, toast, t.failed])
  function change(next: Record<string, CurationEntry>) {
    setEdits(next); setSaveState('dirty'); window.clearTimeout(timer.current); timer.current = window.setTimeout(() => void save(), 2000)
  }
  useEffect(() => () => window.clearTimeout(timer.current), [])

  /** Featured photo: puts it in the gallery when needed (series = the chosen room), sets or clears it and saves at once. */
  async function applyFeatured(f: Featured | null, series?: string) {
    const prevEdits = editsRef.current, prevFeatured = featuredRef.current, prevDirty = featDirty.current
    setFeatBusy(true)
    try {
      if (f) {
        const cur = prevEdits[f.slug] ?? { status: base.get(f.slug)?.status ?? 'pool', series: base.get(f.slug)?.series }
        const next = cur.status === 'core' && !prevEdits[f.slug] ? prevEdits : { ...prevEdits, [f.slug]: { status: 'core' as const, series: series ?? cur.series ?? '' } }
        editsRef.current = next; setEdits(next); featuredRef.current = f; setFeatured(f); featDirty.current = 'set'
      } else { featuredRef.current = undefined; setFeatured(undefined); featDirty.current = 'clear' }
      setSaveState('saving'); await persist(); setSaveState('saved')
      toast('success', t.saved)
    } catch (e) {
      editsRef.current = prevEdits; setEdits(prevEdits); featuredRef.current = prevFeatured; setFeatured(prevFeatured); featDirty.current = prevDirty; setSaveState('dirty')
      throw e
    } finally { setFeatBusy(false) }
  }
  async function publishNow() {
    setPublishing(true)
    try { if (saveState !== 'saved') await persist(); const r = await publishSite(); toast('success', `${t.published}${r.deploymentId ? ` (${r.deploymentId})` : ''}`); setPublished(await getPublished()) }
    finally { setPublishing(false) }
  }

  const base = useMemo(() => new Map((catalog?.photos ?? []).map((p) => [p.slug, p])), [catalog])
  const seriesName = (slug?: string) => { const s = catalog?.series.find((x) => x.slug === slug); return s ? s.name[lang] : slug ?? t.noSeries }
  const eff = useCallback((slug: string): CurationEntry => edits[slug] ?? { status: base.get(slug)?.status ?? 'pool', ...(base.get(slug)?.series ? { series: base.get(slug)!.series } : {}) }, [edits, base])
  const publishedEntry = useCallback((slug: string): CurationEntry => published?.photos?.[slug] ?? { status: base.get(slug)?.status ?? 'pool', ...(base.get(slug)?.series ? { series: base.get(slug)!.series } : {}) }, [published, base])

  const rows = useMemo(() => (catalog?.photos ?? []).map((p) => ({ p, e: eff(p.slug), changed: !sameEntry(eff(p.slug), publishedEntry(p.slug)) })), [catalog, eff, publishedEntry])
  const counts = useMemo(() => { const c = { core: 0, pool: 0, excluded: 0 }; rows.forEach((r) => { c[r.e.status]++ }); return c }, [rows])
  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase()
    return rows.filter(({ p, e, changed }) =>
      (statusF === 'all' || e.status === statusF) && (seriesF === 'all' || (e.series ?? p.series) === seriesF) && (!changedOnly || changed) &&
      (!needle || p.slug.toLowerCase().includes(needle) || p.title.he.toLowerCase().includes(needle) || p.title.en.toLowerCase().includes(needle)))
  }, [rows, q, statusF, seriesF, changedOnly])
  const changedCount = rows.filter((r) => r.changed).length

  function setStatus(slugsIn: string[], status: PhotoStatus, series?: string) {
    const slugs = status === 'core' ? slugsIn : slugsIn.filter((s) => !locked.includes(s))   // the locked home photo always stays in the gallery
    if (!slugs.length) return
    const next = { ...edits }
    for (const s of slugs) next[s] = status === 'core' ? { status, series: series ?? eff(s).series ?? catalog?.series[0]?.slug ?? '' } : { status }
    change(next)
  }
  function undo(slugs: string[]) { const next = { ...edits }; slugs.forEach((s) => delete next[s]); change(next) }
  function toGallery(slugs: string[]) {
    const known = slugs.map((s) => base.get(s)?.series ?? eff(s).series).find(Boolean) ?? catalog?.series[0]?.slug ?? ''
    setPick({ slugs, series: known })
  }
  async function doPublish() {
    if (!window.confirm(t.confirmPublish)) return
    setPublishing(true)
    try { if (saveState !== 'saved') await save(); const r = await publishSite(); toast('success', `${t.published}${r.deploymentId ? ` (${r.deploymentId})` : ''}`); setPublished(await getPublished()) }
    catch (e) { toast('error', (e as Error).message.replace(/^\d+\s/, '')) } finally { setPublishing(false) }
  }
  const toggle = (slug: string) => setSel((s) => { const n = new Set(s); n.has(slug) ? n.delete(slug) : n.add(slug); return n })

  const btn = 'flex items-center gap-1 h-7 max-sm:h-11 px-2.5 rounded-md border border-white/10 text-[11px] text-white/70 hover:text-white hover:border-white/25 disabled:opacity-40'
  if (loading) return <div className="flex items-center gap-2 text-sm text-white/55"><Loader2 size={14} className="animate-spin" />…</div>
  return (
    <div dir={lang === 'he' ? 'rtl' : 'ltr'} className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <p className="text-xs text-white/55 max-w-2xl">{t.intro}</p>
        <div className="ms-auto flex items-center gap-2">
          <span className={cn('text-[11px]', saveState === 'dirty' ? 'text-amber-300' : 'text-white/45')}>
            {saveState === 'saving' ? t.saving : saveState === 'dirty' ? t.dirty : <><Check size={11} className="inline" /> {t.saved}</>}
          </span>
          <button className={btn} onClick={() => void save()} disabled={saveState === 'saved'}><Save size={12} />{t.save}</button>
          <button className="flex items-center gap-1 h-7 max-sm:h-11 px-3 rounded-md bg-primary text-primary-foreground text-[11px] font-semibold disabled:opacity-40" onClick={() => void doPublish()} disabled={publishing}>
            {publishing ? <Loader2 size={12} className="animate-spin" /> : <Rocket size={12} />}{publishing ? t.publishing : t.publish}
          </button>
          <button className={btn} onClick={() => void load()}><RefreshCw size={12} />{t.refresh}</button>
          <button className={btn} onClick={() => setLang(lang === 'he' ? 'en' : 'he')}>{t.lang}</button>
        </div>
      </div>

      <div className="flex gap-2" role="tablist">
        {([['photos', t.tabPhotos, null], ['featured', t.tabFeatured, <Star key="s" size={12} />]] as const).map(([k, label, icon]) => (
          <button key={k} role="tab" aria-selected={view === k} onClick={() => setView(k)} className={cn('flex items-center gap-1.5 px-3 h-8 max-sm:h-11 rounded-lg border text-xs', view === k ? 'border-primary text-primary bg-primary/10' : 'border-white/10 text-white/60 hover:text-white')}>{icon}{label}</button>
        ))}
      </div>

      {view === 'featured' ? (
        <FeaturedPanel lang={lang} catalog={catalog} eff={eff} featured={featured} history={history} busy={featBusy || publishing} onApply={applyFeatured} onPublish={publishNow} />
      ) : !catalog ? <div className="rounded-xl border border-border bg-card p-5 text-sm text-white/65">{t.noCatalog}</div> : <>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          {([['all', t.all, rows.length], ['core', t.gallery, counts.core], ['pool', t.pool, counts.pool], ['excluded', t.removed, counts.excluded]] as const).map(([k, label, n]) => (
            <button key={k} onClick={() => setStatusF(k)} className={cn('px-3 h-8 max-sm:h-11 rounded-lg border text-xs', statusF === k ? 'border-primary text-primary bg-primary/10' : 'border-white/10 text-white/60 hover:text-white')}>{label} <b className="tabular-nums">{n}</b></button>
          ))}
          <select value={seriesF} onChange={(e) => setSeriesF(e.target.value)} className="h-8 max-sm:h-11 rounded-lg bg-card border border-white/10 px-2 text-xs text-white">
            <option value="all">{t.series}: {t.all}</option>{catalog.series.map((s) => <option key={s.slug} value={s.slug}>{s.name[lang]}</option>)}
          </select>
          <label className="flex items-center gap-1.5 text-white/65 min-h-6 max-sm:min-h-11"><input type="checkbox" className="h-6 w-6" checked={changedOnly} onChange={(e) => setChangedOnly(e.target.checked)} />{t.changed} <b className="tabular-nums">{changedCount}</b></label>
          <div className="relative ms-auto"><Search size={12} className="absolute top-2.5 start-2.5 text-white/40" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t.search} className="h-8 max-sm:h-11 w-56 ps-7 pe-2 rounded-lg bg-card border border-white/10 text-xs text-white placeholder:text-white/35" /></div>
        </div>

        {sel.size > 0 && (
          <div className="sticky top-0 z-10 flex flex-wrap items-center gap-2 rounded-xl border border-primary/40 bg-card/95 backdrop-blur px-3 py-2 text-xs">
            <b>{sel.size}</b> {t.selected}
            <button className={btn} onClick={() => toGallery([...sel])}>{t.toGallery}</button>
            <button className={btn} onClick={() => { setStatus([...sel], 'pool'); setSel(new Set()) }}>{t.toPool}</button>
            <button className={btn} onClick={() => { setStatus([...sel], 'excluded'); setSel(new Set()) }}>{t.remove}</button>
            <button className={btn} onClick={() => { undo([...sel]); setSel(new Set()) }}><Undo2 size={12} />{t.undo}</button>
            <button className={btn} onClick={() => setSel(new Set())}>{t.clear}</button>
            <button className={btn} onClick={() => setSel(new Set(shown.map((r) => r.p.slug)))}>{t.all} ({shown.length})</button>
          </div>
        )}

        {locked.length > 0 && <p className="flex items-center gap-1.5 rounded-lg border border-amber-400/30 bg-amber-400/5 px-3 py-2 text-[11px] text-amber-200"><Lock size={12} className="shrink-0" />{t.lockedNote.replace('{slugs}', locked.join(', '))}</p>}
        <p className="text-[11px] text-white/40">{t.showing} {shown.length} {t.of} {rows.length}</p>
        {shown.length === 0 ? <div className="text-sm text-white/45 py-8 text-center">{t.none}</div> : (
          <div className="grid gap-3" style={{ gridTemplateColumns: 'repeat(auto-fill,minmax(190px,1fr))' }}>
            {shown.map(({ p, e, changed }) => (
              <div key={p.slug} className={cn('rounded-xl border bg-card overflow-hidden flex flex-col', sel.has(p.slug) ? 'border-primary' : 'border-border', changed && 'ring-1 ring-amber-400/40')}>
                <div className="relative aspect-[3/2] bg-black/40">
                  {p.thumb ? <img src={p.thumb} alt="" loading="lazy" className="w-full h-full object-cover" /> : null}
                  <label className="absolute top-1 start-1 bg-black/60 rounded p-2.5 flex items-center justify-center"><input type="checkbox" className="h-6 w-6 cursor-pointer" checked={sel.has(p.slug)} onChange={() => toggle(p.slug)} /></label>
                  <span className={cn('absolute top-1.5 end-1.5 rounded px-1.5 py-0.5 text-[10px] font-semibold', BADGE[e.status])}>{e.status === 'core' ? t.gallery : e.status === 'pool' ? t.pool : t.removed}</span>
                </div>
                <div className="p-2.5 flex flex-col gap-1.5 text-[11px]">
                  <div className="text-white text-xs leading-tight">{p.title[lang]}</div>
                  <div className="text-white/40 font-mono flex items-center gap-1" dir="ltr">{p.slug}{locked.includes(p.slug) && <Lock size={11} className="text-amber-300" aria-label={t.lockedTip}><title>{t.lockedTip}</title></Lock>}</div>
                  <div className="text-white/55">{e.status === 'core' ? seriesName(e.series) : changed ? '' : ''}{changed && <span className="text-amber-300"> ● {t.changed}</span>}</div>
                  <div className="flex flex-wrap gap-1 mt-auto">
                    {e.status !== 'core' && <button className={btn} onClick={() => toGallery([p.slug])}>{t.toGallery}</button>}
                    {e.status !== 'pool' && !locked.includes(p.slug) && <button className={btn} onClick={() => setStatus([p.slug], 'pool')}>{t.toPool}</button>}
                    {e.status !== 'excluded' && !locked.includes(p.slug) && <button className={btn} onClick={() => setStatus([p.slug], 'excluded')}>{t.remove}</button>}
                    {edits[p.slug] && <button className={btn} onClick={() => undo([p.slug])}><Undo2 size={11} />{t.undo}</button>}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </>}

      {pick && catalog && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4" onClick={() => setPick(null)}>
          <div className="rounded-xl border border-border bg-card p-5 w-full max-w-sm flex flex-col gap-3" onClick={(e) => e.stopPropagation()} dir={lang === 'he' ? 'rtl' : 'ltr'}>
            <b className="text-sm text-white">{t.chooseSeries} ({pick.slugs.length})</b>
            <select value={pick.series} onChange={(e) => setPick({ ...pick, series: e.target.value })} className="h-9 max-sm:h-11 rounded-lg bg-background border border-white/10 px-2 text-sm text-white">
              {catalog.series.map((s) => <option key={s.slug} value={s.slug}>{s.name[lang]}</option>)}
            </select>
            <div className="flex gap-2 justify-end">
              <button className={btn} onClick={() => setPick(null)}>{t.clear}</button>
              <button className="h-7 max-sm:h-11 px-3 rounded-md bg-primary text-primary-foreground text-[11px] font-semibold" onClick={() => { setStatus(pick.slugs, 'core', pick.series); setPick(null); setSel(new Set()) }}>{t.apply}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
