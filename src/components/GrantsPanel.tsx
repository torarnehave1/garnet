import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  grantWorldAccess,
  listWorldGrants,
  revokeWorldGrant,
  type GrantGranteeType,
  type GrantPermission,
  type GrantScope,
  type WorldGrant,
} from '../api/kg'
import { normTag, PLATFORM_WORLD, SHARED } from '../lib/rows'
import type { Row, User } from '../lib/types'

export interface GrantsPanelProps {
  open: boolean
  user: User
  worlds: string[]
  activeWorld: string // current World filter ('*' or '' when all)
  rows: Row[]
  onClose: () => void
  onChanged: () => void
}

function formatScope(g: WorldGrant, rows: Row[]): string {
  if (g.scopeType === 'world') return 'Entire World'
  if (g.scopeType === 'meta_area') return `${g.scopeValue} (dynamic)`
  if (g.scopeType === 'graph') {
    const r = rows.find((x) => x.id === g.scopeValue)
    return r ? r.title : g.scopeValue
  }
  try {
    const ids = JSON.parse(g.scopeValue)
    if (Array.isArray(ids)) return `${ids.length} selected graph${ids.length === 1 ? '' : 's'}`
  } catch {
    /* fallback */
  }
  return g.scopeValue
}

function formatDate(iso: string | null): string {
  if (!iso) return 'No expiry'
  const d = new Date(iso)
  return Number.isFinite(d.getTime()) ? d.toLocaleDateString() : iso
}

function worldLabel(w: string): string {
  return w === PLATFORM_WORLD ? SHARED : w
}

