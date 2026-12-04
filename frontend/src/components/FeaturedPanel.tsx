import { useMemo, useState } from 'react'
import { Loader2, Rocket, Save, Search, Star, X, TriangleAlert } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { Catalog, CurationEntry, Featured, FeaturedHistoryItem } from '@/lib/adminData'

type Lang = 'he' | 'en'
type CatPhoto = Catalog['photos'][number]

const T = {
  he: {
    intro: 'התצלום שנפתח בו עמוד הבית: גדול, מואר לבדו על הקיר, עם התווית שלו ושורת הערה אופציונלית. באתר אין שום כיתוב כמו “תצלום השבוע”.',
    current: 'מוצג כעת', none: 'לא נבחר תצלום. עמוד הבית נפתח ישר בתערוכה של השבוע.', change: 'החלפה', clear: 'ביטול הצגה', since: 'מאז', note: 'הערה',
    pick: 'בחירת תצלום', search: 'חיפוש לפי שם או קוד…', cancel: 'ביטול', room: 'סדרה (חדר)', roomHelp: 'התצלום עדיין לא בגלריה: בחרו לאיזו סדרה הוא יצטרף. הוא יהפוך לציבורי.', inGallery: 'כבר בגלריה',
    date: 'תאריך', noteHe: 'הערה בעברית (עד 160 תווים)', noteEn: 'הערה באנגלית (עד 160 תווים)', preview: 'כך זה ייראה באתר', previewNote: 'טקסט פשוט בלבד, בלי קישורים או עיצוב.',
    save: 'שמירה', saveAndPublish: 'שמירה ופרסום', saving: 'שומר…', publishing: 'מפרסם…', confirmPublish: 'לבנות מחדש את האתר עם התצלום הזה בכניסה? (האתר עדיין מוסתר אם לא הפעלתם אותו)',
    history: 'היסטוריה', featureAgain: 'להציג שוב', from: 'מ', until: 'עד', noHistory: 'עדיין אין היסטוריה.', removed: 'התצלום הוסר מהאתר ולא ניתן להציג אותו.',
    warnPeople: 'יש בתצלום אנשים מזוהים: מתאים רק לשימוש אישי או עריכתי ברישיון. לוודא לפני שמציגים אותו בכניסה.', warnSmall: 'הרזולוציה נמוכה להצגה גדולה על מסך מלא.', needRoom: 'יש לבחור סדרה',
    noCatalog: 'עדיין לא הועלה קטלוג.', nothing: 'אין תצלומים.',
  },
  en: {
    intro: 'The photo the home page opens on: large, lit alone on the wall, with its own label and an optional one-line note. The public site never says "photo of the week" or anything like it.',
    current: 'Showing now', none: 'No photo chosen. The home page opens straight on this week\'s exhibition.', change: 'Change', clear: 'Clear', since: 'Since', note: 'Note',
    pick: 'Choose a photo', search: 'Search by title or slug…', cancel: 'Cancel', room: 'Series (room)', roomHelp: 'This photo is not in the gallery yet: choose the series it joins. It becomes public.', inGallery: 'Already in the gallery',
    date: 'Date', noteHe: 'Hebrew note (max 160 characters)', noteEn: 'English note (max 160 characters)', preview: 'How it will look on the site', previewNote: 'Plain text only, no links or formatting.',
    save: 'Save', saveAndPublish: 'Save and publish', saving: 'Saving…', publishing: 'Publishing…', confirmPublish: 'Rebuild the website with this photo at the entrance? (The site stays hidden if you have not switched it on.)',
    history: 'History', featureAgain: 'Feature again', from: 'from', until: 'until', noHistory: 'No history yet.', removed: 'This photo was removed from the site and cannot be featured.',
    warnPeople: 'This photo shows identifiable people: personal or editorial licences only. Check before putting it at the entrance.', warnSmall: 'The resolution is low for a large full-screen display.', needRoom: 'Choose a series',
    noCatalog: 'No catalog uploaded yet.', nothing: 'No photos.',
  },
} as const

const todayStr = () => new Date().toISOString().slice(0, 10)
const hasPeople = (p: CatPhoto) => !!p.people || (p.flags ?? []).some((f) => /people|face|person/i.test(f))
const isSmall = (p: CatPhoto) => !!p.width && !!p.height && Math.max(p.width, p.height) < 3000

interface Props {
  lang: Lang
  catalog: Catalog | null
  eff: (slug: string) => CurationEntry
  featured?: Featured
  history: FeaturedHistoryItem[]
  busy: boolean
  /** Apply: puts the photo in the gallery (series when needed), sets/clears featured and saves immediately. Rejects with the server message on failure. */
  onApply: (f: Featured | null, series?: string) => Promise<void>
  onPublish: () => Promise<void>
}

