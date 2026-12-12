import { normTag } from './rows'
import type { KgNode, Row } from './types'

// Per-World Node Outlook rules: how graphs (on the map) and inner nodes (zoomed in) look before
// you click them. Distinct from viewRules.ts, which controls how a clicked node presents its content.
//
// Each World may hold one Vegvisr graph tagged #GARNET-OUTLOOK. When a World has none (or in the
// "All Worlds" view), Garnet falls back to the vegr.ai World's #GARNET-OUTLOOK graph (or a
// platform-shared one without a World) — never to another client World. One node in that graph =
// one rule. Both Garnet's Rules panel and any MCP agent can read and edit the exact same nodes.

export const OUTLOOK_TAG = 'GARNET-OUTLOOK'
export const FALLBACK_OUTLOOK_WORLD = 'vegr.ai'

export type RuleScope = 'graph' | 'node'
export type RingStyle = 'none' | 'solid' | 'dashed'
export type NodeShape = 'circle' | 'square' | 'diamond' | 'triangle' | 'oval' | 'star' | 'hexagon'

export type MatchField = 'status' | 'has' | 'type' | 'tag' | 'world' | 'shared' | 'title' | 'label'

export interface MatchClause {
  field: MatchField
  op: '=' | '!=' | '~'
  value: string
}

export interface OutlookRule {
  id: string
  name: string
  scope: RuleScope
  enabled: boolean
  builtin?: boolean
  matchRaw: string
  clauses: MatchClause[]
  ringColor: string
  ringStyle: RingStyle
  ringWidth: number
  fillColor: string
  shape: NodeShape
  legend: string
}

export interface VisualRing {
  color: string
  style: 'solid' | 'dashed'
  width: number
}

export interface ResolvedVisual {
  rings: VisualRing[]
  shape: NodeShape
  fill: string | null
}

export interface GraphMatchInput {
  title: string
  status: string
  tags: string[]
  live: string
  types: string[]
  world: string
  image: string
  header: string
  seoSlug?: string
  sharedVia?: string
  sharedWith?: { world: string; mode: 'read' | 'write' }[]
  virtual?: unknown
}

export interface NodeMatchInput {
  label: string
  type: string
  status: string | null
}

const VALID_FIELDS = new Set<MatchField>(['status', 'has', 'type', 'tag', 'world', 'shared', 'title', 'label'])

export function parseMatch(raw: string): MatchClause[] {
  const out: MatchClause[] = []
  for (const part of raw.split(',')) {
    const s = part.trim()
    if (!s) continue
    const m = /^([a-zA-Z]+)\s*(!=|=|~|:)\s*(.+)$/.exec(s)
    if (!m) continue
    const field = m[1].toLowerCase() as MatchField
    if (!VALID_FIELDS.has(field)) continue
    const op: MatchClause['op'] = m[2] === ':' ? '=' : (m[2] as MatchClause['op'])
    const value = m[3].trim()
    if (value) out.push({ field, op, value })
  }
  return out
}

export const BUILTIN_OUTLOOK_RULES: OutlookRule[] = [
  {
    id: 'builtin:seo',
    name: 'Published SEO',
    scope: 'graph',
    enabled: true,
    builtin: true,
    matchRaw: 'status=published, has=seoSlug',
    clauses: parseMatch('status=published, has=seoSlug'),
    ringColor: '#2dd4bf',
    ringStyle: 'solid',
    ringWidth: 1.8,
    fillColor: '',
    shape: 'circle',
    legend: 'Shareable SEO page',
  },
  {
    id: 'builtin:flow',
    name: 'Flow graph',
    scope: 'graph',
    enabled: true,
    builtin: true,
    matchRaw: 'type=flow',
    clauses: parseMatch('type=flow'),
    ringColor: '#3b82f6',
    ringStyle: 'solid',
    ringWidth: 1.8,
    fillColor: '',
    shape: 'circle',
    legend: 'VEGR Flow automation',
  },
]

function readLine(info: string, key: string): string {
  const m = new RegExp(`^\\s*${key}\\s*:\\s*(.+?)\\s*$`, 'im').exec(info)
  return m ? m[1].trim() : ''
}

