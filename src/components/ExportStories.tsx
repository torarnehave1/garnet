import { useEffect, useMemo, useRef, useState } from 'react'
import { createGraph, loadGraph, type CreatedGraph } from '../api/kg'
import type { Filters, KgNode, Row, User } from '../lib/types'

interface CollectedStory {
  graphId: string
  graphTitle: string
  world: string
  node: KgNode
  date: string
  timestamp: string
  keyword: string
  before: string
  after: string
  total: number
  reviewed: boolean
}

const AT_ONCE = 4

function num(v: unknown): number {
  const n = Number(v)
  return Number.isFinite(n) ? n : 0
}

function extractStory(r: Row, n: KgNode): CollectedStory {
  const m = (n.metadata || {}) as Record<string, unknown>
  const sc = ((m.scores && typeof m.scores === 'object' ? m.scores : {}) as Record<string, unknown>) || {}
  const total =
    sc.total != null
      ? num(sc.total)
      : num(sc.thoughtShift) + num(sc.calm) + num(sc.happiness) + num(sc.transfer) + num(sc.grounding)
  return {
    graphId: r.id,
    graphTitle: r.title,
    world: r.world,
    node: n,
    date: String(m.date || '').trim(),
    timestamp: String(m.timestamp || '').trim(),
    keyword: String(m.keyword || '').trim(),
    before: String(m.before || '').trim(),
    after: String(m.after || '').trim(),
    total,
    reviewed: Boolean(m.reviewed),
  }
}

function buildMarkdown(stories: CollectedStory[], title: string, filterSummary: string): string {
  const lines: string[] = [
    `# ${title}`,
    '',
    `Samlet fra Garnet (${new Date().toISOString().slice(0, 10)}) · **${stories.length} suksesshistorier**${filterSummary ? ` · Filter: ${filterSummary}` : ''}`,
    '',
  ]
  stories.forEach((s, i) => {
    const metaParts = [
      s.total > 0 ? `KPI ${s.total}/15` : '',
      s.date || '',
      s.timestamp ? `[${s.timestamp}]` : '',
      s.keyword ? `#${s.keyword}` : '',
      s.reviewed ? 'Godkjent' : 'AI-utkast',
    ].filter(Boolean)
    lines.push(`## ${i + 1}. ${s.node.label}`)
    if (metaParts.length) lines.push(`*${metaParts.join(' · ')}*`)
    lines.push('')
    if (s.before || s.after) {
      if (s.before) lines.push(`- **Før:** ${s.before}`)
      if (s.after) lines.push(`- **Etter:** ${s.after}`)
      lines.push('')
    }
    if (s.node.info) lines.push(s.node.info.trim(), '')
    lines.push(`Kilde: *${s.graphTitle}* (\`${s.graphId}\`)`, '')
    lines.push('---', '')
  })
  return lines.join('\n')
}

