import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { clearUser, completeMagicLink, isSuperadmin, magicInUrl, readUser } from './api/auth'
import { Recorder } from './components/Recorder'
import { clearCaches, deleteGraph, HISTORY_TYPE, loadGraph, loadHistoryGraphIds, loadIndex, loadNodes, loadVirtualWorlds, moveGraphToWorld, readMetaArea, renameGraph, restoreGraph, searchText, shareGraph, unshareGraph, writeMetaArea } from './api/kg'
import type { McpError } from './api/mcp'
import { Brand } from './components/Brand'
import { BulkTag } from './components/BulkTag'
import { Card } from './components/Card'
import { ExportStories } from './components/ExportStories'
import { ChatPanel } from './components/ChatPanel'
import { ContextMenu } from './components/ContextMenu'
import { Dialog, type DialogSpec } from './components/Dialog'
import { Notice } from './components/Notice'
import { Dock } from './components/Dock'
import { readHidden, saveHidden } from './lib/dockHidden'
import { buildShareUrl, compactFilters, readPresets, readViewFromUrl, writePresets, type SavedPreset } from './lib/viewLink'
import { Login } from './components/Login'
import { applyRules, nodeView, readRules, RULES_GRAPH_ID } from './lib/viewRules'
import { BUILTIN_OUTLOOK_RULES, findOutlookGraph, mergeOutlookRules, readOutlookRules, type OutlookRule } from './lib/outlookRules'
import { OutlookLegend, RulesPanel } from './components/RulesPanel'
import { GrantsPanel } from './components/GrantsPanel'
import { PulseBar } from './components/PulseBar'
import { SearchBar, type Found } from './components/SearchBar'
import { ImpersonationBar, isImpersonating, returnToOwnLogin } from './components/ImpersonationBar'
import { readLang, T } from './lib/lang'
import { RateChart } from './components/RateChart'
import { TagPanel } from './components/TagPanel'
import { isFlowGraph } from './lib/flow'
import { iconKey } from './lib/graphRules'
import { kOf, mapState, viewContext, viewLine, type MapState } from './lib/chatContext'
import { PULSE_MODES, type PulseMode } from './lib/pulse'
import { addTraces, clearTraces, readTraces, traceAge, TRACE_COLOR, TRACE_DAYS, type Traces } from './lib/searchTrace'
import { INTEREST_COLOR, interestKey, readInterests, toggleInterest, type Interests } from './lib/interest'
import { usePulse } from './lib/usePulse'
import { useNodePulse } from './lib/useNodePulse'
// React Flow is loaded only when a flow is opened.
const FlowPanel = lazy(() => import('./components/FlowPanel'))
const DiagramModal = lazy(() => import('./components/DiagramModal'))
const NodePreview = lazy(() => import('./components/NodePreview'))
import { Engine, type Focus, type GraphItem, type Item, type NodeItem, type Pair, type Snapshot } from './engine/Engine'
import {
  DEFAULT_FILTERS,
  createdByOptions,
  monthOf,
  normTag,
  PLATFORM_WORLD,
  SHARED,
  parseTags,
  shownRows,
  sinceOptions,
  stamp,
  tagCounts,
  categoryCounts,
  withTag,
  typeList,
  worldOptions,
  worldRows,
  yearOf,
  yearOptions,
  type Option,
} from './lib/rows'
import type { Filters, KgNode, Row, Scope, User } from './lib/types'
import { PT_TYPE } from './lib/projectTimeline'
import { MP_START } from './lib/milestonePlan'
import { readCards, writeCards } from './lib/cards'

/* ---------- a chat question's view, set back on the map ---------- */
// After each build: the time slider to the saved cut and the clicked item, found again by id.
// `last`: no second build (with the nodes) follows, so the wish is done.
function placeRestore(engine: Engine, want: { current: MapState | null }, shown: Row[], last: boolean) {
  const r = want.current
  if (!r) return
  if (r.until) engine.setK(kOf(shown, r.until))
  const s = r.sel
  const item: Item | undefined = !s
    ? undefined
    : s.kind === 'g'
      ? engine.graphs.find((g) => g.id === s.id)
      : s.kind === 'n'
        ? engine.inner.find((o) => o.nid === s.nid && o.parent.id === s.graph)
        : engine.hubs.find((h) => h.tag === s.tag)
  if (item || last) engine.select(item || null)
  if (item && r.zoom) {
    if (!r.until) engine.setK(Infinity) // the whole time line, so a new graph is drawn
    engine.restoreFocus({ id: item.kind === 'n' ? item.parent.id : item.kind === 'g' ? item.id : '', fx: 0.6, fy: 0.45, z: 2.5 }, () => {})
  }
  if (last) want.current = null
}

/* ---------- what is kept in this browser ---------- */
const VIEW_KEY = 'garnet-view-v1'
const SCOPE_KEY = 'garnet-scope'
// The pulse layer's last choice (off, colour, version, beat or ripple), remembered in this browser.
const PULSE_KEY = 'garnet-pulse'
const NO_ROWS: Row[] = []
function readPulseMode(): PulseMode {
  try {
    const v = localStorage.getItem(PULSE_KEY)
    if (PULSE_MODES.some((m) => m.value === v)) return v as PulseMode
  } catch {
    /* storage blocked */
  }
  return 'off'
}

interface SavedView {
  f: Partial<Filters>
  focus: Focus | null
}
function readView(): SavedView | null {
  try {
    const v = JSON.parse(localStorage.getItem(VIEW_KEY) || 'null')
    return v && typeof v === 'object' ? v : null
  } catch {
    return null
  }
}
function storeView(v: SavedView) {
  try {
    localStorage.setItem(VIEW_KEY, JSON.stringify(v))
  } catch {
    /* storage blocked */
  }
}
function rowsKey(scope: Scope, user: User | null) {
  return `garnet-rows-v1-${scope}-${user?.email || 'anon'}`
}
function readCache(scope: Scope, user: User | null): { at: number; rows: Row[] } | null {
  try {
    const c = JSON.parse(localStorage.getItem(rowsKey(scope, user)) || 'null')
    return c && Array.isArray(c.rows) && c.rows.length ? c : null
  } catch {
    return null
  }
}
// The Worlds the person can use, empty ones too, kept beside the rows.
function worldsKey(user: User | null) {
  return `garnet-worlds-v1-${user?.email || 'anon'}`
}
function readWorlds(user: User | null): string[] {
  try {
    const w = JSON.parse(localStorage.getItem(worldsKey(user)) || '[]')
    return Array.isArray(w) ? w.map(String) : []
  } catch {
    return []
  }
}
function writeWorlds(user: User | null, worlds: string[]) {
  try {
    localStorage.setItem(worldsKey(user), JSON.stringify(worlds))
  } catch {
    /* storage blocked */
  }
}
function writeCache(scope: Scope, user: User | null, rows: Row[]) {
  try {
    // Virtual World members are read fresh each time and are never part of the saved copy.
    localStorage.setItem(rowsKey(scope, user), JSON.stringify({ at: Date.now(), rows: rows.filter((r) => !r.virtual) }))
  } catch {
    /* storage full or blocked */
  }
}

// Filters that name something no longer in the list fall back to "any". The stored choice is
// kept, so it comes back when the graphs that carry it come back.
function reconcile(f: Filters, rows: Row[], worlds: string[]): Filters {
  if (!rows.length) return f
  const out = { ...f }
  if (out.graph && !rows.some((r) => r.id === out.graph)) out.graph = ''
  if (out.world !== '*' && !worldOptions(rows, worlds).some((o) => o.value === out.world && o.value !== '*')) out.world = '*'
  const wr = worldRows(rows, out.world)
  const tags = new Set(wr.flatMap((r) => r.tags))
  out.tags = out.tags.filter((t) => tags.has(t))
  const cats = new Set(wr.flatMap((r) => r.category || []))
  out.cats = (out.cats || []).filter((c) => cats.has(c))
  if (out.type !== '*' && !wr.some((r) => r.types.includes(out.type))) out.type = '*'
  const years = new Set(wr.map(yearOf).filter(Boolean).map(String))
  if (out.year !== '*' && !years.has(out.year)) out.year = '*'
  if (out.since !== '*' && !years.has(out.since)) out.since = '*'
  return out
}

