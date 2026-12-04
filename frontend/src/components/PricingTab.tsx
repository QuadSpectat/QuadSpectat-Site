import { useCallback, useEffect, useRef, useState } from 'react'
import { Upload, Trash2, ExternalLink, Download, Eye, Loader2, RefreshCw, X } from 'lucide-react'
import { listPricing, readPricingText, readPricingBlob, putPricing, deletePricing, type PricingFile } from '@/lib/adminData'

type Toast = (type: 'success' | 'error' | 'info', message: string) => void
type Lang = 'he' | 'en'

const T = {
  he: {
    title: 'מחירון פרטי', intro: 'הקבצים נשמרים על השרת ונפתחים רק למנהל מחובר. דפי HTML נפתחים בחלון מבודד (הם לא יכולים לקרוא את ההתחברות).',
    empty: 'אין קבצים עדיין. העלו את הקבצים מתיקיית ה-pricing.', name: 'קובץ', size: 'גודל', updated: 'עודכן', open: 'פתיחה', tab: 'בלשונית חדשה', download: 'הורדה', del: 'מחיקה',
    upload: 'העלאה / החלפת קובץ', pick: 'בחירת קובץ…', allowed: 'html, csv, json, md · עד 8MB · אותיות, ספרות ו- _ . -', uploaded: 'הועלה', deleted: 'נמחק', failed: 'הפעולה נכשלה',
    confirmDel: 'למחוק את הקובץ מהשרת?', close: 'סגירה', refresh: 'רענון', lang: 'English', sandbox: 'חלון מבודד: ללא גישה להתחברות. לחיצה על “בלשונית חדשה” פותחת אותו בעמוד נפרד.',
  },
  en: {
    title: 'Private pricing', intro: 'Files are stored on the server and open only for a logged-in admin. HTML pages open in an isolated frame (they cannot read your login).',
    empty: 'No files yet. Upload the files from your pricing folder.', name: 'File', size: 'Size', updated: 'Updated', open: 'Open', tab: 'New tab', download: 'Download', del: 'Delete',
    upload: 'Upload / replace file', pick: 'Choose file…', allowed: 'html, csv, json, md · up to 8 MB · letters, digits and _ . -', uploaded: 'Uploaded', deleted: 'Deleted', failed: 'Action failed',
    confirmDel: 'Delete this file from the server?', close: 'Close', refresh: 'Refresh', lang: 'עברית', sandbox: 'Isolated frame: no access to your login. "New tab" opens it on its own page.',
  },
} as const