/** A small mimic of the public museum label: the photo lit on a dark wall, its title, room, year and the note. No "featured" wording. */
function LabelPreview({ photo, lang, seriesName, note }: { photo: CatPhoto; lang: Lang; seriesName: string; note: string }) {
  return (
    <div className="rounded-xl overflow-hidden border border-white/10" style={{ background: 'radial-gradient(ellipse at 50% 30%, #3a3225 0%, #17140f 70%)' }}>
      <div className="p-5 flex flex-col items-center gap-3">
        <div className="w-full max-w-[320px] p-1.5 bg-[#0d0c0a] shadow-[0_18px_40px_rgba(0,0,0,.6)] border border-white/10">
          {photo.thumb ? <img src={photo.thumb} alt="" className="w-full block" /> : <div className="aspect-[3/2] bg-black/40" />}
        </div>
        <div className="text-center" dir={lang === 'he' ? 'rtl' : 'ltr'}>
          <div className="text-[#f0e6d2] text-sm" style={{ fontFamily: 'serif' }}>{photo.title[lang]}</div>
          <div className="text-[11px] text-[#c9b68f] mt-0.5">{[seriesName, photo.year].filter(Boolean).join(' · ')}</div>
          {note && <div className="text-xs text-[#e6dcc6]/80 mt-2 italic max-w-[300px]">{note}</div>}
        </div>
      </div>
    </div>
  )
}