// What went wrong, in words the person can act on.
function why(e: unknown): string {
  const err = e as McpError & { plain?: boolean }
  const msg = String(err?.message || '')
  if (err?.plain) return msg
  if (err?.status === 401) return 'Your login is no longer valid. Sign in again and try once more.'
  if (err?.code === 'INSUFFICIENT_SCOPE' || /INSUFFICIENT_SCOPE|graph:delete/.test(msg))
    return 'Your VEGR.AI connection is not allowed to do this. Deleting needs the "delete graphs" permission on your Claude connection to KG Manager.'
  if (err?.code === 'FORBIDDEN_GRAPH') return 'You do not have access to change this graph. Access comes from the World owner, through membership of the World or a grant.'
  if (err?.code === 'VERSION_CONFLICT') return 'The graph was changed a moment ago. Try again.'
  if (err?.code === 'GRAPH_NOT_FOUND' || err?.code === 'NOT_FOUND') return 'VEGR.AI could not find it. It may already be gone; press Refresh.'
  if (/live page/.test(msg)) return 'This graph serves a live page, so it was not deleted. Take the page down first.'
  return 'It did not work' + (msg ? ' (' + msg + ')' : '') + '.'
}
function plain(message: string) {
  return Object.assign(new Error(message), { plain: true })
}

const EMPTY: Snapshot = { kk: 0, N: 0, skeleton: true, dated: false, hubCount: 0, hubsShown: 0, nodesShown: 0, nodesTotal: 0, cur: null, playing: false }

// Signed in, or the Garnet sign-in page. A sign-in link brings the person back here with ?magic=.
export default function App() {
  const [user, setUser] = useState<User | null>(readUser)
  const [magic] = useState(magicInUrl)
  const [checking, setChecking] = useState(!!magic)
  const [error, setError] = useState('')
  useEffect(() => {
    if (!magic) return
    completeMagicLink(magic)
      .then(setUser)
      .catch((e) => {
        setError(T[readLang()].badLink((e as Error).message))
        const u = new URL(window.location.href)
        u.searchParams.delete('magic')
        window.history.replaceState({}, '', u.toString())
      })
      .finally(() => setChecking(false))
  }, [magic])
  if (checking)
    return (
      <main className="login">
        <p className="loginLead">{T[readLang()].signingIn}</p>
      </main>
    )
  if (!user) return <Login error={error} />
  return (
    <Garnet
      user={user}
      onSignOut={() => {
        // Signing out while logged in as someone else returns to the real login first, then signs that out.
        returnToOwnLogin()
        clearUser()
        clearCaches()
        setUser(null)
      }}
    />
  )
}