export function ExportStories({
  user,
  rows,
  filters,
  why,
  onClose,
}: {
  user: User
  rows: Row[]
  filters: Filters
  why: (e: unknown) => string
  onClose: () => void
}) {
  const [busy, setBusy] = useState(true)
  const [doneCount, setDoneCount] = useState(0)
  const [stories, setStories] = useState<CollectedStory[]>([])
  const [minScore, setMinScore] = useState(0)
  const [onlyReviewed, setOnlyReviewed] = useState(false)
  const [copied, setCopied] = useState(false)
  const [saving, setSaving] = useState(false)
  const [savedGraph, setSavedGraph] = useState<CreatedGraph | null>(null)
  const [err, setErr] = useState('')
  const stop = useRef(false)

  useEffect(() => {
    let alive = true
    stop.current = false
    const queue = [...rows.filter((r) => !r.virtual)]
    const found: CollectedStory[] = []
    const work = async () => {
      for (let r = queue.shift(); r; r = queue.shift()) {
        if (!alive || stop.current) return
        try {
          const g = await loadGraph(user, r.id)
          for (const n of g.nodes) {
            if (n.type === 'suksesshistorie') found.push(extractStory(r, n))
          }
        } catch {
          /* skip unreadable graph */
        }
        if (alive) setDoneCount((c) => c + 1)
      }
    }
    Promise.all(Array.from({ length: Math.min(AT_ONCE, Math.max(1, queue.length)) }, work))
      .then(() => {
        if (!alive) return
        found.sort((a, b) => b.total - a.total || b.date.localeCompare(a.date))
        setStories(found)
        setBusy(false)
      })
      .catch((e) => {
        if (!alive) return
        setErr(why(e))
        setBusy(false)
      })
    return () => {
      alive = false
      stop.current = true
    }
  }, [rows, user, why])

  const filtered = useMemo(
    () => stories.filter((s) => s.total >= minScore && (!onlyReviewed || s.reviewed)),
    [stories, minScore, onlyReviewed]
  )

  const filterSummary = useMemo(() => {
    const parts: string[] = []
    if (filters.world && filters.world !== '*') parts.push(filters.world)
    if (filters.tags.length) parts.push(filters.tags.join(' '))
    if (minScore > 0) parts.push(`KPI >= ${minScore}`)
    if (onlyReviewed) parts.push('kun godkjente')
    return parts.join(' · ')
  }, [filters, minScore, onlyReviewed])

  const defaultTitle = useMemo(() => {
    const tag = filters.tags[0] ? filters.tags[0].replace(/^#/, '') : filters.world !== '*' ? filters.world : 'Gruppesamtaler'
    return `Suksesshistorier – ${tag} (${new Date().toISOString().slice(0, 10)})`
  }, [filters])

  const markdown = useMemo(() => buildMarkdown(filtered, defaultTitle, filterSummary), [filtered, defaultTitle, filterSummary])

  async function onCopy() {
    try {
      await navigator.clipboard.writeText(markdown)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch (e) {
      setErr(why(e))
    }
  }

  function onDownload() {
    const blob = new Blob([markdown], { type: 'text/markdown;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `suksesshistorier-${new Date().toISOString().slice(0, 10)}.md`
    a.click()
    URL.revokeObjectURL(url)
  }

  async function onSaveGraph() {
    if (!filtered.length || saving) return
    setSaving(true)
    setErr('')
    try {
      const cap = filtered.slice(0, 99)
      const nodes = [
        {
          id: 'oversikt',
          label: defaultTitle,
          type: 'fulltext',
          color: '#264653',
          info:
            `# ${defaultTitle}\n\n` +
            `Samlet fra Garnet (${new Date().toISOString().slice(0, 10)}): **${cap.length}** av ${filtered.length} suksesshistorier` +
            (filterSummary ? ` (${filterSummary})` : '') +
            `, sortert etter KPI-poengsum.`,
        },
        ...cap.map((s, idx) => ({
          id: `story-${idx + 1}`,
          label: s.node.label || 'Suksesshistorie',
          type: 'suksesshistorie',
          color: '#0f6e56',
          info: s.node.info || '',
          metadata: { ...(s.node.metadata || {}), sourceGraphId: s.graphId, sourceGraphTitle: s.graphTitle },
        })),
      ]
      const edges = cap.map((_, idx) => ({ source: 'oversikt', target: `story-${idx + 1}`, label: 'suksesshistorie' }))
      const world = filters.world && filters.world !== '*' ? filters.world : undefined
      const created = await createGraph(user, {
        title: defaultTitle,
        description: `Samling av ${cap.length} suksesshistorier fra Garnet (${filterSummary || 'alle'}).`,
        metaArea: '#SUKSESSHISTORIER #RAPPORT',
        ...(world ? { world } : {}),
        nodes,
        edges,
      })
      setSavedGraph(created)
    } catch (e) {
      setErr(why(e))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="veil" role="dialog" aria-modal="true" aria-labelledby="exportTitle" onKeyDown={(e) => e.key === 'Escape' && !saving && onClose()}>
      <div className="dlgbox" style={{ width: 'min(680px, 100%)', maxHeight: '85vh', display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
          <h2 id="exportTitle" style={{ margin: 0 }}>
            Collect &amp; export stories
          </h2>
          <button type="button" className="ghost" disabled={saving} onClick={onClose}>
            ×
          </button>
        </div>

        {busy ? (
          <p className="muted">
            Reading {doneCount} of {rows.length} graphs…{' '}
            <button type="button" className="ghost" onClick={() => (stop.current = true)}>
              Stop
            </button>
          </p>
        ) : (
          <>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center', fontSize: 13 }}>
              <span>
                <b>{filtered.length}</b> of {stories.length} stories
                {filterSummary ? ` · ${filterSummary}` : ''}
              </span>
              <label>
                Min KPI{' '}
                <select value={minScore} onChange={(e) => setMinScore(Number(e.target.value))}>
                  <option value={0}>All</option>
                  <option value={8}>8+</option>
                  <option value={10}>10+</option>
                  <option value={12}>12+</option>
                  <option value={14}>14+</option>
                </select>
              </label>
              <label>
                <input type="checkbox" checked={onlyReviewed} onChange={(e) => setOnlyReviewed(e.target.checked)} /> Reviewed only
              </label>
            </div>

            <textarea
              readOnly
              value={markdown}
              aria-label="Exported stories markdown"
              style={{
                width: '100%',
                minHeight: 260,
                flex: 1,
                fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
                fontSize: 12,
                background: '#0a1220',
                color: '#e6edf7',
                border: '1px solid var(--line)',
                borderRadius: 8,
                padding: 10,
                resize: 'vertical',
              }}
            />

            {err && (
              <div className="dlgerr" role="alert">
                {err}
              </div>
            )}

            {savedGraph && (
              <p style={{ margin: 0, fontSize: 13 }}>
                Saved graph:{' '}
                <a href={savedGraph.viewerUrl} target="_blank" rel="noreferrer">
                  Open in Viewer
                </a>{' '}
                ·{' '}
                <a href={savedGraph.editorUrl} target="_blank" rel="noreferrer">
                  Open in Editor
                </a>
              </p>
            )}

            <div className="dlgact" style={{ justifyContent: 'flex-start', flexWrap: 'wrap' }}>
              <button type="button" disabled={!filtered.length} onClick={onCopy}>
                {copied ? 'Copied!' : 'Copy Markdown'}
              </button>
              <button type="button" className="ghost" disabled={!filtered.length} onClick={onDownload}>
                Download .md
              </button>
              <button type="button" className="ghost" disabled={!filtered.length || saving} onClick={onSaveGraph}>
                {saving ? 'Saving graph…' : 'Save as new Graph'}
              </button>
              <button type="button" className="ghost" style={{ marginLeft: 'auto' }} disabled={saving} onClick={onClose}>
                Close
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  )
}
