/** Admin-only data calls: private pricing files and photo curation (all need the admin JWT stored by the admin page). */
import { getAuthHeader } from '@/lib/api'

const BASE = (import.meta.env.VITE_API_URL as string | undefined) ?? '/api'

async function call(path: string, init?: RequestInit): Promise<Response> {
  const res = await fetch(`${BASE}${path}`, { ...init, headers: { ...getAuthHeader(), ...(init?.headers as Record<string, string> | undefined) } })
  if (!res.ok) {
    let msg = res.statusText
    try { const j = await res.clone().json(); if (j?.error) msg = j.error } catch { /* keep statusText */ }
    throw new Error(`${res.status} ${msg}`)
  }
  return res
}

export interface PricingFile { name: string; bytes: number; sha256: string; updated: string }
export const listPricing = async (): Promise<PricingFile[]> => (await (await call('/pricing')).json()).files
export const readPricingText = async (name: string): Promise<string> => (await call(`/pricing/file/${encodeURIComponent(name)}`)).text()
export const readPricingBlob = async (name: string): Promise<Blob> => (await call(`/pricing/file/${encodeURIComponent(name)}`)).blob()
export const putPricing = async (name: string, data: Blob): Promise<PricingFile> =>
  (await call(`/pricing/file/${encodeURIComponent(name)}`, { method: 'PUT', body: data, headers: { 'Content-Type': 'application/octet-stream' } })).json()
export const deletePricing = async (name: string): Promise<void> => { await call(`/pricing/file/${encodeURIComponent(name)}`, { method: 'DELETE' }) }

export type PhotoStatus = 'core' | 'pool' | 'excluded'
export interface CurationEntry { status: PhotoStatus; series?: string; order?: number }
export interface Featured { slug: string; since: string; note: { he: string; en: string } }
export interface FeaturedHistoryItem { slug: string; since: string; until: string }
export interface Curation { version: 1; updated: string | null; photos: Record<string, CurationEntry>; featured?: Featured; featuredHistory?: FeaturedHistoryItem[]; /** slugs the website needs in the gallery (the home hero): cannot go to the pool or be removed */ locked?: string[] }
/** Body of PUT /curation: `featured` absent = keep the stored one, null = clear it, object = set it. The history is written by the server only. */
export interface CurationPut { version: 1; updated: null; photos: Record<string, CurationEntry>; featured?: Featured | null }
export interface Catalog {
  generated?: string
  series: { slug: string; name: { he: string; en: string } }[]
  photos: { slug: string; title: { he: string; en: string }; series?: string; status: PhotoStatus; thumb?: string; year?: number; orientation?: string; width?: number; height?: number; flags?: string[]; people?: string }[]
}
export const getCuration = async (): Promise<Curation> => (await call('/curation')).json()
export const putCuration = async (c: CurationPut): Promise<{ ok: boolean; updated: string; featured?: Featured; featuredHistory?: FeaturedHistoryItem[] }> =>
  (await call('/curation', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(c) })).json()
export const getPublished = async (): Promise<Curation | null> => (await call('/curation/published')).json()
export const getCatalog = async (): Promise<Catalog | null> => {
  try { return await (await call('/curation/catalog')).json() } catch (e) { if (String(e).includes('404')) return null; throw e }
}
export const publishSite = async (): Promise<{ ok: boolean; deploymentId: string | null }> => (await call('/curation/publish', { method: 'POST' })).json()