function parseRing(raw: string): { color: string; style: RingStyle; width: number } {
  if (!raw || /^none$/i.test(raw)) return { color: '', style: 'none', width: 1.8 }
  const parts = raw.split(/\s+/).filter(Boolean)
  let color = ''
  let style: RingStyle = 'solid'
  let width = 1.8
  for (const p of parts) {
    const lo = p.toLowerCase()
    if (lo === 'solid' || lo === 'dashed' || lo === 'none') style = lo
    else if (/^\d+(\.\d+)?$/.test(p)) width = Math.max(0.8, Math.min(5, Number(p)))
    else if (!color) color = p
  }
  if (!color) return { color: '', style: 'none', width }
  return { color, style, width }
}

const SHAPES = new Set<NodeShape>(['circle', 'square', 'diamond', 'triangle', 'oval', 'star', 'hexagon'])
function parseShape(raw: string): NodeShape {
  const lo = raw.toLowerCase() as NodeShape
  return SHAPES.has(lo) ? lo : 'circle'
}

/**
 * Parse Outlook rules from a Vegvisr graph's nodes.
 * A node is a rule when its `info` contains a `Match:` line; explanatory nodes are ignored.
 */
export function readOutlookRules(nodes: KgNode[]): OutlookRule[] {
  const out: OutlookRule[] = []
  for (const n of nodes) {
    const info = n.info || ''
    const matchRaw = readLine(info, 'Match')
    if (!matchRaw) continue
    const clauses = parseMatch(matchRaw)
    if (!clauses.length) continue
    const scopeRaw = readLine(info, 'Scope').toLowerCase()
    const scope: RuleScope = scopeRaw === 'node' ? 'node' : 'graph'
    const ring = parseRing(readLine(info, 'Ring'))
    const fillColor = readLine(info, 'Fill')
    const shape = parseShape(readLine(info, 'Shape'))
    const legend = readLine(info, 'Legend')
    const enabledRaw = readLine(info, 'Enabled').toLowerCase()
    const enabled = enabledRaw !== 'false' && enabledRaw !== 'no' && enabledRaw !== '0'
    out.push({
      id: n.id,
      name: (n.label || '').trim() || 'Untitled rule',
      scope,
      enabled,
      matchRaw,
      clauses,
      ringColor: ring.color,
      ringStyle: ring.style,
      ringWidth: ring.width,
      fillColor,
      shape,
      legend,
    })
  }
  return out
}

/** Serialize an OutlookRule into human- and MCP-readable node `info` text. */
export function formatOutlookRule(r: OutlookRule): string {
  const lines = [
    `Scope: ${r.scope}`,
    `Match: ${r.matchRaw.trim()}`,
    `Ring: ${r.ringStyle === 'none' || !r.ringColor ? 'none' : `${r.ringColor} ${r.ringStyle} ${r.ringWidth}`}`,
    `Shape: ${r.shape}`,
  ]
  if (r.fillColor.trim()) lines.push(`Fill: ${r.fillColor.trim()}`)
  if (r.legend.trim()) lines.push(`Legend: ${r.legend.trim()}`)
  if (!r.enabled) lines.push('Enabled: false')
  return lines.join('\n')
}

/**
 * Combine built-in defaults with a World's custom rules.
 * A custom rule with the same name (case-insensitive) overrides or disables the built-in one.
 */
export function mergeOutlookRules(custom: OutlookRule[]): OutlookRule[] {
  const byName = new Map<string, OutlookRule>()
  for (const r of custom) byName.set(r.name.trim().toLowerCase(), r)
  const merged: OutlookRule[] = []
  for (const b of BUILTIN_OUTLOOK_RULES) {
    const key = b.name.trim().toLowerCase()
    if (!byName.has(key)) merged.push(b)
  }
  for (const r of custom) merged.push(r)
  return merged
}

/** Find the #GARNET-OUTLOOK rules graph for the active World, falling back only to vegr.ai or platform-shared. */
export function findOutlookGraph(rows: Row[], world: string): Row | null {
  const want = normTag(OUTLOOK_TAG)
  const candidates = rows.filter((r) => !r.virtual && r.tags.some((t) => normTag(t) === want))
  if (!candidates.length) return null
  if (world && world !== '*' && world !== '__shared__') {
    const exact = candidates.find((r) => r.world === world)
    if (exact) return exact
  }
  return (
    candidates.find((r) => r.world === FALLBACK_OUTLOOK_WORLD) ||
    candidates.find((r) => !r.world) ||
    null
  )
}