export function FeaturedPanel({ lang, catalog, eff, featured, history, busy, onApply, onPublish }: Props) {
  const t = T[lang]
  const [picking, setPicking] = useState(false)
  const [q, setQ] = useState('')
  const [slug, setSlug] = useState<string | null>(null)
  const [series, setSeries] = useState('')
  const [since, setSince] = useState(todayStr())
  const [noteHe, setNoteHe] = useState('')
  const [noteEn, setNoteEn] = useState('')
  const [err, setErr] = useState('')

  const bySlug = useMemo(() => new Map((catalog?.photos ?? []).map((p) => [p.slug, p])), [catalog])
  const seriesName = (s?: string) => catalog?.series.find((x) => x.slug === s)?.name[lang] ?? s ?? ''
  const cur = featured ? bySlug.get(featured.slug) : undefined
  const sel = slug ? bySlug.get(slug) : undefined
  const selEntry = slug ? eff(slug) : undefined
  const inGallery = selEntry?.status === 'core'
  const removed = selEntry?.status === 'excluded'
  const effSeries = inGallery ? (selEntry?.series ?? sel?.series ?? '') : series

  const list = useMemo(() => {
    const needle = q.trim().toLowerCase()
    return (catalog?.photos ?? []).filter((p) => eff(p.slug).status !== 'excluded' && (!needle || p.slug.toLowerCase().includes(needle) || p.title.he.toLowerCase().includes(needle) || p.title.en.toLowerCase().includes(needle))).slice(0, 120)
  }, [catalog, q, eff])

  function start(s: string, prefill?: { since?: string; note?: { he: string; en: string } }) {
    setSlug(s); setErr(''); setPicking(false)
    const p = bySlug.get(s); const e = eff(s)
    setSeries(e.status === 'core' ? (e.series ?? p?.series ?? '') : (p?.series ?? catalog?.series[0]?.slug ?? ''))
    setSince(prefill?.since ?? todayStr()); setNoteHe(prefill?.note?.he ?? ''); setNoteEn(prefill?.note?.en ?? '')
  }
  const cancel = () => { setSlug(null); setPicking(false); setErr('') }
  const noteOk = (n: string) => n.length <= 160 && !/[<>]/.test(n)

  async function go(publish: boolean) {
    if (!slug) return
    setErr('')
    if (!effSeries) { setErr(t.needRoom); return }
    if (!noteOk(noteHe) || !noteOk(noteEn)) { setErr(lang === 'he' ? 'ההערה: עד 160 תווים, בלי < או >' : 'Note: at most 160 characters, no < or >'); return }
    if (publish && !window.confirm(t.confirmPublish)) return
    try {
      await onApply({ slug, since, note: { he: noteHe.trim(), en: noteEn.trim() } }, effSeries)
      setSlug(null)
      if (publish) await onPublish()
    } catch (e) { setErr((e as Error).message.replace(/^\d+\s/, '')) }
  }
  async function clearIt() {
    setErr('')
    try { await onApply(null) } catch (e) { setErr((e as Error).message.replace(/^\d+\s/, '')) }
  }

  const btn = 'flex items-center gap-1 h-8 max-sm:h-11 px-3 rounded-md border border-white/10 text-xs text-white/75 hover:text-white hover:border-white/25 disabled:opacity-40'
  const primary = 'flex items-center gap-1 h-8 max-sm:h-11 px-3.5 rounded-md bg-primary text-primary-foreground text-xs font-semibold disabled:opacity-40'
  if (!catalog) return <div className="rounded-xl border border-border bg-card p-5 text-sm text-white/65">{t.noCatalog}</div>

  return (
    <div className="flex flex-col gap-5" dir={lang === 'he' ? 'rtl' : 'ltr'}>
      <p className="text-xs text-white/55 max-w-2xl">{t.intro}</p>

      <section className="rounded-xl border border-border bg-card p-4 flex flex-col gap-3">
        <div className="flex items-center gap-2 text-sm text-white"><Star size={14} className="text-primary" /><b>{t.current}</b></div>
        {featured && cur ? (
          <div className="grid gap-4 md:grid-cols-[minmax(0,360px)_1fr]">
            <LabelPreview photo={cur} lang={lang} seriesName={seriesName(eff(cur.slug).series ?? cur.series)} note={featured.note[lang]} />
            <div className="flex flex-col gap-2 text-xs text-white/70">
              <div className="text-white text-sm">{cur.title[lang]}</div>
              <div className="font-mono text-white/40" dir="ltr">{cur.slug}</div>
              <div>{t.since}: <b className="tabular-nums text-white/85" dir="ltr">{featured.since}</b></div>
              {(featured.note.he || featured.note.en) && <div>{t.note}: <span className="text-white/85">{featured.note[lang] || featured.note.he || featured.note.en}</span></div>}
              <div className="flex gap-2 mt-2">
                <button className={btn} disabled={busy} onClick={() => start(cur.slug, { since: featured.since, note: featured.note })}>{t.change}</button>
                <button className={btn} disabled={busy} onClick={() => void clearIt()}><X size={12} />{t.clear}</button>
                <button className={primary} disabled={busy} onClick={() => { if (window.confirm(t.confirmPublish)) void onPublish().catch((e) => setErr((e as Error).message.replace(/^\d+\s/, ''))) }}><Rocket size={12} />{lang === 'he' ? 'פרסום עכשיו' : 'Publish now'}</button>
              </div>
            </div>
          </div>
        ) : (
          <div className="text-sm text-white/50">{t.none}</div>
        )}
        {!slug && <div><button className={primary} disabled={busy} onClick={() => setPicking(true)}><Star size={12} />{t.pick}</button></div>}
        {err && !slug && <div className="text-xs text-red-300">{err}</div>}
      </section>

      {picking && (
        <section className="rounded-xl border border-border bg-card p-4 flex flex-col gap-3">
          <div className="flex items-center gap-2">
            <div className="relative flex-1 max-w-sm"><Search size={12} className="absolute top-3 start-2.5 text-white/40" />
              <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder={t.search} className="h-9 max-sm:h-11 w-full ps-7 pe-2 rounded-lg bg-background border border-white/10 text-xs text-white placeholder:text-white/35" /></div>
            <button className={btn} onClick={() => setPicking(false)}>{t.cancel}</button>
          </div>
          {list.length === 0 ? <div className="text-sm text-white/45">{t.nothing}</div> : (
            <div className="grid gap-2.5 max-h-[420px] overflow-auto pe-1" style={{ gridTemplateColumns: 'repeat(auto-fill,minmax(150px,1fr))' }}>
              {list.map((p) => {
                const e = eff(p.slug)
                return (
                  <button key={p.slug} onClick={() => start(p.slug)} className="text-start rounded-lg border border-border bg-background overflow-hidden hover:border-primary focus:outline-none focus:border-primary">
                    <div className="aspect-[3/2] bg-black/40">{p.thumb ? <img src={p.thumb} alt="" loading="lazy" className="w-full h-full object-cover" /> : null}</div>
                    <div className="p-2 text-[11px]"><div className="text-white leading-tight">{p.title[lang]}</div>
                      <div className="text-white/40 mt-0.5">{e.status === 'core' ? t.inGallery : (lang === 'he' ? 'מחסן' : 'Pool')}</div></div>
                  </button>
                )
              })}
            </div>
          )}
        </section>
      )}

      {sel && (
        <section className="rounded-xl border border-primary/40 bg-card p-4 flex flex-col gap-4">
          <div className="grid gap-5 md:grid-cols-[minmax(0,360px)_1fr]">
            <div className="flex flex-col gap-2">
              <div className="text-[11px] text-white/50">{t.preview}</div>
              <LabelPreview photo={sel} lang={lang} seriesName={seriesName(effSeries)} note={(lang === 'he' ? noteHe : noteEn).trim()} />
              <div className="text-[10px] text-white/35">{t.previewNote}</div>
            </div>
            <div className="flex flex-col gap-3 text-xs">
              <div className="text-white text-sm">{sel.title[lang]} <span className="font-mono text-white/40" dir="ltr">{sel.slug}</span></div>
              {removed && <div className="rounded-lg border border-red-400/40 bg-red-500/10 p-2.5 text-red-200">{t.removed}</div>}
              {hasPeople(sel) && <div className="flex gap-2 rounded-lg border border-amber-400/40 bg-amber-500/10 p-2.5 text-amber-200"><TriangleAlert size={14} className="shrink-0 mt-0.5" />{t.warnPeople}</div>}
              {isSmall(sel) && <div className="flex gap-2 rounded-lg border border-amber-400/40 bg-amber-500/10 p-2.5 text-amber-200"><TriangleAlert size={14} className="shrink-0 mt-0.5" />{t.warnSmall}</div>}
              {!inGallery && !removed && (
                <label className="flex flex-col gap-1"><span className="text-white/60">{t.room} *</span>
                  <select value={series} onChange={(e) => setSeries(e.target.value)} className="h-9 max-sm:h-11 rounded-lg bg-background border border-white/10 px-2 text-sm text-white">
                    {catalog.series.map((s) => <option key={s.slug} value={s.slug}>{s.name[lang]}</option>)}
                  </select>
                  <span className="text-white/40">{t.roomHelp}</span></label>
              )}
              <label className="flex flex-col gap-1"><span className="text-white/60">{t.date}</span>
                <input type="date" value={since} onChange={(e) => setSince(e.target.value)} className="h-9 max-sm:h-11 w-44 rounded-lg bg-background border border-white/10 px-2 text-sm text-white" dir="ltr" /></label>
              <label className="flex flex-col gap-1"><span className="text-white/60">{t.noteHe} <span className="tabular-nums text-white/35">{noteHe.length}/160</span></span>
                <input value={noteHe} onChange={(e) => setNoteHe(e.target.value)} maxLength={160} dir="rtl" className="h-9 max-sm:h-11 rounded-lg bg-background border border-white/10 px-2 text-sm text-white" /></label>
              <label className="flex flex-col gap-1"><span className="text-white/60">{t.noteEn} <span className="tabular-nums text-white/35">{noteEn.length}/160</span></span>
                <input value={noteEn} onChange={(e) => setNoteEn(e.target.value)} maxLength={160} dir="ltr" className="h-9 max-sm:h-11 rounded-lg bg-background border border-white/10 px-2 text-sm text-white" /></label>
              {err && <div className="text-red-300">{err}</div>}
              <div className="flex flex-wrap gap-2">
                <button className={btn} onClick={cancel}>{t.cancel}</button>
                <button className={btn} disabled={busy || removed} onClick={() => void go(false)}>{busy ? <Loader2 size={12} className="animate-spin" /> : <Save size={12} />}{busy ? t.saving : t.save}</button>
                <button className={primary} disabled={busy || removed} onClick={() => void go(true)}>{busy ? <Loader2 size={12} className="animate-spin" /> : <Rocket size={12} />}{busy ? t.publishing : t.saveAndPublish}</button>
              </div>
            </div>
          </div>
        </section>
      )}

      <section className="flex flex-col gap-2">
        <b className="text-sm text-white">{t.history}</b>
        {history.length === 0 ? <div className="text-xs text-white/45">{t.noHistory}</div> : (
          <div className="grid gap-2" style={{ gridTemplateColumns: 'repeat(auto-fill,minmax(230px,1fr))' }}>
            {history.map((h, i) => {
              const p = bySlug.get(h.slug)
              return (
                <div key={`${h.slug}-${h.until}-${i}`} className="rounded-lg border border-border bg-card p-2 flex gap-2 items-center">
                  <div className="w-16 h-11 shrink-0 bg-black/40 rounded overflow-hidden">{p?.thumb ? <img src={p.thumb} alt="" className="w-full h-full object-cover" /> : null}</div>
                  <div className="min-w-0 flex-1 text-[11px]"><div className="text-white truncate">{p?.title[lang] ?? h.slug}</div>
                    <div className="text-white/40 tabular-nums" dir="ltr">{h.since} → {h.until}</div></div>
                  <button className={cn(btn, 'h-7 max-sm:h-11 px-2 text-[11px]')} disabled={busy || !p} onClick={() => start(h.slug, { since: todayStr() })}>{t.featureAgain}</button>
                </div>
              )
            })}
          </div>
        )}
      </section>
    </div>
  )
}