function Garnet({ user, onSignOut }: { user: User; onSignOut: () => void }) {
  const cvRef = useRef<HTMLCanvasElement>(null)
  const [engine, setEngine] = useState<Engine | null>(null)
  // Controls folded away: the dock and the info panels on the left.
  const [panelsHidden, setPanelsHidden] = useState(readHidden)
  const urlView = useRef(readViewFromUrl())
  const [scope, setScope] = useState<Scope>(() => {
    if (urlView.current?.scope) return urlView.current.scope
    try {
      return localStorage.getItem(SCOPE_KEY) === 'all' ? 'all' : 'mine'
    } catch {
      return 'mine'
    }
  })
  const saved = useRef<SavedView | null>(readView())
  const focusWant = useRef<Focus | null>(urlView.current ? urlView.current.focus : saved.current?.focus || null)
  const focusLast = useRef<Focus | null>(focusWant.current)
  const [filters, setFilters] = useState<Filters>(() => ({
    ...DEFAULT_FILTERS,
    ...(urlView.current ? urlView.current.f : saved.current?.f || {}),
  }))
  const [presets, setPresets] = useState<SavedPreset[]>(() => readPresets(user.email))
  const [activePresetId, setActivePresetId] = useState('')
  const [linkCopied, setLinkCopied] = useState(false)
  const [exportOpen, setExportOpen] = useState(false)
  const [rows, setRows] = useState<Row[]>([])
  const [loaded, setLoaded] = useState(false)
  const keep = useRef(true) // The next render follows a new read of the graphs, not a filter changed by hand.
  const restoreWant = useRef<MapState | null>(null) // a chat question's view, waiting for the map to draw it
  const [freshness, setFreshness] = useState('')
  const [progress, setProgress] = useState('')
  // A message to the person: a headline, a short body, and whether something did not work (Notice.tsx).
  const [note, setNoteRaw] = useState<{ head: string; body?: string; problem?: boolean } | null>(null)
  const setNote = (head: string, body?: string, problem = false) => setNoteRaw(head ? { head, body, problem } : null)
  const [nodeNote, setNodeNote] = useState('')
  const [typeCount, setTypeCount] = useState<number | null>(null)
  const [snap, setSnap] = useState<Snapshot>(EMPTY)
  const [selected, setSelected] = useState<Item | null>(null)
  // Two members of a Virtual World selected together (Shift-click the second), and their tie.
  const [pair, setPair] = useState<Pair | null>(null)
  // The mermaid-diagram node shown in the whole window, if any.
  const [diagram, setDiagram] = useState<{ graphId: string; nodeId: string; title: string } | null>(null)
  const closeDiagram = useCallback(() => setDiagram(null), [])
  // The node shown in the panel at the right by its type's own renderer, if any (viewRules.ts).
  const [preview, setPreview] = useState<{ graphId: string; nodeId: string; world: string; title: string; type: string; full: boolean } | null>(null)
  const closePreview = useCallback(() => setPreview(null), [])
  const [, bump] = useState(0)
  const [zoomZ, setZoomZ] = useState(1)
  const [sw, setSw] = useState({ rate: true, meta: true, sem: true })
  const [pulseMode, setPulseMode] = useState<PulseMode>(readPulseMode)
  const [speed, setSpeed] = useState('8')
  const [from, setFrom] = useState('0')
  const [tagOpen, setTagOpen] = useState(false)
  const [catOpen, setCatOpen] = useState(false)
  const [menu, setMenu] = useState<{ g: GraphItem; node: NodeItem | null; x: number; y: number } | null>(null)
  const [dialog, setDialog] = useState<DialogSpec | null>(null)
  const [refreshing, setRefreshing] = useState(false)
  const [bulkOpen, setBulkOpen] = useState(false)
  // A graph with a flow node opens its flow in the right-hand panel when it, or one of its nodes, is
  // clicked. Closed by hand, it stays closed until something is clicked again.
  const [flowClosed, setFlowClosed] = useState<string | null>(null)
  // The chat on the left. Once opened it stays mounted, so closing it keeps the conversation.
  const [chat, setChat] = useState<'never' | 'open' | 'closed'>('never')
  // An open chat sits beside the map, not over it: the map, the head and the dock move right (index.css .chatside).
  useEffect(() => {
    const root = document.getElementById('root')
    root?.classList.toggle('chatside', chat === 'open')
    return () => root?.classList.remove('chatside')
  }, [chat])
  const flowGraph = selected?.kind === 'g' ? selected : selected?.kind === 'n' ? selected.parent : null
  const flowOf =
    flowGraph && isFlowGraph(flowGraph.types) && flowClosed !== flowGraph.id
      ? { graph: flowGraph, step: selected?.kind === 'n' ? selected.nid : null }
      : null

  const [worlds, setWorlds] = useState<string[]>(() => readWorlds(user))
  // Graphs of the type history-line (they hold a history-line header node).
  const [historyIds, setHistoryIds] = useState<Set<string>>(() => new Set())
  // Graphs shown as cards instead of a network (lib/cards.ts), chosen in the context menu.
  const [cardIds, setCardIds] = useState<Set<string>>(() => readCards())
  const eff = useMemo(() => reconcile(filters, rows, worlds), [filters, rows, worlds])
  const effRef = useRef(eff)
  effRef.current = eff
  const [rulesOpen, setRulesOpen] = useState(false)
  const [grantsOpen, setGrantsOpen] = useState(false)
  const [outlookRules, setOutlookRules] = useState<OutlookRule[]>(BUILTIN_OUTLOOK_RULES)
  const outlookGraph = useMemo(() => findOutlookGraph(rows, eff.world), [rows, eff.world])

  // Where a clicked node of each type opens: read from the rules graph at start and after every
  // refresh (rows change, and Refresh has emptied the graph cache). Unreadable: the reserve in code.
  useEffect(() => {
    let live = true
    loadGraph(user, RULES_GRAPH_ID)
      .then((g) => {
        if (live) applyRules(readRules(g.nodes))
      })
      .catch(() => {
        if (live) applyRules(null)
      })
    return () => {
      live = false
    }
  }, [user, rows])

  // Per-World Node Outlook rules: read from this World's #GARNET-OUTLOOK graph when present.
  useEffect(() => {
    if (!outlookGraph) {
      setOutlookRules(BUILTIN_OUTLOOK_RULES)
      return
    }
    let live = true
    loadGraph(user, outlookGraph.id)
      .then((g) => {
        if (live) setOutlookRules(mergeOutlookRules(readOutlookRules(g.nodes)))
      })
      .catch(() => {
        if (live) setOutlookRules(BUILTIN_OUTLOOK_RULES)
      })
    return () => {
      live = false
    }
  }, [user, outlookGraph, rows])

  useEffect(() => {
    engine?.setOutlookRules(outlookRules)
  }, [engine, outlookRules])

  /* ---------- text search of the map ---------- */
  // searchQ is the search that is on; found is the server's answer to it. The map then keeps only
  // the graphs that contain the text, on top of the filters.
  const [searchQ, setSearchQ] = useState('')
  const [found, setFound] = useState<Found | null>(null)
  const [searchBusy, setSearchBusy] = useState(false)
  const [searchErr, setSearchErr] = useState('')
  const foundRef = useRef(found)
  foundRef.current = found
  // The graphs the map shows: the filters' graphs, and of those the ones a search found.
  const shownFor = (rs: Row[], f: Filters): Row[] => {
    const base = shownRows(rs, f)
    const fd = foundRef.current
    return fd ? base.filter((r) => fd.ids.has(r.id)) : base
  }
  // The search field is offered once meta areas are chosen (architect 2026-11-18): it searches the
  // graphs on the map, and with nothing chosen that is the whole collection.
  const canSearch = eff.tags.length > 0 || (eff.cats || []).length > 0
  useEffect(() => {
    if (!canSearch && searchQ) setSearchQ('')
  }, [canSearch, searchQ])
  // The graphs to search: what the filters show. A changed map is searched again.
  const searchIds = useMemo(() => (searchQ ? shownRows(rows, eff).filter((r) => !r.virtual).map((r) => r.id).join(',') : ''), [searchQ, rows, eff])
  useEffect(() => {
    setSearchErr('')
    if (!searchQ) {
      setFound(null)
      setSearchBusy(false)
      return
    }
    const ids = searchIds ? searchIds.split(',') : []
    if (!ids.length) {
      setFound({ q: searchQ, ids: new Set(), nodes: new Map(), of: 0, partial: false, suggestions: [], suggestionNote: null })
      setSearchBusy(false)
      return
    }
    let stale = false
    setSearchBusy(true)
    searchText(user, scope, searchQ, ids)
      .then((a) => {
        if (stale) return
        const nodes = new Map<string, Set<string>>()
        for (const m of a.matched) nodes.set(m.graphId, new Set(m.nodeIds))
        setFound({ q: a.query, ids: new Set(a.matched.map((m) => m.graphId)), nodes, of: ids.length, partial: a.partial, suggestions: a.suggestions || [], suggestionNote: a.suggestionNote ?? null })
        setSearchBusy(false)
      })
      .catch((e) => {
        if (stale) return
        setFound(null)
        setSearchBusy(false)
        setSearchErr('The search did not go through: ' + ((e as Error)?.message || 'unknown error'))
      })
    return () => {
      stale = true
    }
  }, [searchQ, searchIds, user, scope])
  useEffect(() => {
    engine?.setFound(found ? found.nodes : null)
  }, [engine, found])
  // The search trace: the graphs a search found keep a colour that fades over the days.
  const [traces, setTraces] = useState<Traces>(() => readTraces(user.email, Date.now()))
  useEffect(() => setTraces(readTraces(user.email, Date.now())), [user.email])
  useEffect(() => {
    if (found && found.ids.size) setTraces((had) => addTraces(user.email, had, found.ids, found.q, Date.now()))
  }, [found, user.email])
  useEffect(() => {
    engine?.setTrace(traces)
  }, [engine, traces])
  // Interest marks: nodes marked as interesting through the context menu ripple in teal.
  const [interests, setInterests] = useState<Interests>(() => readInterests(user.email))
  useEffect(() => setInterests(readInterests(user.email)), [user.email])
  useEffect(() => {
    engine?.setInterest(interests)
  }, [engine, interests])

  // The graphs the map draws now, for the pulse layer (the drawing effect below works out its own).
  const pulseOn = pulseMode !== 'off'
  // eslint-disable-next-line react-hooks/exhaustive-deps -- shownFor reads found through a ref
  // Virtual World members have no version history on the server, so the pulse layer leaves them out.
  const shownNow = useMemo(() => (pulseOn ? shownFor(rows, eff).filter((r) => !r.virtual) : NO_ROWS), [pulseOn, rows, eff, found])
  const rowsRef = useRef(rows)
  rowsRef.current = rows
  const userRef = useRef(user)
  userRef.current = user
  const scopeRef = useRef(scope)
  scopeRef.current = scope
  const onSignOutRef = useRef(onSignOut)
  onSignOutRef.current = onSignOut

  /* ---------- the canvas ---------- */
  useEffect(() => {
    const e = new Engine(cvRef.current!, {
      onSnapshot: setSnap,
      onPair: setPair,
      onSelect: (d, byUser) => {
        setSelected(d)
        setFlowClosed(null)
        setMenu(null)
        // A clicked diagram node opens in the whole window; a restored view only selects it.
        const view = byUser && d?.kind === 'n' ? nodeView(d.type) : null
        // The whole window: a diagram in the diagram view (zoom and pan), any other type by its renderer.
        const asDiagram = view === 'full' && d?.kind === 'n' && d.type === 'mermaid-diagram'
        setDiagram(asDiagram && d?.kind === 'n' ? { graphId: d.parent.id, nodeId: d.nid, title: d.label } : null)
        // A clicked node of a type with a rule opens by its own renderer; any other choice closes it.
        setPreview(view && !asDiagram && d?.kind === 'n' ? { graphId: d.parent.id, nodeId: d.nid, world: d.parent.world, title: d.label, type: d.type, full: view === 'full' } : null)
      },
      // A Virtual World member is not a graph on the server: nothing to rename, delete, move or share.
      onContext: (g, x, y, node) => {
        if (!g.virtual) setMenu({ g, node, x, y })
      },
      onZoom: setZoomZ,
      onFocus: (focus) => {
        focusLast.current = focus
        storeView({ f: effRef.current, focus })
      },
      onUserMove: () => (focusWant.current = null),
    })
    setEngine(e)
    if (import.meta.env.DEV) (window as unknown as { __garnet: Engine }).__garnet = e // for inspection while developing
    return () => e.destroy()
  }, [])
  useEffect(() => {
    if (!engine) return
    engine.showMeta = sw.meta
    engine.showSem = sw.sem
  }, [engine, sw])
  useEffect(() => {
    if (engine) engine.speed = +speed || 8
  }, [engine, speed])
  const pulse = usePulse(engine, user, shownNow, pulseMode)
  // Nodes are drawn only with a meta area or a node type chosen; only then can a node pulse.
  const nodePulse = useNodePulse(engine, user, shownNow, eff.updFrom, eff.updTo, pulseOn && !!(eff.tags.length || (eff.cats || []).length || eff.type !== '*'))

  /* ---------- reading the graphs ---------- */
  const loadToken = useRef(0)
  const refresh = useCallback(async () => {
    const u = userRef.current
    const sc = scopeRef.current
    setNote('')
    clearCaches()
    const mine = ++loadToken.current
    const had = rowsRef.current.length > 0
    setRefreshing(true)
    if (!had) setProgress('Loading graphs from VEGR.AI…')
    try {
      const { rows: got, worlds: ws } = await loadIndex(u, sc)
      if (mine !== loadToken.current) return
      // Virtual Worlds are read after the real graphs and kept apart from the saved copy. When they
      // cannot be read, the real graphs are shown without them.
      let virt: { rows: Row[]; worlds: string[] } = { rows: [], worlds: [] }
      try {
        if (u) virt = await loadVirtualWorlds(u, sc)
      } catch {
        /* no Virtual Worlds this time */
      }
      try {
        if (u) setHistoryIds(new Set(await loadHistoryGraphIds(u, sc)))
      } catch {
        /* no history lines this time */
      }
      if (mine !== loadToken.current) return
      writeCache(sc, u, got)
      writeWorlds(u, ws)
      setWorlds([...ws, ...virt.worlds])
      setFreshness('read ' + stamp(Date.now()))
      keep.current = true
      setRows([...got, ...virt.rows])
      setLoaded(true)
    } catch (e) {
      if (mine !== loadToken.current) return
      if ((e as McpError)?.status === 401) return onSignOutRef.current()
      const msg = (e as Error)?.message
      setNote('VEGR.AI could not be reached.', (had ? 'Showing the copy saved in this browser.' : 'Showing only the largest meta areas from 13 Nov 2026.') + (msg ? ' (' + msg.slice(0, 160) + ')' : ''), true)
    } finally {
      if (mine === loadToken.current) {
        setRefreshing(false)
        setProgress('')
      }
    }
  }, [])

  // On start, and whenever the scope or the signed-in person changes: the saved copy first, then the live list.
  useEffect(() => {
    const c = readCache(scope, user)
    keep.current = true
    if (c) {
      setRows(c.rows)
      setLoaded(true)
      setFreshness('saved ' + stamp(c.at))
    } else {
      setRows([])
      setLoaded(false)
      setFreshness('')
    }
    refresh()
  }, [scope, user, refresh])

  /* ---------- drawing what the filters choose ---------- */
  const renderToken = useRef(0)
  const effKey = JSON.stringify({ ...eff, find: '' })
  useEffect(() => {
    if (!engine) return
    const f = effRef.current
    const keepView = keep.current
    keep.current = false
    const mine = ++renderToken.current
    const ty = f.type === '*' ? '' : f.type
    setNodeNote('')
    setTypeCount(null)
    const shown = shownFor(rows, f)
    engine.build(shown, null, f.type, f.only, !loaded)
    const wantNodes = !!(shown.length && (f.tags.length || (f.cats || []).length || ty || f.graph))
    placeRestore(engine, restoreWant, shown, !wantNodes)
    if (!shown.length) return
    // Back to the remembered place, or keep the picture where it is, or frame the result.
    const settle = () => {
      if (keepView && focusWant.current) {
        engine.restoreFocus(focusWant.current, () => (focusWant.current = null))
        return
      }
      // Every filter chosen by hand frames what it shows (architect 2026-11-21); a refresh keeps the picture.
      if (!(keepView && engine.viewSet)) engine.fitView()
    }
    settle()
    if (!f.tags.length && !(f.cats || []).length && !ty && !f.graph) return
    // Virtual World members hold no nodes on the server: nothing to ask for.
    if (shown.every((r) => r.virtual)) return
    // One request per chosen meta area (a graph under two of them is fetched twice). With only a
    // node type chosen: one request for every graph that holds that type, in any meta area.
    setNodeNote('loading nodes…')
    const u = userRef.current
    const sc = scopeRef.current
    const asks = f.tags.length && !f.graph ? f.tags : ['']
    // Ask for the graphs that are SHOWN, not for everything the meta area or node type covers:
    // the other filters (World, dates, published …) have already made the selection small.
    const ids = shown.filter((r) => !r.virtual).map((r) => r.id)
    Promise.all(asks.map((tag) => loadNodes(u, sc, tag, ty, ids)))
      .then((parts) => {
        if (mine !== renderToken.current) return
        const detail = Object.assign({}, ...parts)
        let typeHits = 0
        if (ty) {
          for (const g of Object.values(detail as Record<string, { nodes: KgNode[] }>)) {
            for (const n of g.nodes) if (n.type === ty) typeHits++
          }
        }
        setTypeCount(ty ? typeHits : null)
        setNodeNote('')
        engine.build(shown, detail, f.type, f.only, !loaded)
        placeRestore(engine, restoreWant, shown, true)
        settle()
        // Task colours: read each graph with tasks once (kept for the session).
        for (const id of engine.graphsWithTasks())
          loadGraph(u, id)
            .then((g) => {
              if (mine !== renderToken.current) return
              const by: Record<string, unknown> = {}
              for (const n of g.nodes) if (n.metadata && n.metadata.status != null) by[n.id] = n.metadata.status
              engine.setTaskStatus(id, by)
            })
            .catch(() => {})
        // History lines: graphs holding a history-line header node; events carry metadata.year and lane.
        // The index brings year, lane and the header's lanes with the nodes (MCP server, 2026-11-21),
        // so the time axis is set here, in the same moment the nodes are drawn: no second read, and
        // no wait for the list of history graphs. A graph whose rows lack them (an older server)
        // is read whole, as before.
        const drawn = new Set<string>()
        for (const [id, g] of Object.entries(detail as Record<string, { nodes: KgNode[] }>)) {
          const head = g.nodes.find((n) => n.type === HISTORY_TYPE)
          if (!head || !Array.isArray(head.lanes)) continue
          const by: Record<string, { year: number; lane: string }> = {}
          for (const n of g.nodes) if (typeof n.year === 'number') by[n.id] = { year: n.year, lane: String(n.lane ?? '') }
          engine.setHistory(id, by, head.lanes)
          drawn.add(id)
        }
        for (const id of engine.graphsWithHistory(historyIds).filter((x) => !drawn.has(x)))
          loadGraph(u, id)
            .then((g) => {
              if (mine !== renderToken.current) return
              const by: Record<string, { year: number; lane: string }> = {}
              let lanes: { key: string; name: string; color?: string }[] = []
              for (const n of g.nodes) {
                if (n.type === HISTORY_TYPE) {
                  const ls = n.metadata?.lanes
                  if (Array.isArray(ls)) lanes = ls.filter((l) => l && typeof l === 'object').map((l) => ({ key: String((l as { key?: unknown }).key ?? ''), name: String((l as { name?: unknown }).name ?? (l as { key?: unknown }).key ?? ''), color: typeof (l as { color?: unknown }).color === 'string' ? String((l as { color?: unknown }).color) : undefined }))
                  continue
                }
                const y = n.metadata?.year
                if (typeof y === 'number') by[n.id] = { year: y, lane: String(n.metadata?.lane ?? '') }
              }
              engine.setHistory(id, by, lanes)
            })
            .catch(() => {})
        // Project timelines (2026-11-22): graphs holding a project-timeline node. Their dates are
        // in metadata, which the index does not bring, so each is read whole once (kept for the session).
        for (const [id, g] of Object.entries(detail as Record<string, { nodes: KgNode[] }>)) {
          if (!g.nodes.some((n) => n.type === PT_TYPE)) continue
          loadGraph(u, id)
            .then((full) => {
              if (mine !== renderToken.current) return
              engine.setProjectTimeline(id, full.nodes)
            })
            .catch(() => {})
        }
        // Milestone plans (2026-11-26): graphs holding a milepael-start node. The plan is drawn from
        // the node types and the edges, and a milestone's status is in metadata: read each whole once.
        for (const [id, g] of Object.entries(detail as Record<string, { nodes: KgNode[] }>)) {
          if (!g.nodes.some((n) => n.type === MP_START)) continue
          loadGraph(u, id)
            .then((full) => {
              if (mine !== renderToken.current) return
              engine.setMilestonePlan(id, full.nodes, full.edges || [])
            })
            .catch(() => {})
        }
        // Card view (2026-11-22): a graph the person chose to see as cards is read whole, as its
        // dates are in metadata; a project timeline keeps its own drawing.
        for (const [id, g] of Object.entries(detail as Record<string, { nodes: KgNode[] }>)) {
          if (!cardIds.has(id) || g.nodes.some((n) => n.type === PT_TYPE || n.type === MP_START)) continue
          loadGraph(u, id)
            .then((full) => {
              if (mine !== renderToken.current) return
              engine.setCards(id, full.nodes)
            })
            .catch(() => {})
        }
        // Course step icons (video, PDF or text): read each course graph once, the same way.
        for (const id of engine.graphsWithCourseSteps())
          loadGraph(u, id)
            .then((g) => {
              if (mine !== renderToken.current) return
              const by: Record<string, string> = {}
              for (const n of g.nodes) if (n.type === 'kurs-steg') by[n.id] = iconKey(n)
              engine.setNodeIcons(id, by)
            })
            .catch(() => {})
      })
      .catch((e) => {
        if (mine !== renderToken.current) return
        restoreWant.current = null
        setNodeNote('')
        const msg = (e as Error)?.message || 'unknown error'
        // The server's own sentence says it best; its error code and the advice for programs are left out.
        const max = /more than (\d+) graphs/.exec(msg)?.[1]
        setNote(
          'The nodes inside the graphs could not be loaded.',
          max
            ? `${f.tags.length ? 'That meta area' : 'That node type'} covers more than ${max} graphs; node lists are returned for at most ${max} graphs at a time.`
            : msg.replace(/^[A-Z_]+:\s*/, '').slice(0, 200),
          true,
        )
      })
  }, [engine, rows, loaded, effKey, found, historyIds, cardIds])

  /* ---------- a chat question's view, set back on the map ---------- */
  function restoreView(st: MapState) {
    engine?.pause()
    // A view to go back to has no text search in it; one that is on would hide graphs of that view.
    if (searchQ) setSearchQ('')
    const next: Filters = { ...DEFAULT_FILTERS, ...st.filters, find: '' }
    const same = st.scope === scope && JSON.stringify({ ...next, find: '' }) === effKey
    restoreWant.current = st
    keep.current = false
    focusWant.current = null
    storeView({ f: next, focus: null })
    if (st.scope !== scope) {
      try {
        localStorage.setItem(SCOPE_KEY, st.scope)
      } catch {
        /* storage blocked */
      }
      setScope(st.scope)
    }
    setFilters(next)
    // Nothing to redraw: set the slider and the click on what is there now.
    if (same && engine) placeRestore(engine, restoreWant, shownRows(rows, eff), true)
  }

  // Show on the map, for a graph a chat answer made or changed: kept in view if it is already
  // there, otherwise the filters show its World and its meta areas. Then it is selected and the map moves to it.
  function showGraph(id: string): boolean {
    const row = rows.find((r) => r.id === id)
    if (!row || !engine) return false
    const { find: _find, ...current } = eff
    void _find
    const visible = shownRows(rows, eff).some((r) => r.id === id)
    restoreView({
      scope,
      // Hidden by the filters: its World and its own meta areas, so the map shows the graph among its
      // own topics (architect's choice 2026-11-17), not the whole World.
      filters: visible ? current : { ...current, ...DEFAULT_FILTERS, world: row.world, tags: row.tags, only: current.only },
      sel: { kind: 'g', id },
      zoom: true,
    })
    return true
  }

  /* ---------- filters changed by hand ---------- */
  function changeFilters(p: Partial<Filters>) {
    engine?.pause()
    const next = { ...filters, ...p }
    // Any other filter chosen by hand ends "Show only this graph" (architect 2026-11-21: changing the
    // World kept showing the one graph, because the one graph overrides every other filter).
    if (filters.graph && !('graph' in p)) next.graph = ''
    // Choosing a node type shows only nodes of that type inside each graph; the box can still be unticked.
    if (p.type && p.type !== '*' && p.type !== filters.type && p.only === undefined) next.only = true
    keep.current = false
    focusWant.current = null
    setActivePresetId('')
    storeView({ f: next, focus: null })
    setFilters(next)
  }
  function onSavePreset() {
    const suggested =
      (eff.tags[0] ? eff.tags[0].replace(/^#/, '') : eff.world !== '*' ? eff.world : 'View') +
      (eff.type !== '*' ? ` · ${eff.type}` : '')
    setDialog({
      title: 'Save current view',
      text: 'Saves your active filters, scope, and zoom so you can return in one click.',
      input: suggested,
      ok: 'Save view',
      run: async (name) => {
        const clean = (name || '').trim()
        if (!clean) throw new Error('Please enter a name for the view.')
        const item: SavedPreset = {
          id: crypto.randomUUID(),
          name: clean,
          scope,
          f: compactFilters(eff),
          focus: focusLast.current,
        }
        const next = [item, ...presets]
        writePresets(user.email, next)
        setPresets(next)
        setActivePresetId(item.id)
        setDialog(null)
      },
    })
  }
  function onSelectPreset(id: string) {
    setActivePresetId(id)
    if (!id) return
    const p = presets.find((x) => x.id === id)
    if (!p) return
    const next: Filters = { ...DEFAULT_FILTERS, ...p.f }
    keep.current = !!p.focus
    focusWant.current = p.focus
    focusLast.current = p.focus
    storeView({ f: next, focus: p.focus })
    if (p.scope !== scope) {
      try {
        localStorage.setItem(SCOPE_KEY, p.scope)
      } catch {
        /* storage blocked */
      }
      setScope(p.scope)
    }
    setFilters(next)
  }
  function onDeletePreset(id: string) {
    const next = presets.filter((x) => x.id !== id)
    writePresets(user.email, next)
    setPresets(next)
    if (activePresetId === id) setActivePresetId('')
  }
  async function onCopyLink() {
    const url = buildShareUrl(scope, eff, focusLast.current)
    try {
      await navigator.clipboard.writeText(url)
      setLinkCopied(true)
      setTimeout(() => setLinkCopied(false), 2000)
    } catch {
      setNote('Shareable link', url)
    }
  }
  const hasFilters = useMemo(() => Object.keys(compactFilters(eff)).length > 0, [eff])
  function onResetFilters() {
    keep.current = false
    focusWant.current = null
    setActivePresetId('')
    storeView({ f: DEFAULT_FILTERS, focus: null })
    setFilters(DEFAULT_FILTERS)
    setNote('')
  }
  const scopedForTypes = useMemo(() => shownRows(rows, { ...eff, type: '*' }), [rows, eff])
  const scopedForTags = useMemo(() => shownRows(rows, { ...eff, tags: [] }), [rows, eff])
  const scopedForCats = useMemo(() => shownRows(rows, { ...eff, cats: [] }), [rows, eff])
  const scopedForYears = useMemo(() => shownRows(rows, { ...eff, year: '*', since: '*' }), [rows, eff])
  const scopedForCreatedBy = useMemo(() => shownRows(rows, { ...eff, createdBy: '*' }), [rows, eff])
  const types = useMemo(() => typeList(scopedForTypes, eff.find), [scopedForTypes, eff.find])
  // Typing narrows the list. When exactly one type is left, it is chosen.
  function onFind(text: string) {
    const names = typeList(scopedForTypes, text).names
    if (names.length === 1 && text.trim() && eff.type !== names[0]) changeFilters({ find: text, type: names[0] })
    else {
      const next = { ...filters, find: text }
      storeView({ f: next, focus: focusWant.current })
      setFilters(next)
    }
  }
  const typeOptions: Option[] = useMemo(() => {
    const count = new Map(types.all)
    const q = eff.find.trim()
    const first: Option = {
      value: '*',
      label: types.all.length ? (q ? `Any (${types.names.length} of ${types.all.length} types match)` : 'Any') : 'Any (not loaded)',
    }
    // The chosen type stays in the list even when the text or other filters narrow it out.
    const shown = eff.type !== '*' && !types.names.includes(eff.type) ? [eff.type, ...types.names] : types.names
    return [first, ...shown.map((t) => ({ value: t, label: `${t} (${count.get(t) ?? 0})` }))]
  }, [types, eff.find, eff.type])
  const tags = useMemo(() => tagCounts(scopedForTags), [scopedForTags])
  const yearOpts = useMemo(() => {
    const opts = yearOptions(scopedForYears)
    if (eff.year !== '*' && !opts.some((o) => o.value === eff.year)) {
      return [opts[0], { value: eff.year, label: `${eff.year} (0)` }, ...opts.slice(1)]
    }
    return opts
  }, [scopedForYears, eff.year])
  const sinceOpts = useMemo(() => {
    const opts = sinceOptions(scopedForYears)
    if (eff.since !== '*' && !opts.some((o) => o.value === eff.since)) {
      return [opts[0], { value: eff.since, label: `From ${eff.since}` }, ...opts.slice(1)]
    }
    return opts
  }, [scopedForYears, eff.since])
  const createdByOpts = useMemo(() => {
    const opts = createdByOptions(scopedForCreatedBy)
    if (eff.createdBy && eff.createdBy !== '*' && !opts.some((o) => o.value === eff.createdBy)) {
      return [opts[0], { value: eff.createdBy, label: `${eff.createdBy} (0)` }, ...opts.slice(1)]
    }
    return opts
  }, [scopedForCreatedBy, eff.createdBy])
  const tagLabel = !eff.tags.length ? 'All' : eff.tags.length === 1 ? eff.tags[0] : eff.tags.length + ' chosen'
  const cats = useMemo(() => categoryCounts(scopedForCats), [scopedForCats])
  const chosenCats = eff.cats || []
  const catLabel = !chosenCats.length ? 'All' : chosenCats.length === 1 ? chosenCats[0] : chosenCats.length + ' chosen'

  // "Play from": the first graph, or the first graph of each later year.
  const fromOptions: Option[] = useMemo(() => {
    const out: Option[] = [{ value: '0', label: 'the first graph' }]
    if (!engine || !snap.dated) return out
    const seen = new Set<number>()
    for (const g of engine.graphs) {
      if (!g.t) continue
      const y = new Date(g.t).getFullYear()
      if (seen.has(y)) continue
      seen.add(y)
      if (g.order === 0) continue
      out.push({ value: String(y), label: String(y) })
    }
    return out
  }, [engine, snap.N, snap.dated, rows, effKey]) // eslint-disable-line react-hooks/exhaustive-deps
  const fromValue = fromOptions.some((o) => o.value === from) ? from : '0'
  function fromK(v: string) {
    if (!engine || v === '0') return 0
    const g = engine.graphs.find((x) => x.t && String(new Date(x.t).getFullYear()) === v)
    return g ? g.order : 0
  }

  /* ---------- actions on a graph ---------- */
  function askRename(g: GraphItem) {
    setMenu(null)
    setDialog({
      title: 'Rename graph',
      text: `New title for “${g.title}”:`,
      input: g.title,
      ok: 'Rename',
      run: async (raw) => {
        const v = raw.trim()
        if (!v) throw plain('The title cannot be empty.')
        if (v !== g.title) {
          const row = rowsRef.current.find((r) => r.id === g.id)
          await renameGraph(user, g.id, v)
          g.title = v
          if (row) row.title = v
          writeCache(scope, user, rowsRef.current)
          bump((n) => n + 1)
        }
        setDialog(null)
      },
    })
  }
  // One meta area more on this one graph. The graph is read fresh first, because the server
  // replaces the whole meta-area string; the tags it already has stay exactly as written.
  function askMetaArea(g: GraphItem) {
    setMenu(null)
    const has = rowsRef.current.find((r) => r.id === g.id)?.tags || []
    setDialog({
      title: 'Add meta area',
      text: `${has.length ? `“${g.title}” has ${has.join(' ')}.` : `“${g.title}” has no meta area.`} Type one to add, or choose from the list. The graph gets a new version.`,
      input: '',
      inputLabel: 'Meta area',
      placeholder: '#METAAREA',
      suggest: tags.map((t) => t[0]).filter((t) => !has.includes(t)),
      ok: 'Add',
      run: async (raw) => {
        const tag = normTag(raw)
        if (!tag) throw plain('Type a meta area or choose one from the list.')
        const next = withTag(await readMetaArea(user, g.id), tag)
        if (next == null) throw plain(`“${g.title}” already has ${tag}.`)
        const stored = await writeMetaArea(user, g.id, next)
        const rowsNext = rowsRef.current.map((r) => (r.id === g.id ? { ...r, tags: parseTags(stored) } : r))
        writeCache(scope, user, rowsNext)
        keep.current = true
        setRows(rowsNext)
        setDialog(null)
        setNote(`${tag} added to “${g.title}”.`)
      },
    })
  }
  // A graph moves into another World's own storage, from the shared storage or from the World it is in.
  // Id and links stay; the original goes to the trash of the store it came from for 30 days.
  function askMove(g: GraphItem) {
    setMenu(null)
    const here = g.world || SHARED
    setDialog({
      title: 'Move to World',
      text: `Move “${g.title}” from ${here} into the World’s own storage below? Its id, links and version history stay; the copy in ${here} goes to the trash there for 30 days.`,
      choices: worlds.filter((w) => w !== g.world).map((w) => ({ value: w, label: w })),
      ok: 'Move',
      run: async (to) => {
        if (!to) throw plain('Choose a World.')
        const world = await moveGraphToWorld(user, g.id, to)
        const next = rowsRef.current.map((r) => (r.id === g.id ? { ...r, world } : r))
        writeCache(scope, user, next)
        keep.current = true
        setRows(next)
        setDialog(null)
        setNote(`“${g.title}” is now in ${world}.`)
      },
    })
  }
  // Share a World's graph with another World (or back to Vegvisr.org Plattform): its members may
  // read it, or read and change it. The graph stays where it is.
  function askShare(g: GraphItem) {
    setMenu(null)
    const row = rowsRef.current.find((r) => r.id === g.id)
    const now = row?.sharedWith || []
    const how = (m: string) => (m === 'write' ? 'read and write' : 'read only')
    const displayWorld = (w: string) => (w === PLATFORM_WORLD ? `${SHARED} (${PLATFORM_WORLD})` : w)
    const others = [
      ...(g.world && g.world !== PLATFORM_WORLD ? [PLATFORM_WORLD] : []),
      ...worlds.filter((w) => w !== g.world && w !== PLATFORM_WORLD),
    ]
    const choices = [
      ...others.flatMap((w) => [
        { value: `share|${w}|read`, label: `Share with ${displayWorld(w)} — read only` },
        { value: `share|${w}|write`, label: `Share with ${displayWorld(w)} — read and write` },
      ]).filter((c) => {
        const [, w, m] = c.value.split('|')
        return !now.some((s) => s.world === w && s.mode === m)
      }),
      ...now.map((s) => ({ value: `stop|${s.world}|`, label: `Stop sharing with ${displayWorld(s.world)}` })),
    ]
    setDialog({
      title: 'Share with World',
      text:
        `“${g.title}” stays in ${g.world}. ` +
        (now.length ? `It is shared with ${now.map((s) => `${displayWorld(s.world)} (${how(s.mode)})`).join(', ')}. ` : 'It is shared with no other World. ') +
        'Choose what to change:',
      choices,
      ok: 'Apply',
      run: async (v) => {
        const [act, w, m] = v.split('|')
        if (!w) throw plain('Choose a World.')
        const shares = act === 'stop' ? await unshareGraph(user, g.id, w) : await shareGraph(user, g.id, w, m === 'write' ? 'write' : 'read')
        const next = rowsRef.current.map((r) => {
          if (r.id !== g.id) return r
          const { sharedWith: _old, ...rest } = r
          return shares.length ? { ...rest, sharedWith: shares } : rest
        })
        writeCache(scope, user, next)
        keep.current = true
        setRows(next)
        setDialog(null)
        setNote(act === 'stop' ? `“${g.title}” is no longer shared with ${displayWorld(w)}.` : `“${g.title}” is shared with ${displayWorld(w)} (${how(m)}).`)
      },
    })
  }
  function askDelete(g: GraphItem) {
    setMenu(null)
    setDialog({
      title: 'Delete graph',
      text: `Delete “${g.title}” with its ${g.n || 0} nodes? It goes to the trash and can be brought back for 30 days. After that it is gone.`,
      ok: 'Delete',
      danger: true,
      run: async () => {
        await deleteGraph(user, g.id)
        const title = g.title
        if (selected && (selected === g || (selected.kind === 'n' && selected.parent === g))) engine?.select(null)
        const left = rowsRef.current.filter((r) => r.id !== g.id)
        writeCache(scope, user, left)
        keep.current = true
        setRows(left)
        setDialog({
          title: 'Deleted',
          text: `“${title}” is in the trash for 30 days.`,
          ok: 'Undo',
          cancel: 'Close',
          run: async () => {
            await restoreGraph(user, g.id)
            setDialog(null)
            refresh()
          },
        })
      },
    })
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenu(null)
    }
    const onDown = (e: PointerEvent) => {
      if (!(e.target as Element)?.closest?.('.ctx')) setMenu(null)
    }
    document.addEventListener('keydown', onKey)
    document.addEventListener('pointerdown', onDown)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('pointerdown', onDown)
    }
  }, [])

  /* ---------- what the head says ---------- */
  let stat: string
  if (progress && !rows.length) stat = progress
  else if (snap.skeleton) stat = `${snap.hubCount} largest meta areas · waiting for graphs`
  else if (!snap.N) stat = rows.length ? 'No graphs match these filters' : 'No graphs to show'
  else
    stat =
      (snap.dated && snap.cur?.t ? monthOf(snap.cur.t) + ' · ' : '') +
      `${snap.kk} of ${snap.N} graphs · ${snap.nodesShown.toLocaleString()} of ${snap.nodesTotal.toLocaleString()} nodes · ${snap.hubsShown} meta areas` +
      (eff.type !== '*' && typeCount !== null ? ` · ${typeCount.toLocaleString()} ${eff.type}` : '') +
      (nodeNote ? ' · ' + nodeNote : freshness ? ' · ' + freshness : '')

  // The history line's lane names stay right of the info panels, or at the edge when folded away.
  useEffect(() => {
    engine?.setLeftPanels(panelsHidden ? 0 : 364)
  }, [engine, panelsHidden])

  return (
    <>
      <canvas ref={cvRef} className="net" aria-label="Network of knowledge graphs and meta areas" />

      <div className="head">
        <Brand />
        <div className="stat">{stat}</div>
        <div className="ver" title={`Built ${new Date(__BUILD_TIME__).toLocaleString()} from commit ${__BUILD_COMMIT__}`}>
          Version {__BUILD_COMMIT__} · {new Date(__BUILD_TIME__).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}
        </div>
        {canSearch && (
          <SearchBar active={searchQ} busy={searchBusy} found={found} error={searchErr} onSearch={setSearchQ} onClear={() => setSearchQ('')} traces={traces.size} traceDays={TRACE_DAYS} onClearTraces={() => setTraces(clearTraces(user.email))} />
        )}
        {!panelsHidden && sw.rate && <RateChart engine={engine} snap={snap} />}
        {!panelsHidden && <PulseBar mode={pulseMode} sum={pulse} nodes={nodePulse} onShow={showGraph} />}
        {note && (
          <div className="note-wrap">
            <Notice head={note.head} body={note.body} kind={note.problem ? 'problem' : 'info'}>
              <div className="notice-act">
                <button className="ghost" type="button" onClick={() => setNote('')}>
                  Close
                </button>
                {note.problem && (
                  <button className="ghost" type="button" onClick={() => refresh()}>
                    Try again
                  </button>
                )}
              </div>
            </Notice>
          </div>
        )}
      </div>

      <div className="authbar">
        {!isImpersonating() && <Recorder user={user} />}
        <button className="ghost" type="button" aria-pressed={rulesOpen} onClick={() => setRulesOpen((v) => !v)}>
          Rules
        </button>
        <button className="ghost" type="button" aria-pressed={grantsOpen} onClick={() => setGrantsOpen((v) => !v)}>
          Grants
        </button>
        <button className="ghost" type="button" aria-pressed={chat === 'open'} onClick={() => setChat(chat === 'open' ? 'closed' : 'open')}>
          Chat
        </button>
        {isImpersonating() ? (
          <ImpersonationBar user={user} />
        ) : (
          <>
            <ImpersonationBar user={user} />
            <span className="who" title={user.role || ''}>
              {user.email}
            </span>
            <button className="ghost" type="button" onClick={onSignOut}>
              Sign out
            </button>
          </>
        )}
      </div>


      {menu && (
        <ContextMenu
          graph={menu.g}
          node={menu.node}
          marked={!!menu.node && interests.has(interestKey(menu.g.id, menu.node.nid))}
          onInterest={() => {
            const n = menu.node
            if (n) setInterests((had) => toggleInterest(user.email, had, menu.g.id, n.nid, Date.now()))
            setMenu(null)
          }}
          x={menu.x}
          y={menu.y}
          onRename={() => askRename(menu.g)}
          onMetaArea={() => askMetaArea(menu.g)}
          alone={eff.graph === menu.g.id}
          onAlone={() => {
            changeFilters({ graph: eff.graph === menu.g.id ? '' : menu.g.id })
            setMenu(null)
          }}
          cards={cardIds.has(menu.g.id)}
          onCards={() => {
            const id = menu.g.id
            setCardIds((had) => {
              const next = new Set(had)
              if (next.has(id)) next.delete(id)
              else next.add(id)
              writeCards(next)
              return next
            })
            setMenu(null)
          }}
          folds={engine?.timelineFolds(menu.g.id) ?? null}
          onFoldAll={(fold) => {
            engine?.foldAll(menu.g.id, fold)
            setMenu(null)
          }}
          onDelete={() => askDelete(menu.g)}
          onMove={isSuperadmin(user) && worlds.some((w) => w !== menu.g.world) ? () => askMove(menu.g) : undefined}
          onShare={menu.g.world && !menu.g.sharedVia ? () => askShare(menu.g) : undefined}
        />
      )}
      {dialog && <Dialog spec={dialog} why={why} onClose={() => setDialog(null)} />}
      {exportOpen && (
        <ExportStories
          user={user}
          rows={shownFor(rows, eff).filter((r) => !r.virtual)}
          filters={eff}
          why={why}
          onClose={() => setExportOpen(false)}
        />
      )}
      {bulkOpen && (
        <BulkTag
          user={user}
          rows={shownFor(rows, eff).filter((r) => !r.virtual)}
          tags={tags.map((t) => t[0])}
          why={why}
          onClose={() => setBulkOpen(false)}
          onChanged={(changes) => {
            // New meta areas from the server's answers: the picture and the saved copy follow.
            const by = new Map(changes.map((c) => [c.id, c.metaArea]))
            const next = rowsRef.current.map((r) => (by.has(r.id) ? { ...r, tags: parseTags(by.get(r.id)) } : r))
            writeCache(scope, user, next)
            keep.current = true
            setRows(next)
          }}
        />
      )}
      {chat !== 'never' && (
        <ChatPanel
          user={user}
          hidden={chat !== 'open'}
          graph={flowGraph ? { id: flowGraph.id, title: flowGraph.title } : null}
          view={() => {
            const v = { scope, filters: eff, shown: shownFor(rows, eff), kk: snap.kk, selected }
            return { text: viewContext(v), line: viewLine(v), state: mapState(v) }
          }}
          onRestore={restoreView}
          graphTitle={(id) => rows.find((r) => r.id === id)?.title || null}
          graphWorld={(id) => rows.find((r) => r.id === id)?.world || null}
          onShowGraph={showGraph}
          shownCount={snap.kk}
          onClose={() => setChat('closed')}
          onWrote={() => refresh()}
        />
      )}
      {flowOf && (
        <Suspense fallback={null}>
          <FlowPanel
            user={user}
            graphId={flowOf.graph.id}
            world={flowOf.graph.world}
            title={flowOf.graph.title}
            focus={flowOf.step}
            onClose={() => setFlowClosed(flowOf.graph.id)}
          />
        </Suspense>
      )}
      {diagram && (
        <Suspense fallback={null}>
          <DiagramModal user={user} graphId={diagram.graphId} nodeId={diagram.nodeId} title={diagram.title} onClose={closeDiagram} />
        </Suspense>
      )}
      {preview && (
        <Suspense fallback={null}>
          <NodePreview user={user} graphId={preview.graphId} nodeId={preview.nodeId} world={preview.world} title={preview.title} type={preview.type} full={preview.full} onClose={closePreview} />
        </Suspense>
      )}
      {catOpen && (
        <TagPanel
          title="Categories"
          counts={cats}
          chosen={chosenCats}
          onCancel={() => setCatOpen(false)}
          onDone={(c) => {
            setCatOpen(false)
            setNote('')
            changeFilters({ cats: c })
          }}
        />
      )}
      {tagOpen && (
        <TagPanel
          counts={tags}
          chosen={eff.tags}
          onCancel={() => setTagOpen(false)}
          onDone={(t) => {
            setTagOpen(false)
            setNote('')
            changeFilters({ tags: t })
          }}
        />
      )}
      <RulesPanel
        open={rulesOpen}
        user={user}
        world={eff.world}
        outlookGraph={outlookGraph}
        rules={outlookRules}
        onClose={() => setRulesOpen(false)}
        onChanged={() => refresh()}
      />
      <GrantsPanel
        open={grantsOpen}
        user={user}
        worlds={worlds}
        activeWorld={eff.world}
        rows={rows}
        onClose={() => setGrantsOpen(false)}
        onChanged={() => refresh()}
      />
      {!panelsHidden && <OutlookLegend rules={outlookRules} onOpenRules={() => setRulesOpen(true)} />}

      <div className="bottom">
        <div className="above">
          <Card
            item={selected}
            user={user}
            N={snap.N}
            trace={(() => {
              if (selected?.kind === 'n') {
                const at = interests.get(interestKey(selected.parent.id, selected.nid))
                return at ? { text: `Marked as interesting ${traceAge(at, Date.now())}.`, color: INTEREST_COLOR } : undefined
              }
              const tr = selected?.kind === 'g' ? traces.get(selected.id) : undefined
              return tr ? { text: `Search trace: found by “${tr.q}” ${traceAge(tr.t, Date.now())}.`, color: TRACE_COLOR } : undefined
            })()}
            skeleton={snap.skeleton}
            scopeAll={scope === 'all'}
            pair={pair}
            onPickSecond={() => engine?.pickSecond()}
            onClose={() => engine?.select(null)}
            onDiagram={(n) => setDiagram({ graphId: n.parent.id, nodeId: n.nid, title: n.label })}
          />
          <div className="switches">
            <div className="switch static">Zoom {zoomZ < 10 ? zoomZ.toFixed(1) : Math.round(zoomZ)}×</div>
            <label className="switch">
              <input type="checkbox" checked={sw.rate} onChange={(e) => setSw({ ...sw, rate: e.target.checked })} /> Growth curve
            </label>
            <label className="switch">
              <input type="checkbox" checked={sw.meta} onChange={(e) => setSw({ ...sw, meta: e.target.checked })} /> Meta area links
            </label>
            <label className="switch">
              <input type="checkbox" checked={sw.sem} onChange={(e) => setSw({ ...sw, sem: e.target.checked })} /> Semantic links
            </label>
            <label className="switch" title="Rings on the graphs changed in the last 7 days, by how many saved changes each got">
              Pulse
              <select
                value={pulseMode}
                onChange={(e) => {
                  const m = e.target.value as PulseMode
                  try {
                    localStorage.setItem(PULSE_KEY, m)
                  } catch {
                    /* storage blocked */
                  }
                  setPulseMode(m)
                }}
              >
                {PULSE_MODES.map((m) => (
                  <option key={m.value} value={m.value}>
                    {m.label}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </div>
        <Dock
          hidden={panelsHidden}
          onHidden={(v) => {
            setPanelsHidden(v)
            saveHidden(v)
          }}
          snap={snap}
          filters={eff}
          onFilter={changeFilters}
          aloneTitle={eff.graph ? rows.find((r) => r.id === eff.graph)?.title || '' : ''}
          onFind={onFind}
          scope={scope}
          onScope={(s) => {
            engine?.pause()
            try {
              localStorage.setItem(SCOPE_KEY, s)
            } catch {
              /* storage blocked */
            }
            setScope(s)
          }}
          speed={speed}
          onSpeed={setSpeed}
          from={fromValue}
          fromOptions={fromOptions}
          onFrom={(v) => {
            engine?.pause()
            setFrom(v)
            engine?.setK(fromK(v))
          }}
          worldOptions={worldOptions(rows, worlds)}
          yearOptions={yearOpts}
          sinceOptions={sinceOpts}
          createdByOptions={createdByOpts}
          typeOptions={typeOptions}
          tagLabel={tagLabel}
          catLabel={catLabel}
          hasFilters={hasFilters}
          onResetFilters={onResetFilters}
          onTags={() => setTagOpen(true)}
          onCats={() => setCatOpen(true)}
          onBulkTag={() => setBulkOpen(true)}
          presets={presets}
          activePresetId={activePresetId}
          onSelectPreset={onSelectPreset}
          onSavePreset={onSavePreset}
          onDeletePreset={onDeletePreset}
          onCopyLink={onCopyLink}
          linkCopied={linkCopied}
          onExportStories={() => setExportOpen(true)}
          storyCount={typeCount}
          onPlay={() => {
            if (!engine) return
            if (engine.playing) engine.pause()
            else engine.play(fromK(fromValue))
          }}
          onSlide={(v) => {
            engine?.pause()
            engine?.setK(v)
          }}
          onRefresh={() => refresh()}
          refreshing={refreshing}
        />
      </div>
    </>
  )
}