const NAME_RE = /^[A-Za-z0-9_.-]{1,60}$/
const EXT_RE = /\.(html|csv|json|md)$/i
const fmtBytes = (n: number) => (n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(1)} MB`)

/** A wrapper page whose only content is a sandboxed frame (opaque origin: the private page cannot read the admin token). */
function wrapperHtml(inner: string, title: string): string {
  const esc = inner.replace(/&/g, '&amp;').replace(/"/g, '&quot;')
  return `<!doctype html><meta charset="utf-8"><meta name="robots" content="noindex"><title>${title.replace(/[<&]/g, '')}</title><style>html,body{margin:0;height:100%}iframe{border:0;width:100%;height:100%}</style><iframe sandbox="allow-scripts allow-popups" srcdoc="${esc}"></iframe>`
}

export function PricingTab({ toast }: { toast: Toast }) {
  const [lang, setLang] = useState<Lang>('he')
  const t = T[lang]
  const [files, setFiles] = useState<PricingFile[]>([])
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [view, setView] = useState<{ name: string; html: string } | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)

  const refresh = useCallback(async () => {
    setLoading(true)
    try { setFiles(await listPricing()) } catch (e) { toast('error', `${t.failed}: ${(e as Error).message}`) } finally { setLoading(false) }
  }, [toast, t.failed])
  useEffect(() => { void refresh() }, [refresh])

  async function open(f: PricingFile) {
    setBusy(f.name)
    try { setView({ name: f.name, html: await readPricingText(f.name) }) } catch (e) { toast('error', `${t.failed}: ${(e as Error).message}`) } finally { setBusy(null) }
  }
  async function openTab(f: PricingFile) {
    setBusy(f.name)
    try {
      const html = await readPricingText(f.name)
      const url = URL.createObjectURL(new Blob([wrapperHtml(html, f.name)], { type: 'text/html' }))
      window.open(url, '_blank', 'noopener')
      setTimeout(() => URL.revokeObjectURL(url), 60_000)
    } catch (e) { toast('error', `${t.failed}: ${(e as Error).message}`) } finally { setBusy(null) }
  }
  async function download(f: PricingFile) {
    setBusy(f.name)
    try {
      const url = URL.createObjectURL(await readPricingBlob(f.name))
      const a = document.createElement('a'); a.href = url; a.download = f.name; document.body.appendChild(a); a.click(); a.remove()
      setTimeout(() => URL.revokeObjectURL(url), 10_000)
    } catch (e) { toast('error', `${t.failed}: ${(e as Error).message}`) } finally { setBusy(null) }
  }
  async function remove(f: PricingFile) {
    if (!window.confirm(`${t.confirmDel}\n${f.name}`)) return
    setBusy(f.name)
    try { await deletePricing(f.name); toast('success', `${t.deleted}: ${f.name}`); if (view?.name === f.name) setView(null); await refresh() }
    catch (e) { toast('error', `${t.failed}: ${(e as Error).message}`) } finally { setBusy(null) }
  }
  async function onPick(e: React.ChangeEvent<HTMLInputElement>) {
    const list = Array.from(e.target.files ?? []); e.target.value = ''
    for (const file of list) {
      if (!NAME_RE.test(file.name) || !EXT_RE.test(file.name) || file.name.startsWith('.')) { toast('error', `${file.name}: ${t.allowed}`); continue }
      if (file.size > 8 * 1024 * 1024) { toast('error', `${file.name}: > 8 MB`); continue }
      setBusy(file.name)
      try { await putPricing(file.name, file); toast('success', `${t.uploaded}: ${file.name} (${fmtBytes(file.size)})`) }
      catch (err) { toast('error', `${file.name}: ${(err as Error).message}`) } finally { setBusy(null) }
    }
    await refresh()
  }

  const btn = 'flex items-center gap-1 h-7 max-sm:h-11 px-2.5 rounded-md border border-white/10 text-[11px] text-white/65 hover:text-white hover:border-white/25 disabled:opacity-40'
  return (
    <div dir={lang === 'he' ? 'rtl' : 'ltr'} className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <p className="text-xs text-white/55 max-w-2xl">{t.intro}</p>
        <div className="ms-auto flex items-center gap-2">
          <button className={btn} onClick={() => void refresh()} disabled={loading}>{loading ? <Loader2 size={12} className="animate-spin" /> : <RefreshCw size={12} />}{t.refresh}</button>
          <button className={btn} onClick={() => setLang(lang === 'he' ? 'en' : 'he')}>{t.lang}</button>
        </div>
      </div>

      <div className="rounded-xl border border-border bg-card p-4 flex flex-wrap items-center gap-3">
        <button className="h-9 max-sm:h-11 px-4 rounded-lg bg-primary text-primary-foreground text-sm font-semibold flex items-center gap-2" onClick={() => fileInput.current?.click()}>
          <Upload size={14} />{t.upload}
        </button>
        <input ref={fileInput} type="file" multiple accept=".html,.csv,.json,.md" className="hidden" onChange={(e) => void onPick(e)} />
        <span className="text-[11px] text-white/45">{t.allowed}</span>
      </div>

      <div className="rounded-xl border border-border bg-card overflow-x-auto">
        <table className="w-full text-xs">
          <thead><tr className="border-b border-border text-white/55">
            <th className="px-4 py-2.5 text-start font-medium">{t.name}</th><th className="px-4 py-2.5 text-start font-medium">{t.size}</th>
            <th className="px-4 py-2.5 text-start font-medium">{t.updated}</th><th className="px-4 py-2.5" />
          </tr></thead>
          <tbody>
            {files.length === 0 && <tr><td colSpan={4} className="px-4 py-6 text-center text-white/45">{loading ? '…' : t.empty}</td></tr>}
            {files.map((f) => (
              <tr key={f.name} className="border-b border-border/50 last:border-0">
                <td className="px-4 py-2.5 font-mono text-[12px] text-white" dir="ltr">{f.name}</td>
                <td className="px-4 py-2.5 text-white/55 tabular-nums">{fmtBytes(f.bytes)}</td>
                <td className="px-4 py-2.5 text-white/55 tabular-nums">{new Date(f.updated).toLocaleString()}</td>
                <td className="px-4 py-2.5"><div className="flex flex-wrap gap-1.5 justify-end">
                  {/\.html$/i.test(f.name) && <>
                    <button className={btn} disabled={busy === f.name} onClick={() => void open(f)}><Eye size={12} />{t.open}</button>
                    <button className={btn} disabled={busy === f.name} onClick={() => void openTab(f)}><ExternalLink size={12} />{t.tab}</button>
                  </>}
                  <button className={btn} disabled={busy === f.name} onClick={() => void download(f)}><Download size={12} />{t.download}</button>
                  <button className={btn + ' hover:!text-red-400'} disabled={busy === f.name} onClick={() => void remove(f)}><Trash2 size={12} />{t.del}</button>
                </div></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {view && (
        <div className="rounded-xl border border-border bg-white overflow-hidden">
          <div className="flex items-center gap-2 px-3 py-2 bg-card text-white text-xs border-b border-border">
            <span className="font-mono" dir="ltr">{view.name}</span><span className="text-white/40">{t.sandbox}</span>
            <button className={btn + ' ms-auto'} onClick={() => setView(null)}><X size={12} />{t.close}</button>
          </div>
          <iframe title={view.name} sandbox="allow-scripts allow-popups" srcDoc={view.html} className="w-full bg-white" style={{ height: '78vh', border: 0 }} />
        </div>
      )}
    </div>
  )
}