export function GrantsPanel({ open, user, worlds, activeWorld, rows, onClose, onChanged }: GrantsPanelProps) {
  const realWorlds = useMemo(() => {
    const named = [...new Set(worlds.filter((w) => w && w !== '*' && w !== '__shared__' && w !== PLATFORM_WORLD))].sort()
    return [PLATFORM_WORLD, ...named]
  }, [worlds])
  const initialWorld =
    activeWorld === ''
      ? PLATFORM_WORLD
      : activeWorld && realWorlds.includes(activeWorld)
        ? activeWorld
        : realWorlds[0] || PLATFORM_WORLD
  const [sourceWorld, setSourceWorld] = useState(initialWorld)
  const [grants, setGrants] = useState<WorldGrant[]>([])
  const [loading, setLoading] = useState(false)
  const [err, setErr] = useState('')
  const [adding, setAdding] = useState(false)
  const [confirmGrant, setConfirmGrant] = useState(false)
  const [confirmRevoke, setConfirmRevoke] = useState<WorldGrant | null>(null)
  const [busy, setBusy] = useState(false)

  // New grant form fields
  const [scopeType, setScopeType] = useState<GrantScope>('meta_area')
  const [singleGraphId, setSingleGraphId] = useState('')
  const [selectedGraphIds, setSelectedGraphIds] = useState<string[]>([])
  const [metaTag, setMetaTag] = useState('')
  const [granteeType, setGranteeType] = useState<GrantGranteeType>('world')
  const [granteeWorld, setGranteeWorld] = useState('')
  const [granteeEmail, setGranteeEmail] = useState('')
  const [permission, setPermission] = useState<GrantPermission>('read')
  const [includeMedia, setIncludeMedia] = useState(false)
  const [expiryDays, setExpiryDays] = useState<number>(30)

  const worldGraphs = useMemo(
    () => rows.filter((r) => !r.virtual && (sourceWorld === PLATFORM_WORLD ? !r.world : r.world === sourceWorld)),
    [rows, sourceWorld],
  )
  const worldTags = useMemo(() => {
    const s = new Set<string>()
    for (const r of worldGraphs) for (const t of r.tags) s.add(normTag(t))
    return [...s].sort()
  }, [worldGraphs])
  const otherWorlds = useMemo(() => realWorlds.filter((w) => w !== sourceWorld), [realWorlds, sourceWorld])

  const load = useCallback(
    (w: string) => {
      if (!w) return
      setLoading(true)
      setErr('')
      listWorldGrants(user, w)
        .then((list) => setGrants(list))
        .catch((e) => {
          setGrants([])
          setErr(e instanceof Error ? e.message : String(e))
        })
        .finally(() => setLoading(false))
    },
    [user],
  )

  useEffect(() => {
    if (!open || !sourceWorld) return
    let live = true
    listWorldGrants(user, sourceWorld)
      .then((list) => {
        if (live) {
          setGrants(list)
          setErr('')
        }
      })
      .catch((e) => {
        if (live) {
          setGrants([])
          setErr(e instanceof Error ? e.message : String(e))
        }
      })
    return () => {
      live = false
    }
  }, [open, user, sourceWorld])

  if (!open) return null

  const effectiveGrantee = granteeType === 'world' ? granteeWorld || otherWorlds[0] || '' : granteeEmail.trim().toLowerCase()

  function scopeSummary(): string {
    if (scopeType === 'world') return 'the entire World'
    if (scopeType === 'meta_area') return `dynamic meta area ${normTag(metaTag) || metaTag}`
    if (scopeType === 'graph') return `graph "${worldGraphs.find((g) => g.id === singleGraphId)?.title || singleGraphId}"`
    return `${selectedGraphIds.length} selected graphs`
  }

  async function submitGrant() {
    setErr('')
    if (!sourceWorld) {
      setErr('Choose a source World.')
      return
    }
    if (!effectiveGrantee) {
      setErr(granteeType === 'world' ? 'Choose a recipient World.' : 'Enter the email of the person who gets access.')
      return
    }
    let scopeValue: string | string[] = '*'
    if (scopeType === 'graph') {
      if (!singleGraphId) {
        setErr('Select a graph to share.')
        return
      }
      scopeValue = singleGraphId
    } else if (scopeType === 'graph_set') {
      if (!selectedGraphIds.length) {
        setErr('Select at least one graph.')
        return
      }
      scopeValue = selectedGraphIds
    } else if (scopeType === 'meta_area') {
      const tag = normTag(metaTag)
      if (!tag) {
        setErr('Enter or pick a #META_AREA tag.')
        return
      }
      scopeValue = tag
    }

    setBusy(true)
    try {
      await grantWorldAccess(user, {
        sourceWorld,
        scopeType,
        scopeValue,
        granteeType,
        granteeId: effectiveGrantee,
        permission,
        includeMedia,
        ...(scopeType === 'world' ? { expiryDays } : expiryDays > 0 ? { expiryDays } : { expiresAt: null }),
      })
      setAdding(false)
      setConfirmGrant(false)
      setSelectedGraphIds([])
      setMetaTag('')
      load(sourceWorld)
      onChanged()
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  async function doRevoke(g: WorldGrant) {
    setBusy(true)
    setErr('')
    try {
      await revokeWorldGrant(user, g.sourceWorld, g.id)
      setConfirmRevoke(null)
      load(sourceWorld)
      onChanged()
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="panel rulespanel" role="dialog" aria-label="Granular World Sharing">
      <div className="panelhead">
        <strong>World Sharing &amp; Grants</strong>
        <button type="button" className="ghost" onClick={onClose} aria-label="Close grants">
          ×
        </button>
      </div>
      <div className="rules-body">
        <p className="rules-sub">
          Explicit, revocable sharing across four levels (single graph, selected graphs, dynamic meta area, or full World delegation to a named person). Audio/recording playback stays blocked unless opted in.
        </p>

        <div className="rules-meta">
          <label className="grants-world">
            World:{' '}
            <select
              value={sourceWorld}
              onChange={(e) => {
                setSourceWorld(e.target.value)
                setAdding(false)
                setConfirmGrant(false)
                setConfirmRevoke(null)
              }}
            >
              {realWorlds.map((w) => (
                <option key={w} value={w}>
                  {worldLabel(w)}
                </option>
              ))}
            </select>
          </label>
          {!adding && sourceWorld && (
            <button
              type="button"
              onClick={() => {
                setAdding(true)
                setConfirmGrant(false)
                setErr('')
              }}
            >
              + New grant
            </button>
          )}
        </div>

        {err && <div className="rules-err">{err}</div>}

        {adding ? (
          <div className="rules-form">
            <div className="rules-row">
              <label>
                Sharing level
                <select
                  value={scopeType}
                  onChange={(e) => {
                    const next = e.target.value as GrantScope
                    setScopeType(next)
                    if (next === 'world') {
                      setGranteeType('user')
                      setExpiryDays(30)
                    } else if (permission === 'manage') {
                      setPermission('read')
                    }
                  }}
                >
                  <option value="graph">1. Single graph</option>
                  <option value="graph_set">2. Selected graphs</option>
                  <option value="meta_area">3. Meta area (dynamic)</option>
                  <option value="world">4. Full World delegation</option>
                </select>
              </label>
              <label>
                Permission
                <select value={permission} onChange={(e) => setPermission(e.target.value as GrantPermission)}>
                  <option value="read">Read only</option>
                  <option value="write">Read &amp; write</option>
                  {scopeType === 'world' && granteeType === 'user' && <option value="manage">Manage (full World)</option>}
                </select>
              </label>
            </div>

            {scopeType === 'graph' && (
              <label>
                Graph in {worldLabel(sourceWorld)}
                <select value={singleGraphId} onChange={(e) => setSingleGraphId(e.target.value)}>
                  <option value="">Choose a graph…</option>
                  {worldGraphs.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.title}
                    </option>
                  ))}
                </select>
              </label>
            )}

            {scopeType === 'graph_set' && (
              <div className="grants-pick">
                <span className="rules-hint">Select graphs ({selectedGraphIds.length} chosen):</span>
                <div className="grants-checklist">
                  {worldGraphs.map((g) => {
                    const checked = selectedGraphIds.includes(g.id)
                    return (
                      <label key={g.id} className="rules-check">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            setSelectedGraphIds((prev) => (checked ? prev.filter((id) => id !== g.id) : [...prev, g.id]))
                          }
                        />{' '}
                        {g.title}
                      </label>
                    )
                  })}
                </div>
              </div>
            )}

            {scopeType === 'meta_area' && (
              <label>
                Meta area tag (dynamic — new graphs with this tag appear automatically)
                <input
                  list="grant-meta-tags"
                  value={metaTag}
                  placeholder="#KURS"
                  onChange={(e) => setMetaTag(e.target.value)}
                />
                <datalist id="grant-meta-tags">
                  {worldTags.map((t) => (
                    <option key={t} value={t} />
                  ))}
                </datalist>
              </label>
            )}

            <div className="rules-row">
              <label>
                Recipient type
                <select
                  value={granteeType}
                  onChange={(e) => {
                    const next = e.target.value as GrantGranteeType
                    setGranteeType(next)
                    if (next === 'world' && permission === 'manage') setPermission('read')
                  }}
                >
                  {scopeType !== 'world' && <option value="world">Another World</option>}
                  <option value="user">Named person (email)</option>
                </select>
              </label>
              {granteeType === 'world' ? (
                <label>
                  Target World
                  <select value={granteeWorld || otherWorlds[0] || ''} onChange={(e) => setGranteeWorld(e.target.value)}>
                    {otherWorlds.map((w) => (
                      <option key={w} value={w}>
                        {worldLabel(w)}
                      </option>
                    ))}
                  </select>
                </label>
              ) : (
                <label>
                  Email of the person
                  <input type="text" value={granteeEmail} placeholder="name@example.com" onChange={(e) => setGranteeEmail(e.target.value)} />
                </label>
              )}
            </div>

            <div className="rules-row">
              <label>
                Expiry
                <select value={String(expiryDays)} onChange={(e) => setExpiryDays(Number(e.target.value))}>
                  <option value="7">7 days</option>
                  <option value="30">30 days (default)</option>
                  <option value="90">90 days</option>
                  <option value="0">No expiry (until revoked)</option>
                </select>
              </label>
              <label className="rules-check">
                <input type="checkbox" checked={includeMedia} onChange={(e) => setIncludeMedia(e.target.checked)} /> Allow audio/recording playback
              </label>
            </div>

            {confirmGrant ? (
              <div className="rules-confirm">
                <p>
                  Grant <strong>{permission}</strong> access on <strong>{worldLabel(sourceWorld)}</strong> ({scopeSummary()}) to{' '}
                  <strong>{worldLabel(effectiveGrantee)}</strong>
                  {expiryDays > 0 ? ` for ${expiryDays} days` : ' until revoked'}? Audio playback:{' '}
                  <strong>{includeMedia ? 'allowed' : 'blocked'}</strong>.
                </p>
                <div className="rules-actions">
                  <button type="button" disabled={busy} onClick={submitGrant}>
                    {busy ? 'Granting…' : 'Yes, create grant'}
                  </button>
                  <button type="button" className="ghost" disabled={busy} onClick={() => setConfirmGrant(false)}>
                    Back
                  </button>
                </div>
              </div>
            ) : (
              <div className="rules-actions">
                <button type="button" onClick={() => setConfirmGrant(true)}>
                  Review &amp; grant…
                </button>
                <button
                  type="button"
                  className="ghost"
                  onClick={() => {
                    setAdding(false)
                    setErr('')
                  }}
                >
                  Cancel
                </button>
              </div>
            )}
          </div>
        ) : (
          <div className="rules-list">
            {loading && <div className="rules-sub">Loading grants…</div>}
            {!loading && !grants.length && <div className="rules-sub">No active grants on {worldLabel(sourceWorld) || 'this World'}.</div>}
            {grants.map((g) => (
              <div key={g.id} className="rule-item">
                <div className="rule-info">
                  <div className="rule-top">
                    <strong>{g.granteeId}</strong>
                    <span className="rule-badge">{g.scopeType}</span>
                    <span className="rule-badge">{g.permission}</span>
                    <span className="rule-badge">{g.includeMedia ? 'audio on' : 'audio blocked'}</span>
                  </div>
                  <div className="rule-legend">
                    {formatScope(g, rows)} · {formatDate(g.expiresAt)}
                  </div>
                </div>
                <div className="rule-btns">
                  <button type="button" className="ghost" onClick={() => setConfirmRevoke(g)}>
                    Revoke
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        {confirmRevoke && (
          <div className="rules-confirm">
            <p>
              Immediately revoke <strong>{confirmRevoke.permission}</strong> access on <strong>{worldLabel(confirmRevoke.sourceWorld)}</strong> for{' '}
              <strong>{worldLabel(confirmRevoke.granteeId)}</strong>?
            </p>
            <div className="rules-actions">
              <button type="button" disabled={busy} onClick={() => doRevoke(confirmRevoke)}>
                {busy ? 'Revoking…' : 'Yes, revoke now'}
              </button>
              <button type="button" className="ghost" disabled={busy} onClick={() => setConfirmRevoke(null)}>
                Cancel
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