function cmpText(actual: string, op: MatchClause['op'], want: string): boolean {
  const a = actual.toLowerCase()
  const w = want.toLowerCase()
  if (op === '~') return a.includes(w)
  if (op === '!=') return a !== w
  return a === w
}

function evalGraphClause(c: MatchClause, d: GraphMatchInput): boolean {
  switch (c.field) {
    case 'status':
      return cmpText(d.status || '', c.op, c.value)
    case 'world':
      return cmpText(d.world || '', c.op, c.value)
    case 'title':
    case 'label':
      return cmpText(d.title || '', c.op, c.value)
    case 'type': {
      const want = c.value.toLowerCase()
      const has = d.types.some((t) => (c.op === '~' ? t.toLowerCase().includes(want) : t.toLowerCase() === want))
      return c.op === '!=' ? !has : has
    }
    case 'tag': {
      const want = normTag(c.value)
      const has = d.tags.some((t) => (c.op === '~' ? normTag(t).includes(want) : normTag(t) === want))
      return c.op === '!=' ? !has : has
    }
    case 'shared': {
      const v = c.value.toLowerCase()
      const matched =
        v === 'in'
          ? Boolean(d.sharedVia)
          : v === 'out'
            ? Boolean(d.sharedWith?.length)
            : Boolean(d.sharedVia || d.sharedWith?.length)
      return c.op === '!=' ? !matched : matched
    }
    case 'has': {
      const v = c.value.toLowerCase()
      let present = false
      if (v === 'seoslug' || v === 'seo') present = Boolean(d.seoSlug)
      else if (v === 'image') present = Boolean(d.image)
      else if (v === 'header') present = Boolean(d.header)
      else if (v === 'live') present = Boolean(d.live)
      else if (v === 'shared') present = Boolean(d.sharedVia || d.sharedWith?.length)
      return c.op === '!=' ? !present : present
    }
  }
}

export function matchesGraph(rule: OutlookRule, d: GraphMatchInput): boolean {
  if (!rule.enabled || rule.scope !== 'graph' || !rule.clauses.length || d.virtual) return false
  return rule.clauses.every((c) => evalGraphClause(c, d))
}

function evalNodeClause(c: MatchClause, d: NodeMatchInput): boolean {
  switch (c.field) {
    case 'type':
      return cmpText(d.type || '', c.op, c.value)
    case 'status':
      return cmpText(d.status || '', c.op, c.value)
    case 'label':
    case 'title':
      return cmpText(d.label || '', c.op, c.value)
    default:
      return false
  }
}

export function matchesNode(rule: OutlookRule, d: NodeMatchInput): boolean {
  if (!rule.enabled || rule.scope !== 'node' || !rule.clauses.length) return false
  return rule.clauses.every((c) => evalNodeClause(c, d))
}

export function resolveGraphVisual(rules: OutlookRule[], d: GraphMatchInput): ResolvedVisual {
  const rings: VisualRing[] = []
  let shape: NodeShape = 'circle'
  let fill: string | null = null
  for (const r of rules) {
    if (!matchesGraph(r, d)) continue
    if (r.ringStyle !== 'none' && r.ringColor) {
      rings.push({ color: r.ringColor, style: r.ringStyle, width: r.ringWidth })
    }
    if (shape === 'circle' && r.shape !== 'circle') shape = r.shape
    if (!fill && r.fillColor) fill = r.fillColor
  }
  return { rings, shape, fill }
}

export function resolveNodeVisual(rules: OutlookRule[], d: NodeMatchInput): ResolvedVisual {
  const rings: VisualRing[] = []
  let shape: NodeShape = 'circle'
  let fill: string | null = null
  for (const r of rules) {
    if (!matchesNode(r, d)) continue
    if (r.ringStyle !== 'none' && r.ringColor) {
      rings.push({ color: r.ringColor, style: r.ringStyle, width: r.ringWidth })
    }
    if (shape === 'circle' && r.shape !== 'circle') shape = r.shape
    if (!fill && r.fillColor) fill = r.fillColor
  }
  return { rings, shape, fill }
}
