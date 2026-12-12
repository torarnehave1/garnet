import { useState } from 'react'
import { addGraphNode, createGraph, loadGraphFresh, removeGraphNode, updateGraphNode } from '../api/kg'
import {
  formatOutlookRule,
  OUTLOOK_TAG,
  parseMatch,
  type NodeShape,
  type OutlookRule,
  type RingStyle,
  type RuleScope,
} from '../lib/outlookRules'
import type { Row, User } from '../lib/types'
import { currentViewRules, RULES_GRAPH_ID } from '../lib/viewRules'

const PRESETS: { label: string; scope: RuleScope; match: string; ringColor: string; ringStyle: RingStyle; shape: NodeShape; legend: string }[] = [
  { label: 'Draft', scope: 'graph', match: 'status=private', ringColor: '#f59e0b', ringStyle: 'dashed', shape: 'circle', legend: 'Private draft' },
  { label: 'Has YouTube', scope: 'graph', match: 'type=youtube-video', ringColor: '#ef4444', ringStyle: 'solid', shape: 'circle', legend: 'Contains video' },
  { label: 'Shared', scope: 'graph', match: 'shared=any', ringColor: '#a855f7', ringStyle: 'dashed', shape: 'circle', legend: 'Shared across Worlds' },
  { label: 'Course', scope: 'graph', match: 'type=kurs-steg', ringColor: '#22c55e', ringStyle: 'solid', shape: 'square', legend: 'Course graph' },
  { label: 'Task node', scope: 'node', match: 'type=oppgave', ringColor: '#fbbf24', ringStyle: 'solid', shape: 'square', legend: 'Task inside graph' },
]

function Swatch({ rule }: { rule: Pick<OutlookRule, 'shape' | 'ringColor' | 'ringStyle' | 'fillColor'> }) {
  const fill = rule.fillColor || '#64748b'
  const ring = rule.ringStyle !== 'none' && rule.ringColor ? rule.ringColor : ''
  const dash = rule.ringStyle === 'dashed' ? '3 2' : undefined
  return (
    <svg width="24" height="24" viewBox="0 0 24 24" className="rule-swatch" aria-hidden="true">
      {rule.shape === 'square' ? (
        <>
          <rect x="6" y="6" width="12" height="12" fill={fill} rx="1" />
          {ring && <rect x="3.5" y="3.5" width="17" height="17" fill="none" stroke={ring} strokeWidth="1.8" strokeDasharray={dash} rx="2" />}
        </>
      ) : rule.shape === 'diamond' ? (
        <>
          <polygon points="12,5 19,12 12,19 5,12" fill={fill} />
          {ring && <polygon points="12,2.2 21.8,12 12,21.8 2.2,12" fill="none" stroke={ring} strokeWidth="1.8" strokeDasharray={dash} />}
        </>
      ) : rule.shape === 'triangle' ? (
        <>
          <polygon points="12,5.5 18.5,17.5 5.5,17.5" fill={fill} />
          {ring && <polygon points="12,2.2 21.3,19.3 2.7,19.3" fill="none" stroke={ring} strokeWidth="1.8" strokeDasharray={dash} />}
        </>
      ) : rule.shape === 'oval' ? (
        <>
          <ellipse cx="12" cy="12" rx="7.2" ry="4.5" fill={fill} />
          {ring && <ellipse cx="12" cy="12" rx="10.2" ry="7.2" fill="none" stroke={ring} strokeWidth="1.8" strokeDasharray={dash} />}
        </>
      ) : rule.shape === 'hexagon' ? (
        <>
          <polygon points="17.5,8.8 17.5,15.2 12,18.4 6.5,15.2 6.5,8.8 12,5.6" fill={fill} />
          {ring && <polygon points="20.2,7.3 20.2,16.7 12,21.4 3.8,16.7 3.8,7.3 12,2.6" fill="none" stroke={ring} strokeWidth="1.8" strokeDasharray={dash} />}
        </>
      ) : rule.shape === 'star' ? (
        <>
          <polygon points="12,5.2 13.8,9.5 18.5,9.9 14.9,12.9 16,17.5 12,15 8,17.5 9.1,12.9 5.5,9.9 10.2,9.5" fill={fill} />
          {ring && (
            <polygon
              points="12,2 14.6,8.2 21.3,8.8 16.2,13.2 17.8,19.8 12,16.2 6.2,19.8 7.8,13.2 2.7,8.8 9.4,8.2"
              fill="none"
              stroke={ring}
              strokeWidth="1.5"
              strokeDasharray={dash}
            />
          )}
        </>
      ) : (
        <>
          <circle cx="12" cy="12" r="5.5" fill={fill} />
          {ring && <circle cx="12" cy="12" r="9" fill="none" stroke={ring} strokeWidth="1.8" strokeDasharray={dash} />}
        </>
      )}
    </svg>
  )
}

