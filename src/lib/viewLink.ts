import type { Focus } from '../engine/Engine'
import { DEFAULT_FILTERS } from './rows'
import type { Filters, Scope } from './types'

export interface SavedPreset {
  id: string
  name: string
  scope: Scope
  f: Partial<Filters>
  focus: Focus | null
}

function presetsKey(email: string): string {
  return `garnet-presets-v1-${email || 'anon'}`
}

export function readPresets(email: string): SavedPreset[] {
  try {
    const raw = JSON.parse(localStorage.getItem(presetsKey(email)) || '[]')
    return Array.isArray(raw) ? raw.filter((x) => x && typeof x.id === 'string' && typeof x.name === 'string') : []
  } catch {
    return []
  }
}

export function writePresets(email: string, list: SavedPreset[]): void {
  try {
    localStorage.setItem(presetsKey(email), JSON.stringify(list))
  } catch {
    /* storage blocked */
  }
}

export function compactFilters(f: Filters): Partial<Filters> {
  const out: Partial<Filters> = {}
  if (f.world !== DEFAULT_FILTERS.world) out.world = f.world
  if (f.tags.length) out.tags = [...f.tags]
  if (f.cats?.length) out.cats = [...f.cats]
  if (f.type !== DEFAULT_FILTERS.type) out.type = f.type
  if (f.only !== DEFAULT_FILTERS.only) out.only = f.only
  if (f.pub !== DEFAULT_FILTERS.pub) out.pub = f.pub
  if (f.year !== DEFAULT_FILTERS.year) out.year = f.year
  if (f.since !== DEFAULT_FILTERS.since) out.since = f.since
  if (f.createdBy && f.createdBy !== DEFAULT_FILTERS.createdBy) out.createdBy = f.createdBy
  if (f.dateFrom) out.dateFrom = f.dateFrom
  if (f.dateTo) out.dateTo = f.dateTo
  if (f.updFrom) out.updFrom = f.updFrom
  if (f.updTo) out.updTo = f.updTo
  if (f.graph) out.graph = f.graph
  return out
}

export function readViewFromUrl(search = typeof window !== 'undefined' ? window.location.search : ''): {
  f: Partial<Filters>
  scope?: Scope
  focus: Focus | null
} | null {
  if (!search || search === '?') return null
  const p = new URLSearchParams(search)
  const keys = ['world', 'tags', 'cats', 'type', 'only', 'pub', 'year', 'since', 'by', 'df', 'dt', 'uf', 'ut', 'graph', 'scope', 'focus']
  if (!keys.some((k) => p.has(k))) return null
  const f: Partial<Filters> = {}
  if (p.has('world')) f.world = p.get('world') || '*'
  if (p.has('tags')) {
    const raw = (p.get('tags') || '').split(',').map((s) => s.trim()).filter(Boolean)
    if (raw.length) f.tags = raw
  }
  if (p.has('cats')) {
    const raw = (p.get('cats') || '').split(',').map((s) => s.trim()).filter(Boolean)
    if (raw.length) f.cats = raw
  }
  if (p.has('type')) f.type = p.get('type') || '*'
  if (p.has('only')) f.only = p.get('only') !== '0'
  if (p.has('pub')) f.pub = p.get('pub') || '*'
  if (p.has('year')) f.year = p.get('year') || '*'
  if (p.has('since')) f.since = p.get('since') || '*'
  if (p.has('by')) f.createdBy = (p.get('by') || '*').trim().toLowerCase() || '*'
  if (p.has('df')) f.dateFrom = p.get('df') || ''
  if (p.has('dt')) f.dateTo = p.get('dt') || ''
  if (p.has('uf')) f.updFrom = p.get('uf') || ''
  if (p.has('ut')) f.updTo = p.get('ut') || ''
  if (p.has('graph')) f.graph = p.get('graph') || ''
  const sc = p.get('scope')
  const scope: Scope | undefined = sc === 'mine' || sc === 'all' ? sc : undefined
  let focus: Focus | null = null
  if (p.has('focus')) {
    const parts = (p.get('focus') || '').split(',')
    if (parts.length === 4) {
      const fx = +parts[1]
      const fy = +parts[2]
      const z = +parts[3]
      if (Number.isFinite(fx) && Number.isFinite(fy) && Number.isFinite(z) && z > 0) {
        focus = { id: parts[0], fx, fy, z }
      }
    }
  }
  return { f, scope, focus }
}

export function buildShareUrl(scope: Scope, f: Filters, focus: Focus | null): string {
  const p = new URLSearchParams()
  if (scope !== 'mine') p.set('scope', scope)
  if (f.world !== DEFAULT_FILTERS.world) p.set('world', f.world)
  if (f.tags.length) p.set('tags', f.tags.join(','))
  if (f.cats?.length) p.set('cats', f.cats.join(','))
  if (f.type !== DEFAULT_FILTERS.type) p.set('type', f.type)
  if (f.only !== DEFAULT_FILTERS.only) p.set('only', f.only ? '1' : '0')
  if (f.pub !== DEFAULT_FILTERS.pub) p.set('pub', f.pub)
  if (f.year !== DEFAULT_FILTERS.year) p.set('year', f.year)
  if (f.since !== DEFAULT_FILTERS.since) p.set('since', f.since)
  if (f.createdBy && f.createdBy !== DEFAULT_FILTERS.createdBy) p.set('by', f.createdBy)
  if (f.dateFrom) p.set('df', f.dateFrom)
  if (f.dateTo) p.set('dt', f.dateTo)
  if (f.updFrom) p.set('uf', f.updFrom)
  if (f.updTo) p.set('ut', f.updTo)
  if (f.graph) p.set('graph', f.graph)
  if (focus && Number.isFinite(focus.z) && focus.z > 0) {
    p.set('focus', `${focus.id || ''},${focus.fx.toFixed(3)},${focus.fy.toFixed(3)},${focus.z.toFixed(2)}`)
  }
  const base = window.location.origin + window.location.pathname
  const qs = p.toString()
  return qs ? `${base}?${qs}` : base
}