export function OutlookLegend({ rules, onOpenRules }: { rules: OutlookRule[]; onOpenRules: () => void }) {
  const [open, setOpen] = useState(true)
  const visible = rules.filter((r) => r.enabled && (r.ringStyle !== 'none' || r.fillColor || r.shape !== 'circle'))
  if (!visible.length) return null
  return (
    <div className={`legend ${open ? '' : 'legendMin'}`}>
      <div className="legend-head">
        <button type="button" className="ghost legend-toggle" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
          {open ? 'Legend ▾' : `Legend (${visible.length}) ▸`}
        </button>
        {open && (
          <button type="button" className="ghost legend-edit" onClick={onOpenRules} title="Open Node Outlook & Content Presentation rules">
            Rules
          </button>
        )}
      </div>
      {open && (
        <ul className="legend-list">
          {visible.map((r) => (
            <li key={r.id} title={`${r.scope}: ${r.matchRaw}`}>
              <Swatch rule={r} />
              <span className="legend-name">{r.name}</span>
              {r.legend && <span className="legend-desc">{r.legend}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

interface DraftRule {
  id: string | null // existing node id when editing a custom node, null when adding/overriding
  name: string
  scope: RuleScope
  matchRaw: string
  ringColor: string
  ringStyle: RingStyle
  ringWidth: number
  fillColor: string
  shape: NodeShape
  legend: string
  enabled: boolean
}

const EMPTY_DRAFT: DraftRule = {
  id: null,
  name: '',
  scope: 'graph',
  matchRaw: '',
  ringColor: '#2dd4bf',
  ringStyle: 'solid',
  ringWidth: 1.8,
  fillColor: '',
  shape: 'circle',
  legend: '',
  enabled: true,
}

export interface RulesPanelProps {
  open: boolean
  user: User
  world: string // active World filter ('*' or '' when all)
  outlookGraph: Row | null
  rules: OutlookRule[]
  onClose: () => void
  onChanged: () => void // reload rules + graphs after a confirmed Vegvisr write
}

export function RulesPanel({ open, user, world, outlookGraph, rules, onClose, onChanged }: RulesPanelProps) {
  const [tab, setTab] = useState<'outlook' | 'presentation'>('outlook')
  const [draft, setDraft] = useState<DraftRule | null>(null)
  const [saveTarget, setSaveTarget] = useState<'local' | 'fallback'>('local')
  const [confirmSave, setConfirmSave] = useState(false)
  const [confirmLocal, setConfirmLocal] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState<OutlookRule | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')

  if (!open) return null

  const activeWorld = world && world !== '*' && world !== '__shared__' ? world : ''
  const isFallback = Boolean(activeWorld && outlookGraph && outlookGraph.world !== activeWorld)
  const localTitle = `Garnet – outlook${activeWorld ? ` (${activeWorld})` : ''}`
  const willCreateLocal = !outlookGraph || (isFallback && saveTarget === 'local' && !draft?.id)
  const targetTitle = willCreateLocal ? localTitle : outlookGraph.title
  const viewRules = currentViewRules()

  function startNew() {
    setErr('')
    setConfirmSave(false)
    setConfirmLocal(false)
    setConfirmDelete(null)
    setSaveTarget(isFallback ? 'local' : 'fallback')
    setDraft({ ...EMPTY_DRAFT })
  }

  function startEdit(r: OutlookRule) {
    setErr('')
    setConfirmSave(false)
    setConfirmLocal(false)
    setConfirmDelete(null)
    setSaveTarget(isFallback && r.builtin ? 'local' : 'fallback')
    setDraft({
      id: r.builtin ? null : r.id,
      name: r.name,
      scope: r.scope,
      matchRaw: r.matchRaw,
      ringColor: r.ringColor || '#2dd4bf',
      ringStyle: r.ringStyle,
      ringWidth: r.ringWidth,
      fillColor: r.fillColor,
      shape: r.shape,
      legend: r.legend,
      enabled: r.enabled,
    })
  }

  async function saveDraft() {
    if (!draft) return
    const name = draft.name.trim()
    const clauses = parseMatch(draft.matchRaw)
    if (!name) {
      setErr('Give the rule a name (shown in the legend).')
      return
    }
    if (!clauses.length) {
      setErr('Add a valid Match condition, e.g. status=published, has=seoSlug or type=youtube-video.')
      return
    }
    setBusy(true)
    setErr('')
    try {
      const ruleObj: OutlookRule = {
        id: draft.id || 'new',
        name,
        scope: draft.scope,
        enabled: draft.enabled,
        matchRaw: draft.matchRaw.trim(),
        clauses,
        ringColor: draft.ringColor,
        ringStyle: draft.ringStyle,
        ringWidth: draft.ringWidth,
        fillColor: draft.fillColor.trim(),
        shape: draft.shape,
        legend: draft.legend.trim(),
      }
      const info = formatOutlookRule(ruleObj)

      if (willCreateLocal) {
        await createGraph(user, {
          title: localTitle,
          description: 'Per-World Node Outlook rules for Garnet. Edit via Garnet Rules panel or Vegvisr MCP.',
          metaArea: `#${OUTLOOK_TAG}`,
          ...(activeWorld ? { world: activeWorld } : {}),
          nodes: [
            {
              label: 'About Node Outlook Rules',
              type: 'fulltext',
              info: 'Each rule node in this graph defines how matching graphs or inner nodes look on the Garnet canvas (Ring, Shape, Fill, Legend). Edit in Garnet or via MCP.',
            },
            {
              label: name,
              type: 'fulltext',
              info,
              color: draft.ringColor || '#2dd4bf',
            },
          ],
        })
      } else if (outlookGraph) {
        const fresh = await loadGraphFresh(user, outlookGraph.id)
        const ver = fresh.metadata?.version
        if (draft.id) {
          if (typeof ver !== 'number') throw new Error('Could not read graph version.')
          await updateGraphNode(user, outlookGraph.id, draft.id, { label: name, info, color: draft.ringColor || '#2dd4bf' }, ver)
        } else {
          await addGraphNode(
            user,
            outlookGraph.id,
            { label: name, type: 'fulltext', info, color: draft.ringColor || '#2dd4bf' },
            typeof ver === 'number' ? ver : undefined,
          )
        }
      }
      setDraft(null)
      setConfirmSave(false)
      onChanged()
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  async function createLocalGraph(copyFallback: boolean) {
    if (!activeWorld) return
    setBusy(true)
    setErr('')
    try {
      const copiedNodes = copyFallback
        ? rules
            .filter((r) => !r.builtin)
            .map((r) => ({
              label: r.name,
              type: 'fulltext',
              info: formatOutlookRule(r),
              color: r.ringColor || '#2dd4bf',
            }))
        : []
      await createGraph(user, {
        title: localTitle,
        description: 'Per-World Node Outlook rules for Garnet. Edit via Garnet Rules panel or Vegvisr MCP.',
        metaArea: `#${OUTLOOK_TAG}`,
        world: activeWorld,
        nodes: [
          {
            label: 'About Node Outlook Rules',
            type: 'fulltext',
            info: 'Each rule node in this graph defines how matching graphs or inner nodes look on the Garnet canvas (Ring, Shape, Fill, Legend). Edit in Garnet or via MCP.',
          },
          ...copiedNodes,
        ],
      })
      setConfirmLocal(false)
      onChanged()
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  async function doDelete(r: OutlookRule) {
    if (!outlookGraph || r.builtin) return
    setBusy(true)
    setErr('')
    try {
      const fresh = await loadGraphFresh(user, outlookGraph.id)
      const ver = fresh.metadata?.version
      if (typeof ver !== 'number') throw new Error('Could not read graph version.')
      await removeGraphNode(user, outlookGraph.id, r.id, ver)
      setConfirmDelete(null)
      onChanged()
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="panel rulespanel" role="dialog" aria-label="Garnet rules">
      <div className="panelhead">
        <strong>Rules</strong>
        <div className="rules-tabs" role="tablist">
          <button type="button" role="tab" aria-selected={tab === 'outlook'} className={tab === 'outlook' ? 'active' : 'ghost'} onClick={() => setTab('outlook')}>
            Node Outlook
          </button>
          <button type="button" role="tab" aria-selected={tab === 'presentation'} className={tab === 'presentation' ? 'active' : 'ghost'} onClick={() => setTab('presentation')}>
            Content Presentation
          </button>
        </div>
        <button type="button" className="ghost" onClick={onClose} aria-label="Close rules">
          ×
        </button>
      </div>

      {tab === 'outlook' ? (
        <div className="rules-body">
          <p className="rules-sub">
            How nodes look on the canvas (rings, shapes, fill, legend){activeWorld ? ` in ${activeWorld}` : ' across Worlds'}.
            {' '}Stored in a Vegvisr graph tagged <code>#{OUTLOOK_TAG}</code> so both this panel and MCP can edit it.
          </p>
          <div className="rules-meta">
            {outlookGraph ? (
              <span>
                Graph:{' '}
                <a href={`https://www.vegvisr.org/gnew-viewer?graphId=${encodeURIComponent(outlookGraph.id)}`} target="_blank" rel="noreferrer">
                  {outlookGraph.title}
                </a>{' '}
                <code className="rules-id">{outlookGraph.id.slice(0, 8)}…</code>
                {isFallback && (
                  <>
                    {' '}
                    <span className="rule-badge">fallback</span>
                  </>
                )}
              </span>
            ) : (
              <span>Using built-in defaults (no <code>#{OUTLOOK_TAG}</code> graph yet{activeWorld ? ` in ${activeWorld}` : ''}).</span>
            )}
            {!draft && (
              <div className="rules-actions">
                {isFallback && !confirmLocal && (
                  <button
                    type="button"
                    className="ghost"
                    onClick={() => {
                      setConfirmLocal(true)
                      setConfirmDelete(null)
                      setErr('')
                    }}
                  >
                    Create local rules
                  </button>
                )}
                <button type="button" onClick={startNew}>
                  + Add rule
                </button>
              </div>
            )}
          </div>

          {confirmLocal && isFallback && !draft && (
            <div className="rules-confirm">
              <p>
                Create local <code>#{OUTLOOK_TAG}</code> graph &ldquo;{localTitle}&rdquo; in <strong>{activeWorld}</strong> so this World uses its own rules instead of the fallback?
              </p>
              <div className="rules-actions">
                <button type="button" disabled={busy} onClick={() => createLocalGraph(false)}>
                  {busy ? 'Creating…' : 'Start empty (defaults only)'}
                </button>
                {rules.some((r) => !r.builtin) && (
                  <button type="button" className="ghost" disabled={busy} onClick={() => createLocalGraph(true)}>
                    {busy ? 'Creating…' : 'Copy fallback rules'}
                  </button>
                )}
                <button type="button" className="ghost" disabled={busy} onClick={() => setConfirmLocal(false)}>
                  Cancel
                </button>
              </div>
            </div>
          )}

          {err && <div className="rules-err">{err}</div>}

          {draft ? (
            <div className="rules-form">
              <div className="rules-presets">
                <span>Quick fill:</span>
                {PRESETS.map((p) => (
                  <button
                    key={p.label}
                    type="button"
                    className="ghost"
                    onClick={() =>
                      setDraft((d) =>
                        d
                          ? {
                              ...d,
                              name: p.label,
                              scope: p.scope,
                              matchRaw: p.match,
                              ringColor: p.ringColor,
                              ringStyle: p.ringStyle,
                              shape: p.shape,
                              legend: p.legend,
                            }
                          : d,
                      )
                    }
                  >
                    {p.label}
                  </button>
                ))}
              </div>
              {isFallback && !draft.id && outlookGraph && (
                <label>
                  Save to
                  <select value={saveTarget} onChange={(e) => setSaveTarget(e.target.value as 'local' | 'fallback')}>
                    <option value="local">New local graph: {localTitle}</option>
                    <option value="fallback">Fallback graph: {outlookGraph.title}</option>
                  </select>
                </label>
              )}
              <label>
                Name (legend)
                <input value={draft.name} placeholder="e.g. Published SEO" onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
              </label>
              <div className="rules-row">
                <label>
                  Scope
                  <select value={draft.scope} onChange={(e) => setDraft({ ...draft, scope: e.target.value as RuleScope })}>
                    <option value="graph">Graph (map circle)</option>
                    <option value="node">Node (zoomed in)</option>
                  </select>
                </label>
                <label>
                  Shape
                  <select value={draft.shape} onChange={(e) => setDraft({ ...draft, shape: e.target.value as NodeShape })}>
                    <option value="circle">Circle</option>
                    <option value="square">Square</option>
                    <option value="diamond">Diamond</option>
                    <option value="triangle">Triangle</option>
                    <option value="oval">Oval</option>
                    <option value="star">Star</option>
                    <option value="hexagon">Hexagon</option>
                  </select>
                </label>
              </div>
              <label>
                Match condition
                <input
                  value={draft.matchRaw}
                  placeholder={draft.scope === 'graph' ? 'status=published, has=seoSlug' : 'type=youtube-video'}
                  onChange={(e) => setDraft({ ...draft, matchRaw: e.target.value })}
                />
                <span className="rules-hint">
                  {draft.scope === 'graph'
                    ? 'Fields: status, has (seoSlug|image|header|live|shared), type, tag, world, shared (in|out|any), title. Ops: =, !=, ~'
                    : 'Fields: type, status (todo|doing|done), label. Ops: =, !=, ~'}
                </span>
              </label>
              <div className="rules-row">
                <label>
                  Ring style
                  <select value={draft.ringStyle} onChange={(e) => setDraft({ ...draft, ringStyle: e.target.value as RingStyle })}>
                    <option value="solid">Solid</option>
                    <option value="dashed">Dashed</option>
                    <option value="none">None</option>
                  </select>
                </label>
                <label>
                  Ring color
                  <input type="color" value={draft.ringColor || '#2dd4bf'} disabled={draft.ringStyle === 'none'} onChange={(e) => setDraft({ ...draft, ringColor: e.target.value })} />
                </label>
                <label>
                  Fill override
                  <div className="rules-fill">
                    <input
                      type="color"
                      value={draft.fillColor || '#64748b'}
                      onChange={(e) => setDraft({ ...draft, fillColor: e.target.value })}
                    />
                    {draft.fillColor && (
                      <button type="button" className="ghost" onClick={() => setDraft({ ...draft, fillColor: '' })}>
                        Clear
                      </button>
                    )}
                  </div>
                </label>
              </div>
              <label>
                Legend description
                <input value={draft.legend} placeholder="What this visual means to a viewer" onChange={(e) => setDraft({ ...draft, legend: e.target.value })} />
              </label>
              <label className="rules-check">
                <input type="checkbox" checked={draft.enabled} onChange={(e) => setDraft({ ...draft, enabled: e.target.checked })} /> Enabled
              </label>

              <div className="rules-preview">
                <Swatch rule={draft} />
                <span>
                  <strong>{draft.name || 'Preview'}</strong>
                  {draft.legend ? ` — ${draft.legend}` : ''}
                </span>
              </div>

              {confirmSave ? (
                <div className="rules-confirm">
                  <p>
                    {willCreateLocal
                      ? `Create Vegvisr graph "${targetTitle}" (#${OUTLOOK_TAG}) with rule "${draft.name}"?`
                      : `Write rule "${draft.name}" to Vegvisr graph "${targetTitle}"?`}
                  </p>
                  <div className="rules-actions">
                    <button type="button" disabled={busy} onClick={saveDraft}>
                      {busy ? 'Saving…' : 'Yes, save to graph'}
                    </button>
                    <button type="button" className="ghost" disabled={busy} onClick={() => setConfirmSave(false)}>
                      Back
                    </button>
                  </div>
                </div>
              ) : (
                <div className="rules-actions">
                  <button type="button" onClick={() => setConfirmSave(true)}>
                    Save rule…
                  </button>
                  <button type="button" className="ghost" onClick={() => { setDraft(null); setErr('') }}>
                    Cancel
                  </button>
                </div>
              )}
            </div>
          ) : (
            <div className="rules-list">
              {rules.map((r) => (
                <div key={r.id} className={`rule-item ${r.enabled ? '' : 'rule-off'}`}>
                  <Swatch rule={r} />
                  <div className="rule-info">
                    <div className="rule-top">
                      <strong>{r.name}</strong>
                      <span className="rule-badge">{r.scope}</span>
                      {r.builtin && <span className="rule-badge">default</span>}
                      {!r.enabled && <span className="rule-badge">off</span>}
                    </div>
                    <code className="rule-match">{r.matchRaw}</code>
                    {r.legend && <div className="rule-legend">{r.legend}</div>}
                  </div>
                  <div className="rule-btns">
                    <button type="button" className="ghost" onClick={() => startEdit(r)}>
                      {r.builtin ? 'Override' : 'Edit'}
                    </button>
                    {!r.builtin && (
                      <button type="button" className="ghost" onClick={() => setConfirmDelete(r)}>
                        Delete
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}

          {confirmDelete && outlookGraph && (
            <div className="rules-confirm">
              <p>
                Remove rule &ldquo;{confirmDelete.name}&rdquo; from Vegvisr graph &ldquo;{outlookGraph.title}&rdquo;?
              </p>
              <div className="rules-actions">
                <button type="button" disabled={busy} onClick={() => doDelete(confirmDelete)}>
                  {busy ? 'Removing…' : 'Yes, remove'}
                </button>
                <button type="button" className="ghost" disabled={busy} onClick={() => setConfirmDelete(null)}>
                  Cancel
                </button>
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="rules-body">
          <p className="rules-sub">
            How a clicked node presents its content (<code>card</code>, <code>right</code> panel, or <code>full</code> window).
            {' '}Read from Vegvisr graph{' '}
            <a href={`https://www.vegvisr.org/gnew-viewer?graphId=${encodeURIComponent(RULES_GRAPH_ID)}`} target="_blank" rel="noreferrer">
              Garnet – visningsregler
            </a>
            .
          </p>
          <div className="rules-list">
            {viewRules.map(([type, view]) => (
              <div key={type} className="rule-item">
                <div className="rule-info">
                  <strong>{type}</strong>
                </div>
                <span className="rule-badge">{view}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
