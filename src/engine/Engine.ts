import { forceCollide, forceLink, forceManyBody, forceSimulation, forceX, forceY, type Simulation, type SimulationLinkDatum, type SimulationNodeDatum } from 'd3-force'
import { select, type Selection } from 'd3-selection'
import 'd3-transition'
import { zoom as d3zoom, zoomIdentity, type ZoomBehavior, type ZoomTransform } from 'd3-zoom'
import { BUILTIN_OUTLOOK_RULES, resolveGraphVisual, resolveNodeVisual, type NodeShape, type OutlookRule, type VisualRing } from '../lib/outlookRules'
import { courseOrder, flowOrder, iconKey, laneColor, nodeName, STATUS_COLOR, statusKind, taskOrder, type StatusKind } from '../lib/graphRules'
import { TRACE_COLOR, traceStrength } from '../lib/searchTrace'
import { INTEREST_COLOR, interestKey } from '../lib/interest'
import { beat, PULSE_PLAIN, pulseColor, ripples, rippleSpan, utcMs, versionText, type PulseMode } from '../lib/pulse'
import { colorOf, hash, LOOSE, when } from '../lib/rows'
import { typeIcon } from '../lib/typeIcons'
import type { KgEdge, KgGraph, KgNode, Row } from '../lib/types'
import { foldTimeline, layoutTimeline, milestoneIcon, PT_TYPE, readFolds, sectionOf, timelineMonths, writeFolds, type PtKind, type PtLayout, type PtSection } from '../lib/projectTimeline'
import { layoutCards } from '../lib/cards'
import { layoutMilestonePlan, MP_BOX_H, MP_LANES, MP_ROW, MP_TYPES, type MpPlan } from '../lib/milestonePlan'
import { SEED } from './seed'
import { EDGE, histFrac, histTicks, type HistView } from '../lib/historyAxis'

/* ---------- what is drawn ---------- */
interface Base extends SimulationNodeDatum {
  id: string
  x: number
  y: number
}
export interface Hub extends Base {
  kind: 'h'
  tag: string
  color: string
  members: GraphItem[]
  first: number
  vis: number
  seed: number
}
export interface GraphItem extends Base {
  kind: 'g'
  title: string
  n: number
  status: string
  tags: string[]
  live: string
  types: string[]
  world: string
  order: number
  t: number
  r: number
  color: string
  sem: GraphItem[]
  flowRows: number
  // A history line: nodes that carry metadata.year stand on a time axis, one row per lane.
  hist?: { y0: number; y1: number; lanes: string[]; colors?: string[]; view?: HistView }
  // A project timeline (2026-11-22): drawn as a Mermaid timeline on top of the history-line room.
  // Its dated nodes carry hist too (year = column, lane = row), so the room, the forces and the
  // framing of a history line serve it; only the placing and the drawing are its own.
  pt?: { cols: string[]; sections: PtSection[]; rows: number; bottom?: number; mp?: MpPlan; full?: PtLayout; months?: (string | null)[]; folded?: boolean[] }
  // full: a project timeline's layout before folding; months, folded: each column's month and
  // whether it is folded (lib/projectTimeline.ts, foldTimeline).
  // A milestone plan (2026-11-26) uses the same room with mp set: its three lanes P, S, O are the
  // columns and its rows the logical order; placeMilestonePlan and drawMilestonePlan are its own.
  // A course (a graph with a kurs-steg node) that has a card image: drawn as a square with that image.
  image: string
  // The graph's header image: drawn inside the circle once the circle is large on screen.
  header: string
  seoSlug?: string
  createdBy: string
  version: number | null
  sharedVia?: string // reached only through a share with this World of the viewer's
  sharedMode?: 'read' | 'write'
  sharedWith?: { world: string; mode: 'read' | 'write' }[]
  // A member of a Virtual World: drawn with a dashed ring, and it does not exist on the server.
  virtual?: { graphId: string; nodeId: string; members?: number; pulse?: number; links?: { to: string; perWeek: number }[] }
}
export interface NodeItem extends Base {
  kind: 'n'
  nid: string
  label: string
  type: string
  icon: string // the key of the icon drawn in the node: the type, or finer for a course step
  parent: GraphItem
  order: number
  r: number
  color: string
  links: NodeItem[]
  flow: { row: number; num: number } | null
  hist: { year: number; lane: number } | null
  // A node of a project timeline: what it is there, its milestone icon, and the right edge of its note.
  // hidden: in a folded month; its order is then Infinity, so nothing draws or picks it.
  pt: { kind: PtKind | 'mp'; icon?: string; right: number; left?: number; top?: number; w?: number; h?: number; lines?: string[]; hidden?: boolean } | null
  status: StatusKind
  upd: number // when the node's content last changed (ms), 0 when the server gave no time
}
export type Item = Hub | GraphItem | NodeItem

// What makes a graph a course, and the size its card image is kept at (one square bitmap per course).
const COURSE_TYPE = 'kurs-steg'
const PIC = 256
// A graph's header image shows inside its circle from the first zoom (as the Zoom chip shows
// it) and is 95 % there at the second (Tor Arne, 2026-11-19: 95 % at zoom 4.9).
const HEADER_FROM_Z = 3.5
const HEADER_95_Z = 4.9
// A graph's share squares show once its circle is this large on the screen, in the colour kept for sharing.
const SHARE_MIN_PX = 7
const SHARE_COLOR = '#c9a2f2'

type Link<S extends Item = Item, T extends Item = Item> = SimulationLinkDatum<Item> & { source: S; target: T }
// A connection between two members of a Virtual World: a line with a pulse travelling along it.
interface VirtLink extends Link<GraphItem, GraphItem> {
  perWeek: number
}
interface SemLink extends Link<GraphItem, GraphItem> {
  word: string
}
interface FlowLink extends Link {
  stem?: boolean
}

export interface Months {
  base: number
  n: number
  gp: number[]
  np: number[]
  gmax: number
  nmax: number
}

export interface Snapshot {
  kk: number
  N: number
  skeleton: boolean
  dated: boolean
  hubCount: number
  hubsShown: number
  nodesShown: number
  nodesTotal: number
  cur: { title: string; t: number } | null
  playing: boolean
}

export interface Focus {
  id: string
  fx: number
  fy: number
  z: number
}

// Two selected members of a Virtual World and the tie between them, for the card.
export interface Pair {
  a: GraphItem
  b: GraphItem
  perWeek: number | null // the tie's exchanges a week; null: no tie is defined between the two
  pulseA: number
  pulseB: number
}
export interface EngineEvents {
  onSnapshot(s: Snapshot): void
  // byUser: the item was clicked, not put back by a restored view.
  onSelect(d: Item | null, byUser?: boolean): void
  // Two members of a Virtual World are selected together: what ties them. null: no pair.
  onPair?(p: Pair | null): void
  onContext(g: GraphItem, clientX: number, clientY: number, node: NodeItem | null): void
  onZoom(z: number): void
  onFocus(f: Focus): void
  onUserMove(): void
}

// A project timeline, in rows of its gap: the section bands and the date boxes stand above the
// first row of notes; how much of a column a note fills; a column's width at zoom 3.
const PT_BAND = -2.45
const PT_DATE = -1.3
const PT_ABOVE = 3.1
const PT_NOTE = 0.92
const PT_COL = 36 // a column's width in map units: fixed, so the timeline zooms as one picture
const PT_GAP = 9 // a row's height in map units
const PT_FONT = 3.2 // the notes' text in map units (the band and dates a little larger)
const PT_READ_PX = 5 // text is written once it is at least this tall on the screen
const PT_ROW = 2.6 // a row of notes, in gaps: room for its text on up to three lines
// A milestone plan, in map units and gaps: a lane's width, how much of it a box fills, and the lane
// heads above the first row. A row's step and a box's height are in lib/milestonePlan.ts.
const MP_COL = 44
const MP_BOX = 0.84
const MP_HEAD = 2.75
// The width of a timeline-like graph on the map: a column per date, or the three lanes of a plan.
const ptWidth = (pt: { cols: string[]; mp?: MpPlan }) => (pt.mp ? MP_LANES.length * MP_COL : pt.cols.length * PT_COL)
const ICON_MIN_PX = 9 // A node this many pixels in radius, or more, shows its type icon.
const ICON_FILL = 0.68 // How much of the node the icon fills (1 = edge to edge).
const SPREAD_K = 12 // From this zoom (as the Zoom chip shows it), node names spread out.
const STOP = new Set(
  'with from that this what have your about into their they will been were when which there than then also only over under more most some such these those just like for and the med for som det den der har ikke eller til fra hva hvordan hvorfor som'.split(' '),
)

export class Engine {
  private cv: HTMLCanvasElement
  private ctx: CanvasRenderingContext2D
  private ev: EngineEvents
  private reduced = !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

  private W = 0
  private H = 0
  private dpr = 1
  T: ZoomTransform = zoomIdentity
  zoom0 = 1
  private zoomer: ZoomBehavior<HTMLCanvasElement, unknown>
  private sel: Selection<HTMLCanvasElement, unknown, null, undefined>

  graphs: GraphItem[] = []
  hubs: Hub[] = []
  inner: NodeItem[] = []
  private nodes: Item[] = []
  private metaLinks: Link<GraphItem, Hub>[] = []
  private semLinks: SemLink[] = []
  private virtLinks: VirtLink[] = []
  // The simulated pulse of Virtual World members, by row id: a member's own simulated pulse, or
  // else the exchanges a week on its connections. Read by the same Pulse menu as the real counts.
  private simPulse: Map<string, number> = new Map()
  private pulseN(id: string) {
    return this.simPulse.get(id) ?? this.pulse.get(id)
  }
  private containLinks: Link<NodeItem, GraphItem>[] = []
  private innerLinks: Link<NodeItem, NodeItem>[] = []
  private flowLinks: FlowLink[] = []
  private sim: Simulation<Item, undefined> | null = null

  months: Months | null = null
  private cum = [0]
  dated = false
  N = 0
  k = 0
  skeleton = true
  detailOn = false
  playing = false
  speed = 8
  showMeta = true
  showSem = true
  // Per-World Node Outlook rules (lib/outlookRules.ts): rings, shapes and fills on graphs and inner nodes.
  private outlookRules: OutlookRule[] = BUILTIN_OUTLOOK_RULES
  setOutlookRules(rules: OutlookRule[]) {
    this.outlookRules = rules
  }
  // The pulse layer: saved changes in the last week per graph id (lib/pulse.ts), and how it is shown.
  pulseMode: PulseMode = 'off'
  pulse: Map<string, number> = new Map()
  setPulseMode(mode: PulseMode) {
    this.pulseMode = mode
  }
  // The same map may be filled in afterwards: it is read again on every frame.
  setPulse(counts: Map<string, number>) {
    this.pulse = counts
  }
  // The nodes changed in the days the "Updated from" filter names, by graph id (lib/nodePulse.ts):
  // each one pulses with the pulse layer. The map is filled in while it is read, so it is read live.
  private nodePulse: Map<string, Set<string>> = new Map()
  setNodePulse(by: Map<string, Set<string>>) {
    this.nodePulse = by
  }
  // The days themselves (ms): a node whose own time falls inside them pulses too.
  private nodeWindow: { from: number; to: number } | null = null
  setNodeWindow(w: { from: number; to: number } | null) {
    this.nodeWindow = w
  }
  // The nodes a text search found, by graph id: ringed on the map. null: no search is on.
  private found: Map<string, Set<string>> | null = null
  setFound(found: Map<string, Set<string>> | null) {
    this.found = found
  }
  // The search trace: when a text search last found each graph (ms), by graph id (lib/searchTrace.ts).
  private trace: Map<string, { t: number }> = new Map()
  setTrace(trace: Map<string, { t: number }>) {
    this.trace = trace
  }
  // Interest marks: the nodes marked as interesting, by "graphId/nodeId" (lib/interest.ts).
  private interest: Map<string, number> = new Map()
  setInterest(marks: Map<string, number>) {
    this.interest = marks
  }
  // Each changed graph's current version number, for the Version mode. Filled in like the counts.
  private pulseVersions: Map<string, number> = new Map()
  setPulseVersions(versions: Map<string, number>) {
    this.pulseVersions = versions
  }

  selected: Item | null = null
  // A second member of the same Virtual World, selected with Shift-click or after pickSecond():
  // only the two and the tie between them stay lit.
  second: GraphItem | null = null
  private secondNext = false
  /** The next click on another member of the same Virtual World selects it as the second. */
  pickSecond() {
    this.secondNext = true
  }
  private selectSecond(d: GraphItem) {
    const a = this.selected
    if (!a || a.kind !== 'g') return
    this.second = d
    this.near = new Set<Item>([d])
    const l = this.virtLinks.find((v) => (v.source === a && v.target === d) || (v.source === d && v.target === a))
    this.ev.onPair?.({ a, b: d, perWeek: l ? l.perWeek : null, pulseA: this.pulseN(a.id) || 0, pulseB: this.pulseN(d.id) || 0 })
  }
  private near: Set<Item> | null = null
  private fitToken = 0
  viewSet = false

  private raf = 0
  private lastFrame = 0
  private lastKK = -1
  private swallowClick = false
  private pressT = 0
  private pressAt: { clientX: number; clientY: number } | null = null
  // The history event under the mouse: its whole name is shown on top, also when the lane had no
  // room for it.
  private hoverHist: NodeItem | null = null
  // Where each history line's "whole period" button stands, in map units, while a period is shown.
  private histReset = new Map<string, { x: number; y: number; w: number; h: number }>()
  // Width of the info panels on the left of a wide screen; 0 when they are folded away.
  private leftPanels = 364
  setLeftPanels(w: number) {
    this.leftPanels = w
  }
  private cleanup: (() => void)[] = []
  // Course images by address: null while loading or when the address gave no picture.
  private pics = new Map<string, HTMLCanvasElement | null>()

  constructor(cv: HTMLCanvasElement, ev: EngineEvents) {
    this.cv = cv
    this.ctx = cv.getContext('2d')!
    this.ev = ev
    this.sel = select(cv)
    this.zoomer = d3zoom<HTMLCanvasElement, unknown>()
      .scaleExtent([0.15, 48])
      .on('zoom', (e) => {
        if (e.sourceEvent) {
          this.fitToken++
          this.viewSet = true
          this.ev.onUserMove()
        }
        // A history line's room grows as the map is zoomed in: let the others make way.
        if (this.sim && this.graphs.some((g) => g.hist) && Math.abs(e.transform.k - this.T.k) > 1e-6) this.sim.alpha(Math.max(this.sim.alpha(), 0.08)).restart()
        this.T = e.transform
        this.ev.onZoom(this.T.k / this.zoom0)
      })
      .on('end', (e) => {
        if (e.sourceEvent) this.saveFocus()
      })
    this.sel.call(this.zoomer).on('dblclick.zoom', null)
    this.resize()
    this.T = zoomIdentity.translate(this.W / 2, this.H / 2 - 30).scale(Math.max(0.35, Math.min(this.W, this.H) / 1050))
    this.zoom0 = this.T.k
    this.sel.call(this.zoomer.transform, this.T)
    this.wire()
    this.raf = requestAnimationFrame(this.frame)
  }

  destroy() {
    cancelAnimationFrame(this.raf)
    this.sim?.stop()
    this.sel.on('.zoom', null)
    this.cleanup.forEach((f) => f())
  }

  /* ---------- building the network ---------- */
  // seed: with no rows, draw the largest meta areas from SEED (before the first answer arrives).
  build(rows: Row[], detail: Record<string, KgGraph> | null, type: string, only: boolean, seed = true) {
    this.skeleton = !rows.length && seed
    this.detailOn = !!detail
    // Where everything stood before, so a refresh does not throw the picture around.
    const stood = new Map<string, { x: number; y: number }>()
    this.nodes.forEach((o) => {
      if (isFinite(o.x) && isFinite(o.y)) stood.set(o.id, { x: o.x, y: o.y })
    })
    // Growth runs by created date, oldest first. Without dates, the list order reversed.
    const list = rows
      .slice()
      .reverse()
      .map((g) => ({ g, t: when(g) }))
    this.dated = list.length > 0 && list.filter((x) => x.t).length >= list.length / 2
    if (this.dated) list.sort((a, b) => a.t - b.t)
    this.graphs = list.map(({ g, t }, i) => ({
      id: g.id,
      kind: 'g',
      title: g.title,
      n: g.n,
      status: g.status,
      tags: g.tags,
      live: g.live,
      types: g.types || [],
      world: g.world || '',
      order: i,
      t,
      // A member of a Virtual World with a simulated member number is sized by that number.
      r: g.virtual?.members != null ? Math.min(10, 1.8 + Math.sqrt(g.virtual.members) * 0.55) : Math.min(6, 1.8 + Math.sqrt(g.n) * 0.35),
      image: (g.types || []).includes(COURSE_TYPE) ? g.image || '' : '',
      header: g.header || '',
      ...(g.seoSlug ? { seoSlug: g.seoSlug } : {}),
      color: g.tags.length ? colorOf(g.tags[0]) : LOOSE,
      sem: [],
      flowRows: 0,
      createdBy: g.createdBy,
      version: g.version,
      sharedVia: g.sharedVia,
      sharedMode: g.sharedMode,
      sharedWith: g.sharedWith,
      virtual: g.virtual,
      x: 0,
      y: 0,
    }))
    const graphs = this.graphs
    this.N = graphs.length
    this.cum = [0]
    graphs.forEach((g, i) => this.cum.push(this.cum[i] + (g.n || 0)))

    // Speed of growth: new graphs and new nodes per calendar month.
    this.months = null
    const withDate = graphs.filter((g) => g.t)
    if (this.dated && withDate.length) {
      const d0 = new Date(withDate[0].t)
      const dl = new Date(withDate[withDate.length - 1].t)
      const base = d0.getFullYear() * 12 + d0.getMonth()
      const count = dl.getFullYear() * 12 + dl.getMonth() - base + 1
      const gp = new Array(count).fill(0)
      const np = new Array(count).fill(0)
      withDate.forEach((g) => {
        const d = new Date(g.t)
        const ix = d.getFullYear() * 12 + d.getMonth() - base
        gp[ix]++
        np[ix] += g.n || 0
      })
      this.months = { base, n: count, gp, np, gmax: Math.max(1, ...gp), nmax: Math.max(1, ...np) }
    }

    const hubBy = new Map<string, Hub>()
    this.hubs = []
    const hub = (tag: string) => {
      let h = hubBy.get(tag)
      if (!h) {
        h = { id: tag, kind: 'h', tag, color: colorOf(tag), members: [], first: Infinity, vis: 0, seed: 0, x: 0, y: 0 }
        hubBy.set(tag, h)
        this.hubs.push(h)
      }
      return h
    }
    if (this.skeleton)
      SEED.forEach(([tag, n]) => {
        const h = hub(tag)
        h.seed = n
        h.first = -1
      })
    this.metaLinks = []
    graphs.forEach((g) =>
      g.tags.forEach((t) => {
        const h = hub(t)
        h.members.push(g)
        if (g.order < h.first) h.first = g.order
        this.metaLinks.push({ source: g, target: h })
      }),
    )

    // Semantic links: graphs sharing an uncommon title word (4+ letters, 2 to 10 graphs), chained by creation.
    const words = new Map<string, GraphItem[]>()
    graphs.forEach((g) => {
      const toks = g.title.toLowerCase().match(/[\p{L}]{4,}/gu) || []
      const seen = new Set<string>()
      toks.forEach((w) => {
        if (!STOP.has(w) && !seen.has(w)) {
          seen.add(w)
          if (!words.has(w)) words.set(w, [])
          words.get(w)!.push(g)
        }
      })
    })
    // Connections between members of a Virtual World (lib/virtual.ts).
    this.virtLinks = []
    const byRow = new Map(graphs.map((g) => [g.id, g]))
    for (const g of graphs) {
      for (const l of g.virtual?.links || []) {
        const to = byRow.get(l.to)
        if (to) this.virtLinks.push({ source: g, target: to, perWeek: l.perWeek })
      }
    }
    this.simPulse = new Map()
    const tie = new Map<string, number>()
    for (const l of this.virtLinks) for (const e of [l.source, l.target]) tie.set(e.id, (tie.get(e.id) || 0) + l.perWeek)
    for (const g of graphs) {
      if (!g.virtual) continue
      const n = g.virtual.pulse ?? Math.round(tie.get(g.id) || 0)
      if (n > 0) this.simPulse.set(g.id, n)
    }
    this.semLinks = []
    const pair = new Set<string>()
    words.forEach((wl, w) => {
      if (wl.length < 2 || wl.length > 10) return
      for (let i = 1; i < wl.length && this.semLinks.length < 3000; i++) {
        const a = wl[i - 1]
        const b = wl[i]
        const key = a.order + '-' + b.order
        if (pair.has(key)) continue
        pair.add(key)
        this.semLinks.push({ source: a, target: b, word: w })
        a.sem.push(b)
        b.sem.push(a)
      }
    })

    // Starting positions: meta areas over an oval, graphs next to their first meta area.
    this.hubs.forEach((h, i) => {
      const a = i * 2.39996
      const rad = 30 + Math.sqrt(i) * 26
      h.x = Math.cos(a) * rad * 1.35
      h.y = Math.sin(a) * rad
    })
    graphs.forEach((g) => {
      const h = g.tags.length ? hubBy.get(g.tags[0]) : null
      const a = (hash(g.id) % 628) / 100
      if (h) {
        g.x = h.x + Math.cos(a) * 20
        g.y = h.y + Math.sin(a) * 20
      } else {
        const rad = 380 + (hash(g.id) % 90)
        g.x = Math.cos(a) * rad * 1.35
        g.y = Math.sin(a) * rad
      }
    })

    // Inside the graphs: each node becomes a small dot tied to its graph.
    this.inner = []
    this.containLinks = []
    this.innerLinks = []
    this.flowLinks = []
    if (detail)
      graphs.forEach((g) => {
        const d = detail[g.id]
        if (!d) return
        const by = new Map<string, NodeItem>()
        g.r = g.image ? 9 : 5.5
        // A timeline or card layout is set again after the nodes are read (setProjectTimeline, setCards);
        // a graph switched back from cards to a network must not keep the old one.
        if (g.pt) {
          g.pt = undefined
          g.hist = undefined
        }
        // Choosing the type history-line means showing the history lines: their events are other
        // types, so the whole graph is kept.
        const nodesIn = only && type !== '*' && type !== 'history-line' && type !== PT_TYPE && !MP_TYPES.has(type) ? d.nodes.filter((n) => (n.type || '') === type) : d.nodes
        nodesIn.forEach((n, i) => {
          const a = i * 2.39996
          const o: NodeItem = {
            id: g.id + '/' + n.id,
            nid: n.id,
            kind: 'n',
            label: nodeName(n.label),
            type: n.type || '',
            icon: iconKey(n),
            parent: g,
            order: g.order,
            r: 1.8,
            color: g.color,
            x: g.x + Math.cos(a) * (8 + i * 0.3),
            y: g.y + Math.sin(a) * (8 + i * 0.3),
            links: [],
            flow: null,
            hist: null,
            pt: null,
            // Task state lives in the node's own data (metadata.status).
            status: n.type === 'oppgave' ? statusKind(n.metadata?.status) : '',
            upd: utcMs(n.updatedAt),
          }
          by.set(n.id, o)
          this.inner.push(o)
        })
        // Flow steps, or else course steps, or else tasks, stand in a column beside the graph.
        let row = 0
        let stepNo = 0
        let head: NodeItem | null = null
        let column = flowOrder(d.nodes, d.edges)
        // Course steps are not tied to each other in the graph (a step's summary and transcript
        // stand between them), so the column's own order ties them: each to the one before it.
        let course = false
        if (!column.length) {
          column = courseOrder(d.nodes, d.edges)
          course = column.length > 0
        }
        if (!column.length) column = taskOrder(d.nodes, d.edges)
        let before: NodeItem | null = null
        column.forEach((id) => {
          const o = by.get(id)
          if (!o) return
          o.flow = { row: row++, num: o.type === 'flow-step' ? ++stepNo : 0 }
          o.r = 2.2
          if (!head) head = o
          if (course && before) this.flowLinks.push({ source: before, target: o })
          before = o
        })
        g.flowRows = row
        if (head) this.flowLinks.push({ source: g, target: head, stem: true })
        g.hist = undefined
        g.pt = undefined
        nodesIn.forEach((n) => {
          const o = by.get(n.id)!
          if (!o.flow && !o.hist) this.containLinks.push({ source: o, target: g })
        })
        d.edges.forEach((e) => {
          const a = by.get(e.source)
          const b = by.get(e.target)
          if (a && b && a !== b) {
            // In a course column the line between two steps is already drawn from the order.
            if (a.flow && b.flow) {
              if (!course) this.flowLinks.push({ source: a, target: b })
            } else this.innerLinks.push({ source: a, target: b })
            a.links.push(b)
            b.links.push(a)
          }
        })
      })

    this.nodes = [...this.hubs, ...graphs, ...this.inner]
    let kept = 0
    this.nodes.forEach((o) => {
      const was = stood.get(o.id)
      if (was) {
        o.x = was.x
        o.y = was.y
        kept++
      }
    })
    const calm = this.nodes.length > 0 && kept >= this.nodes.length * 0.8
    this.sim?.stop()
    const detailOn = this.detailOn
    this.sim = forceSimulation<Item>(this.nodes)
      .force('meta', forceLink<Item, Link>(this.metaLinks).distance(detailOn ? 90 : 26).strength(detailOn ? 0.12 : 0.45))
      .force('contain', forceLink<Item, Link>(this.containLinks).distance(16).strength(0.8))
      .force('inner', forceLink<Item, Link>(this.innerLinks).distance(12).strength(0.2))
      .force('sem', forceLink<Item, Link>(this.semLinks).distance(70).strength(0.04))
      .force('virt', forceLink<Item, Link>(this.virtLinks).distance(60).strength(0.05))
      .force(
        'charge',
        forceManyBody<Item>()
          .strength((d) => (d.kind === 'h' ? -140 : d.kind === 'n' ? -7 : detailOn ? -90 : -9))
          .distanceMax(420),
      )
      .force('x', forceX<Item>(0).strength(0.022))
      .force('y', forceY<Item>(0).strength(0.042))
      .force('collide', forceCollide<Item>((d) => (d.kind === 'h' ? this.hubR(d, true) + 2 : d.r + 1)).iterations(1))
      .force('histRoom', () => this.histRoom())
      .alphaDecay(0.018)
      .stop()
    if (calm) this.sim.alpha(0.12)
    if (this.reduced) for (let i = 0; i < (calm ? 40 : 220); i++) this.sim.tick()
    else this.sim.restart()
    this.selected = null
    this.near = null
    this.ev.onSelect(null)
    this.lastKK = -1
    this.setK(this.N)
  }

  // Task state lives in each task node's own data (metadata.status), which the node index does
  // not carry. Graphs with tasks are read whole afterwards and their tasks coloured here.
  graphsWithTasks(): string[] {
    const ids = new Set<string>()
    for (const o of this.inner) if (o.type === 'oppgave') ids.add(o.parent.id)
    return [...ids]
  }
  setTaskStatus(graphId: string, byNode: Record<string, unknown>) {
    for (const o of this.inner) if (o.type === 'oppgave' && o.parent.id === graphId) o.status = statusKind(byNode[o.nid])
  }

  // A course step's icon is told from the node's own data (its video address, its PDF), which the
  // node index does not carry either. Course graphs are read whole afterwards and the icons set here.
  graphsWithCourseSteps(): string[] {
    const ids = new Set<string>()
    for (const o of this.inner) if (o.type === COURSE_TYPE) ids.add(o.parent.id)
    return [...ids]
  }
  setNodeIcons(graphId: string, byNode: Record<string, string>) {
    for (const o of this.inner) if (o.type === COURSE_TYPE && o.parent.id === graphId && byNode[o.nid]) o.icon = byNode[o.nid]
  }

  // A history line: a graph holding a history-line header node (graph type history-line). The node
  // index carries no metadata, so these graphs are read whole afterwards, as tasks are.
  graphsWithHistory(ids: Set<string>): string[] {
    const out = new Set<string>()
    for (const o of this.inner) if (ids.has(o.parent.id) && !o.flow) out.add(o.parent.id)
    return [...out]
  }
  // byNode: each dated event's year and lane (key or name). lanes: the header's rows, top to bottom.
  setHistory(graphId: string, byNode: Record<string, { year: number; lane: string }>, lanes: { key: string; name: string; color?: string }[] = []) {
    const mine = this.inner.filter((o) => o.parent.id === graphId && byNode[o.nid])
    const g = this.graphs.find((x) => x.id === graphId)
    if (!g || mine.length < 2) return
    const first = new Map<string, number>()
    for (const o of mine) {
      const v = byNode[o.nid]
      first.set(v.lane, Math.min(first.get(v.lane) ?? Infinity, v.year))
    }
    // The header's lanes in its own order; an event's lane may name one by key or by name. Lanes
    // the header does not list follow after, by their first year.
    const nameOf = (l: string) => lanes.find((x) => x.key === l || x.name === l)?.name ?? l
    const extra = [...new Set([...first.keys()].map(nameOf))].filter((n) => !lanes.some((x) => x.name === n))
    extra.sort((a, b) => Math.min(...[...first].filter(([l]) => nameOf(l) === a).map(([, y]) => y)) - Math.min(...[...first].filter(([l]) => nameOf(l) === b).map(([, y]) => y)))
    const rows = [...lanes.map((x) => x.name), ...extra]
    const years = mine.map((o) => byNode[o.nid].year)
    const keep = g.hist?.view
    g.hist = { view: keep, y0: Math.min(...years), y1: Math.max(...years), lanes: rows, colors: rows.map((r, i) => laneColor(i, lanes.find((x) => x.name === r)?.color)) }
    for (const o of mine) {
      const lane = rows.indexOf(nameOf(byNode[o.nid].lane))
      o.hist = { year: byNode[o.nid].year, lane }
      // Each lane's dots in their own colour, so the lanes read apart.
      o.color = laneColor(lane, lanes.find((x) => x.name === rows[lane])?.color)
      o.r = 2
    }
    // A dated node stands on the line, not on a spoke to its graph.
    for (let i = this.containLinks.length - 1; i >= 0; i--) if ((this.containLinks[i].source as NodeItem).hist) this.containLinks.splice(i, 1)
    const sim = this.sim
    if (!sim) return
    ;(sim.force('contain') as ReturnType<typeof forceLink<Item, Link>> | undefined)?.links(this.containLinks)
    sim.alpha(Math.max(sim.alpha(), 0.1)).restart()
  }

  // A project timeline: the graph's sections, milestones and dated events in Mermaid timeline
  // order (lib/projectTimeline.ts). nodes: the graph read whole, as its dates are in metadata.
  setProjectTimeline(graphId: string, nodes: KgNode[]) {
    const full = layoutTimeline(nodes)
    if (!full) return
    this.setTimelineLayout(graphId, foldTimeline(full, readFolds(graphId)), full)
  }
  /** A project timeline's months and how many of them are folded; null for any other graph. */
  timelineFolds(graphId: string): { months: number; folded: number } | null {
    const full = this.graphs.find((x) => x.id === graphId)?.pt?.full
    if (!full) return null
    const months = timelineMonths(full)
    const folded = readFolds(graphId)
    return { months: months.length, folded: months.filter((m) => folded.has(m)).length }
  }
  /** Fold every month of a project timeline, or open them all. */
  foldAll(graphId: string, fold: boolean) {
    const full = this.graphs.find((x) => x.id === graphId)?.pt?.full
    if (full) this.setFolds(graphId, full, new Set(fold ? timelineMonths(full) : []))
  }
  // Fold a month that is open, open one that is folded.
  private toggleMonth(g: GraphItem, month: string) {
    const full = g.pt?.full
    if (!full) return
    const f = readFolds(g.id)
    if (f.has(month)) f.delete(month)
    else f.add(month)
    this.setFolds(g.id, full, f)
  }
  private setFolds(graphId: string, full: PtLayout, months: Set<string>) {
    writeFolds(graphId, months)
    this.setTimelineLayout(graphId, foldTimeline(full, months), full)
    if (this.selected?.kind === 'n' && this.selected.pt?.hidden) this.select(null, true)
    this.draw()
  }
  // Card view (lib/cards.ts): the graph's dated nodes as cards in columns by month, drawn with the
  // project timeline's machinery. nodes: the graph read whole, as the dates are in metadata.
  setCards(graphId: string, nodes: KgNode[]) {
    this.setTimelineLayout(graphId, layoutCards(nodes))
  }
  // A milestone plan (lib/milestonePlan.ts): lanes P, S, O, rows from the logical dependencies.
  // nodes, edges: the graph read whole, as the milestones' status is in metadata.
  setMilestonePlan(graphId: string, nodes: KgNode[], edges: KgEdge[]) {
    const g = this.graphs.find((x) => x.id === graphId)
    const plan = layoutMilestonePlan(nodes, edges)
    if (!g || !plan) return
    const mine = this.inner.filter((o) => o.parent.id === graphId && plan.items[o.nid])
    if (!mine.length) return
    g.pt = { cols: MP_LANES.map((l) => l.key), sections: [], rows: plan.rows, mp: plan }
    // The room: as many gaps as the rows and their boxes need.
    const tall = plan.height
    g.hist = { y0: 0, y1: 2, lanes: new Array(Math.ceil(tall) + 1).fill('') }
    for (const o of mine) {
      const it = plan.items[o.nid]
      o.hist = { year: Math.max(0, it.lane), lane: it.row }
      o.pt = { kind: 'mp', right: 0 }
      o.color = it.lane >= 0 ? MP_LANES[it.lane].color : '#e8eef7'
    }
    for (let i = this.containLinks.length - 1; i >= 0; i--) if ((this.containLinks[i].source as NodeItem).hist) this.containLinks.splice(i, 1)
    const sim = this.sim
    if (!sim) return
    ;(sim.force('contain') as ReturnType<typeof forceLink<Item, Link>> | undefined)?.links(this.containLinks)
    sim.alpha(Math.max(sim.alpha(), 0.1)).restart()
  }
  private setTimelineLayout(graphId: string, lay: PtLayout | null, full?: PtLayout) {
    const g = this.graphs.find((x) => x.id === graphId)
    if (!g || !lay) return
    const mine = this.inner.filter((o) => o.parent.id === graphId && lay.items[o.nid])
    if (!mine.length) return
    g.pt = { cols: lay.cols, sections: lay.sections, rows: lay.rows, full, months: lay.months, folded: lay.folded }
    g.hist = { y0: 0, y1: Math.max(1, lay.cols.length - 1), lanes: new Array(Math.ceil(lay.rows * PT_ROW)).fill('') }
    for (const o of mine) {
      const it = lay.items[o.nid]
      o.hist = { year: it.col, lane: it.row }
      o.pt = { kind: it.kind, icon: it.icon, right: 0, hidden: it.hidden }
      o.order = it.hidden ? Infinity : g.order
      o.color = it.color ?? sectionOf(lay, it.col)?.color ?? g.color
    }
    for (let i = this.containLinks.length - 1; i >= 0; i--) if ((this.containLinks[i].source as NodeItem).hist) this.containLinks.splice(i, 1)
    const sim = this.sim
    if (!sim) return
    ;(sim.force('contain') as ReturnType<typeof forceLink<Item, Link>> | undefined)?.links(this.containLinks)
    sim.alpha(Math.max(sim.alpha(), 0.1)).restart()
  }

  /* ---------- time ---------- */
  setK(v: number) {
    this.k = Math.max(0, Math.min(this.N, v))
    const kk = Math.floor(this.k)
    this.hubs.forEach((h) => {
      if (this.skeleton) {
        h.vis = h.seed
        return
      }
      let c = 0
      for (const m of h.members) if (m.order < kk) c++
      h.vis = c
    })
    if (kk !== this.lastKK) {
      this.lastKK = kk
      this.emit()
    }
  }
  play(from: number) {
    if (!this.N) return
    if (this.k >= this.N) this.setK(from)
    this.playing = true
    this.emit()
  }
  pause() {
    if (!this.playing) return
    this.playing = false
    this.emit()
  }
  // The k at which the graphs created up to time t are shown.
  kAtTime(t: number) {
    let lo = 0
    let hi = this.N
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (this.graphs[mid].t <= t) lo = mid + 1
      else hi = mid
    }
    return lo
  }
  snapshot(): Snapshot {
    const kk = Math.floor(this.k)
    const cur = kk > 0 ? this.graphs[kk - 1] : null
    return {
      kk,
      N: this.N,
      skeleton: this.skeleton,
      dated: this.dated,
      hubCount: this.hubs.length,
      hubsShown: this.hubs.filter((h) => h.vis).length,
      nodesShown: this.cum[kk] || 0,
      nodesTotal: this.cum[this.N] || 0,
      cur: cur ? { title: cur.title, t: cur.t } : null,
      playing: this.playing,
    }
  }
  private emit() {
    this.ev.onSnapshot(this.snapshot())
  }

  /* ---------- view ---------- */
  resize() {
    this.dpr = Math.min(2, window.devicePixelRatio || 1)
    this.W = this.cv.clientWidth
    this.H = this.cv.clientHeight
    this.cv.width = Math.round(this.W * this.dpr)
    this.cv.height = Math.round(this.H * this.dpr)
  }
  // Bring the shown graphs into view once they have found their places. Moving by hand cancels it.
  // Frame everything shown: the graphs, their nodes and history lines. A history line grows wider
  // as one zooms in (histBox), so after the move the frame is measured once more and, if anything
  // still lies outside the screen, framed again (architect 2026-11-21: after a filter the graphs
  // must always come into view).
  fitView(delay?: number, again = true) {
    const mine = ++this.fitToken
    setTimeout(
      () => {
        if (mine !== this.fitToken || !this.graphs.length) return
        this.viewSet = true
        const b = this.extent()
        if (!b) return
        // The controls cover the lower part of the screen, so the frame is the area above them.
        const low = Math.min(190, this.H * 0.3)
        const pad = 48
        const bw = Math.max(80, b.x1 - b.x0)
        const bh = Math.max(80, b.y1 - b.y0)
        const kf = Math.max(0.15, Math.min(10, Math.min((this.W - 2 * pad) / bw, (this.H - low - 2 * pad) / bh)))
        const t = zoomIdentity
          .translate(this.W / 2, (this.H - low) / 2)
          .scale(kf)
          .translate(-(b.x0 + b.x1) / 2, -(b.y0 + b.y1) / 2)
        if (this.reduced) this.sel.call(this.zoomer.transform, t)
        else this.sel.transition().duration(700).call(this.zoomer.transform, t)
        if (!again) return
        // Measure again once the move is done; reframe only when something is still off screen.
        setTimeout(() => {
          if (mine !== this.fitToken) return
          const c = this.extent()
          if (!c) return
          const T = this.T
          const off = T.applyX(c.x0) < 0 || T.applyX(c.x1) > this.W || T.applyY(c.y0) < 0 || T.applyY(c.y1) > this.H - low
          if (off) this.fitView(0, false)
        }, this.reduced ? 50 : 800)
      },
      delay ?? (this.reduced ? 0 : 1100),
    )
  }
  // The box around every graph, node and history-line axis shown, in map units; null when empty.
  private extent() {
    let x0 = Infinity
    let y0 = Infinity
    let x1 = -Infinity
    let y1 = -Infinity
    const add = (x: number, y: number) => {
      if (!isFinite(x) || !isFinite(y)) return
      if (x < x0) x0 = x
      if (x > x1) x1 = x
      if (y < y0) y0 = y
      if (y > y1) y1 = y
    }
    for (const d of [...this.graphs, ...this.inner]) add(d.x, d.y)
    // A history line: its whole axis, from the lane names left of it to its end.
    for (const g of this.graphs) {
      const h = g.hist
      if (!h) continue
      const { w, gap, off } = this.histBox(h.lanes, g)
      add(g.x + g.r + off + w, g.y - (h.lanes.length / 2 + (g.pt ? PT_ABOVE + 0.5 : 1)) * gap)
      add(g.x - off, g.y + (h.lanes.length / 2 + 1) * gap)
    }
    return isFinite(x0) ? { x0, y0, x1, y1 } : null
  }
  // Back to a remembered graph, at its place on the screen and zoom. False when that graph is not shown.
  restoreFocus(want: Focus, onMissing: () => void) {
    const mine = ++this.fitToken
    setTimeout(
      () => {
        if (mine !== this.fitToken) return
        const g = this.graphs.find((x) => x.id === want.id)
        if (!g || !isFinite(g.x)) {
          onMissing()
          this.fitView()
          return
        }
        const kz = Math.max(0.15, Math.min(48, (+want.z || 1) * this.zoom0))
        const t = zoomIdentity.translate((+want.fx || 0.5) * this.W - kz * g.x, (+want.fy || 0.5) * this.H - kz * g.y).scale(kz)
        this.viewSet = true
        this.sel.call(this.zoomer.transform, t)
      },
      this.reduced ? 0 : 900,
    )
  }
  // The graph nearest the middle of the screen, where it stands, and the zoom.
  private saveFocus() {
    if (!this.graphs.length || !this.W || !this.H) return
    let best: Focus | null = null
    let bd = Infinity
    for (const g of this.graphs) {
      if (g.order >= this.k || !isFinite(g.x)) continue
      const sx = this.T.applyX(g.x)
      const sy = this.T.applyY(g.y)
      const dd = (sx - this.W / 2) ** 2 + (sy - this.H / 2) ** 2
      if (dd < bd) {
        bd = dd
        best = { id: g.id, fx: sx / this.W, fy: sy / this.H, z: this.T.k / this.zoom0 }
      }
    }
    if (best) this.ev.onFocus(best)
  }

  /* ---------- selection ---------- */
  select(d: Item | null, byUser = false) {
    this.selected = d
    this.near = null
    this.secondNext = false
    if (this.second) {
      this.second = null
      this.ev.onPair?.(null)
    }
    if (d) {
      const near = new Set<Item>()
      if (d.kind === 'h') d.members.forEach((g) => near.add(g))
      else if (d.kind === 'n') {
        near.add(d.parent)
        d.links.forEach((o) => near.add(o))
      } else {
        this.inner.forEach((o) => {
          if (o.parent === d) near.add(o)
        })
        d.tags.forEach((t) => this.hubs.forEach((h) => h.tag === t && near.add(h)))
        d.sem.forEach((g) => near.add(g))
      }
      this.near = near
    }
    this.ev.onSelect(d, byUser)
  }
  // A tap pushes the neighbours outwards a little; the simulation lets them settle back.
  private nudge(d: Item | null) {
    if (!d || !this.sim || !this.near) return
    this.near.forEach((o) => {
      const dx = o.x - d.x
      const dy = o.y - d.y
      const dist = Math.sqrt(dx * dx + dy * dy) || 1
      const push = o.kind === 'h' ? 2.5 : 5
      o.vx = (o.vx || 0) + (dx / dist) * push
      o.vy = (o.vy || 0) + (dy / dist) * push
    })
    this.sim.alpha(Math.max(this.sim.alpha(), 0.22)).restart()
  }
  private toMap(clientX: number, clientY: number) {
    const box = this.cv.getBoundingClientRect()
    return { x: (clientX - box.left - this.T.x) / this.T.k, y: (clientY - box.top - this.T.y) / this.T.k }
  }
  // A history line's axis on the map: its left end, width, top lane and bottom lane.
  private histBoxOf(g: GraphItem) {
    const h = g.hist
    if (!h) return null
    const { w, gap, off } = this.histBox(h.lanes, g)
    const top = g.y - ((h.lanes.length - 1) / 2) * gap
    return { x0: g.x + g.r + off, w, gap, top, bottom: top + (h.lanes.length - 1) * gap }
  }
  // The history line under a point, and the lane: on its line or on its name to the left.
  private histAt(clientX: number, clientY: number): { g: GraphItem; lane: number } | null {
    const p = this.toMap(clientX, clientY)
    const kk = Math.floor(this.k)
    for (const g of this.graphs) {
      if (!g.hist || g.pt || g.order >= kk) continue
      const b = this.histBoxOf(g)!
      if (p.x < g.x + g.r || p.x > b.x0 + b.w) continue
      const lane = Math.round((p.y - b.top) / b.gap)
      if (lane < 0 || lane >= g.hist.lanes.length || Math.abs(p.y - (b.top + lane * b.gap)) > b.gap / 2) continue
      return { g, lane }
    }
    return null
  }
  // The room a history line takes on the map: its circle, the lane names, the axis with the names
  // of its last events, and the dates above. Everything else is kept out of it.
  // The room is always the size the line has when zoomed in to read it (zoom 3 and closer, where
  // its height no longer changes), so lines kept apart stay apart when the map is zoomed out.
  private histRect(g: GraphItem) {
    const h = g.hist
    if (!h) return null
    let b = this.histBoxOf(g)!
    if (this.T.k < 3) {
      const gap = 9
      const top = g.y - ((h.lanes.length - 1) / 2) * gap
      b = { x0: g.x + g.r + 10, w: g.pt ? ptWidth(g.pt) : 340, gap, top, bottom: top + (h.lanes.length - 1) * gap }
    }
    const pad = 10 / this.T.k
    const loose = this.inner.filter((o) => o.parent === g && !o.hist && !o.flow).length
    const cols = Math.ceil(loose / Math.max(1, g.hist!.lanes.length))
    return { x0: g.x - g.r - 14 / this.T.k - cols * b.gap - pad, x1: b.x0 + b.w * 1.3 + pad, y0: Math.min(g.y - g.r, b.top - b.gap * (g.pt ? PT_ABOVE : 2.6)) - pad, y1: Math.max(g.y + g.r, b.bottom + b.gap) + pad }
  }
  // A force: history lines do not overlap each other, and no other graph, hub or node stands
  // inside one. Overlapping lines move apart up and down;
  // anything inside a line's room is pushed out at the nearest edge.
  private histRoom() {
    const kk = Math.floor(this.k)
    const hs = this.graphs.filter((g) => g.hist && g.order < kk)
    if (!hs.length) return
    const rects = hs.map((g) => this.histRect(g)!)
    for (let i = 0; i < hs.length; i++)
      for (let j = i + 1; j < hs.length; j++) {
        const a = rects[i]
        const b = rects[j]
        const ox = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0)
        const oy = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0)
        if (ox <= 0 || oy <= 0) continue
        const ga = hs[i]
        const gb = hs[j]
        // Always apart up and down: the lines are wide, and their height stays the same at any zoom.
        const s = (a.y0 + a.y1 < b.y0 + b.y1 ? -1 : 1) * oy * 0.5
        ga.vy = (ga.vy || 0) + s
        gb.vy = (gb.vy || 0) - s
      }
    for (const d of this.nodes) {
      if (d.kind === 'n' && (d.hist || d.parent.hist)) continue
      if (d.kind === 'g' && d.hist) continue
      if (d.kind === 'h' ? !d.vis : d.order >= kk) continue
      const r = d.kind === 'h' ? this.hubR(d, true) : d.r
      for (let i = 0; i < hs.length; i++) {
        if (d.kind === 'n' && d.parent === hs[i]) continue
        const q = rects[i]
        if (d.x + r <= q.x0 || d.x - r >= q.x1 || d.y + r <= q.y0 || d.y - r >= q.y1) continue
        const up = d.y + r - q.y0
        const down = q.y1 - (d.y - r)
        const left = d.x + r - q.x0
        const right = q.x1 - (d.x - r)
        const m = Math.min(up, down, left, right)
        if (m === up) d.vy = (d.vy || 0) - up * 0.3
        else if (m === down) d.vy = (d.vy || 0) + down * 0.3
        else if (m === left) d.vx = (d.vx || 0) - left * 0.3
        else d.vx = (d.vx || 0) + right * 0.3
      }
    }
  }
  private setHistView(g: GraphItem, view: HistView | undefined) {
    if (!g.hist) return
    g.hist.view = view
    this.sim?.alpha(Math.max(this.sim.alpha(), 0.05)).restart()
  }
  private pick(clientX: number, clientY: number): Item | null {
    const box = this.cv.getBoundingClientRect()
    const x = (clientX - box.left - this.T.x) / this.T.k
    const y = (clientY - box.top - this.T.y) / this.T.k
    const kk = Math.floor(this.k)
    let best: Item | null = null
    let bd = Infinity
    for (const d of this.nodes) {
      if (d.kind === 'h' ? !d.vis : d.order >= kk) continue
      const r = (d.kind === 'h' ? this.hubR(d, false) : d.r) + 8 / this.T.k
      const dist = (d.x - x) ** 2 + (d.y - y) ** 2
      if (dist < r * r && dist < bd) {
        bd = dist
        best = d
      }
    }
    return best
  }
  // The date box of a project timeline under the pointer: its graph and its month (YYYY-MM).
  private ptDateAt(clientX: number, clientY: number): { g: GraphItem; month: string } | null {
    const p = this.toMap(clientX, clientY)
    const kk = Math.floor(this.k)
    for (const g of this.graphs) {
      const pt = g.pt
      const h = g.hist
      if (!this.detailOn || !pt?.months || !h || pt.mp || g.order >= kk || !this.isNear(g)) continue
      const { w, gap, off } = this.histBox(h.lanes, g)
      const colW = w / pt.cols.length
      const x0 = g.x + g.r + off
      const top = g.y - ((h.lanes.length - 1) / 2) * gap
      const by = top + PT_DATE * gap - gap * 0.38
      if (p.y < by || p.y > by + gap * 0.76 || p.x < x0 || p.x > x0 + w) continue
      const c = Math.floor((p.x - x0) / colW)
      const bx = x0 + (c + 0.5 - PT_NOTE / 2) * colW
      const m = pt.months[c]
      if (m && p.x >= bx && p.x <= bx + PT_NOTE * colW) return { g, month: m }
    }
    return null
  }
  private graphOf(d: Item | null): GraphItem | null {
    return d ? (d.kind === 'g' ? d : d.kind === 'n' ? d.parent : null) : null
  }
  private openMenu(clientX: number, clientY: number) {
    const d = this.pick(clientX, clientY)
    const g = this.graphOf(d)
    if (!g) return false
    this.ev.onContext(g, clientX, clientY, d && d.kind === 'n' ? d : null)
    return true
  }
  private wire() {
    const cv = this.cv
    const on = <K extends keyof HTMLElementEventMap>(name: K, fn: (e: HTMLElementEventMap[K]) => void) => {
      cv.addEventListener(name, fn as EventListener)
      this.cleanup.push(() => cv.removeEventListener(name, fn as EventListener))
    }
    on('click', (e) => {
      if (this.swallowClick) {
        this.swallowClick = false
        return
      }
      // The "whole period" button of a history line.
      {
        const p = this.toMap(e.clientX, e.clientY)
        for (const [id, r] of this.histReset) {
          if (p.x < r.x || p.x > r.x + r.w || p.y < r.y || p.y > r.y + r.h) continue
          const g = this.graphs.find((x) => x.id === id)
          if (g) this.setHistView(g, undefined)
          return
        }
      }
      // A project timeline's date box: its month folds, or a folded month opens.
      {
        const at = this.ptDateAt(e.clientX, e.clientY)
        if (at) {
          this.toggleMonth(at.g, at.month)
          return
        }
      }
      // A click on a history lane (its line or its name, not an event): the axis shows that lane's
      // whole period, from its first event to its last.
      if (!this.pick(e.clientX, e.clientY)) {
        const at = this.histAt(e.clientX, e.clientY)
        const years = at ? this.inner.filter((o) => o.parent === at.g && o.hist && o.hist.lane === at.lane).map((o) => o.hist!.year) : []
        if (at && years.length) {
          const h = at.g.hist!
          let a = Math.min(...years)
          let z = Math.max(...years)
          const pad = Math.max((z - a) * 0.05, 1 / 365)
          a = Math.max(h.y0, a - pad)
          z = Math.min(h.y1, z + pad)
          this.setHistView(at.g, a <= h.y0 && z >= h.y1 ? undefined : { a, b: Math.max(z, a + 1 / 8760) })
          return
        }
      }
      const d = this.pick(e.clientX, e.clientY)
      const first = this.selected
      // A second member of the same Virtual World: Shift-click, or the click after pickSecond().
      if ((e.shiftKey || this.secondNext) && d && d.kind === 'g' && d.virtual && first && first.kind === 'g' && first.virtual && d !== first && d.world === first.world) {
        this.secondNext = false
        this.selectSecond(d)
        return
      }
      this.select(d, true)
      this.nudge(d)
    })
    on('contextmenu', (e) => {
      e.preventDefault()
      this.openMenu(e.clientX, e.clientY)
    })
    // A long press on a touch screen opens the same menu.
    on('pointerdown', (e) => {
      clearTimeout(this.pressT)
      this.pressAt = null
      if (e.pointerType === 'mouse') return
      this.pressAt = { clientX: e.clientX, clientY: e.clientY }
      this.pressT = window.setTimeout(() => {
        if (this.pressAt && this.openMenu(this.pressAt.clientX, this.pressAt.clientY)) this.swallowClick = true
        this.pressAt = null
      }, 550)
    })
    on('pointermove', (e) => {
      if (this.pressAt && Math.abs(e.clientX - this.pressAt.clientX) + Math.abs(e.clientY - this.pressAt.clientY) > 12) {
        clearTimeout(this.pressT)
        this.pressAt = null
      }
    })
    const stop = () => {
      clearTimeout(this.pressT)
      this.pressAt = null
    }
    on('pointerup', stop)
    on('pointercancel', stop)
    on('pointerleave', stop)
    on('mousemove', (e) => {
      const p = this.pick(e.clientX, e.clientY)
      cv.style.cursor = p || this.ptDateAt(e.clientX, e.clientY) ? 'pointer' : ''
      this.hoverHist = p && p.kind === 'n' && p.hist ? p : null
    })
    on('mouseleave', () => {
      this.hoverHist = null
    })
    const onResize = () => this.resize()
    window.addEventListener('resize', onResize)
    this.cleanup.push(() => window.removeEventListener('resize', onResize))
    // The canvas also changes size without the window: the chat panel pushes it aside.
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(onResize)
      ro.observe(cv)
      this.cleanup.push(() => ro.disconnect())
    }
  }

  /* ---------- drawing ---------- */
  private frame = (now: number) => {
    const dt = Math.min(0.1, Math.max(0, (now - this.lastFrame) / 1000))
    this.lastFrame = now
    if (this.playing) {
      this.setK(this.k + this.speed * dt)
      if (this.k >= this.N) {
        this.playing = false
        this.emit()
      }
    }
    this.draw()
    this.raf = requestAnimationFrame(this.frame)
  }
  hubR(h: Hub, full: boolean) {
    const c = this.skeleton ? h.seed : full ? h.members.length : h.vis
    return 3 + Math.sqrt(c) * 2.1
  }
  // Labels keep about the same size on screen at any zoom.
  private fs(base: number) {
    return Math.min(base * 2.4, base * Math.max(1, Math.pow(this.T.k / this.zoom0, 0.45))) / this.T.k
  }
  // A course image, cut to a centred square and kept small. Fetched the first time the course is
  // at least 12 px wide on screen, once per address; until then, and if it fails, the square
  // stays in the graph's colour. Garnet never reads pixels back, so no CORS request is needed.
  private pic(url: string, px: number): HTMLCanvasElement | null {
    const got = this.pics.get(url)
    if (got !== undefined) return got
    if (px < 12) return null
    this.pics.set(url, null)
    const img = new Image()
    img.decoding = 'async'
    img.referrerPolicy = 'no-referrer'
    img.onload = () => {
      const side = Math.min(img.naturalWidth, img.naturalHeight)
      if (!side) return
      const c = document.createElement('canvas')
      c.width = c.height = PIC
      c.getContext('2d')!.drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, PIC, PIC)
      this.pics.set(url, c)
    }
    img.src = url
    return null
  }
  private isNear(d: Item) {
    return !this.selected || d === this.selected || (this.near !== null && this.near.has(d))
  }
  private draw() {
    const { ctx, T, dpr, W, H } = this
    const kk = Math.floor(this.k)
    const now = performance.now()
    const sel = this.selected
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.globalAlpha = 1
    ctx.fillStyle = '#0b1220'
    ctx.fillRect(0, 0, W, H)
    ctx.setTransform(dpr * T.k, 0, 0, dpr * T.k, dpr * T.x, dpr * T.y)
    if (this.detailOn && this.flowLinks.length) {
      // Flow steps follow their graph: one row per step, wide enough apart for the labels.
      const close = T.k >= 3
      const gap = close ? Math.min(12, Math.max(4.5, this.fs(9) * 1.6)) : 4.5
      const off = close ? Math.min(30, Math.max(9, this.fs(10) * 6)) : 9
      for (const d of this.inner) {
        if (!d.flow) continue
        d.x = d.fx = d.parent.x + d.parent.r + off
        d.y = d.fy = d.parent.y + (d.flow.row - (d.parent.flowRows - 1) / 2) * gap
      }
    }
    if (this.detailOn) this.placeHistory()
    ctx.lineWidth = 0.6 / Math.sqrt(T.k)
    const line = (a: Item, b: Item) => {
      ctx.beginPath()
      ctx.moveTo(a.x, a.y)
      ctx.lineTo(b.x, b.y)
      ctx.stroke()
    }
    const touches = (l: Link) => l.source === sel || l.target === sel
    if (this.showSem) {
      ctx.strokeStyle = '#cfe0ff'
      for (const l of this.semLinks) {
        if (l.source.order >= kk || l.target.order >= kk) continue
        ctx.globalAlpha = sel ? (touches(l) && !this.second ? 0.8 : 0.03) : 0.13
        line(l.source, l.target)
      }
    }
    this.drawVirtLinks(kk, now)
    ctx.lineWidth = 0.6 / Math.sqrt(T.k)
    if (this.showMeta) {
      for (const l of this.metaLinks) {
        if (l.source.order >= kk) continue
        ctx.strokeStyle = l.target.color
        ctx.globalAlpha = sel ? (touches(l) ? 0.85 : 0.03) : 0.22
        line(l.source, l.target)
      }
    }
    if (this.detailOn) {
      for (const l of this.containLinks) {
        if (l.source.order >= kk) continue
        ctx.strokeStyle = l.target.color
        ctx.globalAlpha = sel ? (touches(l) ? 0.8 : 0.04) : 0.28
        line(l.source, l.target)
      }
      ctx.strokeStyle = '#e8eef7'
      for (const l of this.innerLinks) {
        if (l.source.order >= kk || l.target.order >= kk) continue
        // On a history line the "grew into" lines stay faint so they do not cut through the names.
        const hl = l.source.hist && l.target.hist
        // A project timeline's section stands in its band: an edge to it would cut across the band.
        if ((l.source as NodeItem).pt?.kind === 'section' || (l.target as NodeItem).pt?.kind === 'section') continue
        // A milestone plan draws its dependencies itself, solid or dashed (drawMilestonePlan).
        if ((l.source as NodeItem).pt?.kind === 'mp' && (l.target as NodeItem).pt?.kind === 'mp') continue
        ctx.globalAlpha = sel ? (touches(l) ? 0.9 : 0.04) : hl ? 0.14 : 0.4
        line(l.source, l.target)
      }
      this.drawHistoryAxes(kk)
      ctx.fillStyle = '#e8eef7'
      for (const l of this.flowLinks) {
        const tgt = l.target as GraphItem | NodeItem
        if (tgt.order >= kk) continue
        ctx.globalAlpha = sel ? (touches(l) ? 0.9 : 0.04) : 0.5
        line(l.source, l.target)
        if (!l.stem && T.k >= 3) {
          // Arrowhead at the step the edge points to.
          const ang = Math.atan2(tgt.y - l.source.y, tgt.x - l.source.x)
          const ah = Math.max(0.7, 5 / T.k)
          const hx = tgt.x - Math.cos(ang) * tgt.r
          const hy = tgt.y - Math.sin(ang) * tgt.r
          ctx.beginPath()
          ctx.moveTo(hx, hy)
          ctx.lineTo(hx - Math.cos(ang - 0.45) * ah, hy - Math.sin(ang - 0.45) * ah)
          ctx.lineTo(hx - Math.cos(ang + 0.45) * ah, hy - Math.sin(ang + 0.45) * ah)
          ctx.closePath()
          ctx.fill()
        }
      }
      for (const d of this.inner) {
        if (d.order >= kk) continue
        ctx.globalAlpha = this.isNear(d) ? 0.85 : 0.1
        // A project timeline's event is its box, and its section is its band: no dot for them.
        if (d.pt && d.pt.kind !== 'milestone') continue
        const nv = resolveNodeVisual(this.outlookRules, { label: d.label, type: d.type, status: d.status })
        ctx.fillStyle = nv.fill || (d.status && STATUS_COLOR[d.status]) || d.color
        // Flow and task column nodes are squares; every other node uses its outlook shape (default dot).
        const shape: NodeShape = d.flow ? 'square' : nv.shape
        this.traceShape(ctx, shape, d.x, d.y, d.r)
        ctx.fill()
        if (nv.rings.length) this.drawRings(ctx, shape, nv.rings, d.x, d.y, d.r, T.k)
      }
      this.drawTypeIcons(kk)
      // A ring round each node that holds the searched text.
      if (this.found) {
        ctx.strokeStyle = '#ffd166'
        ctx.lineWidth = 1.6 / T.k
        for (const d of this.inner) {
          if (d.order >= kk || !this.found.get(d.parent.id)?.has(d.nid)) continue
          ctx.globalAlpha = this.isNear(d) ? 1 : 0.15
          ctx.beginPath()
          ctx.arc(d.x, d.y, d.r * (d.flow ? 1.45 : 1) + 2.2 / T.k, 0, 6.2832)
          ctx.stroke()
        }
      }
    }
    // With the pulse layer on, graphs without a change in the week step back. Not in Version
    // mode: there every graph carries its version number, changed in the week or not.
    const pulseOn = this.pulseMode !== 'off' && !this.skeleton && (this.pulse.size > 0 || this.simPulse.size > 0)
    for (const d of this.graphs) {
      if (d.order >= kk) continue
      const age = kk - d.order
      const fresh = this.playing && age < 14
      ctx.globalAlpha = (this.isNear(d) ? 0.95 : 0.12) * (pulseOn && this.pulseMode !== 'count' && !this.pulseN(d.id) ? 0.35 : 1)
      const gv = d.virtual ? null : resolveGraphVisual(this.outlookRules, d)
      ctx.fillStyle = fresh ? '#ffffff' : gv?.fill || d.color
      const r = d.r + (fresh ? (14 - age) * 0.35 : 0)
      if (d.image) {
        // A course: a square in the graph's colour, its card image inside once it has loaded.
        ctx.fillRect(d.x - r, d.y - r, r * 2, r * 2)
        const pic = this.pic(d.image, r * 2 * T.k)
        if (pic) {
          const edge = r * 0.08
          ctx.drawImage(pic, d.x - r + edge, d.y - r + edge, (r - edge) * 2, (r - edge) * 2)
        }
        if (gv?.rings.length) this.drawRings(ctx, 'square', gv.rings, d.x, d.y, r, T.k)
        continue
      }
      const shape: NodeShape = gv?.shape || 'circle'
      this.traceShape(ctx, shape, d.x, d.y, r)
      ctx.fill()
      if (d.virtual) {
        // Not a real graph: a dashed ring round it, so a Virtual World is never read as a real one.
        ctx.save()
        ctx.strokeStyle = '#e8eef7'
        ctx.lineWidth = 1 / T.k
        ctx.setLineDash([3 / T.k, 2.5 / T.k])
        ctx.beginPath()
        ctx.arc(d.x, d.y, r + 2.2 / T.k, 0, 6.2832)
        ctx.stroke()
        ctx.restore()
      } else if (gv?.rings.length) {
        this.drawRings(ctx, shape, gv.rings, d.x, d.y, r, T.k)
      }
      const z = T.k / this.zoom0
      if (d.header && z > HEADER_FROM_Z && !fresh) {
        // Zoomed in: the header image fills the circle, inside a rim of the graph's colour.
        const pic = this.pic(d.header, Math.max(12, r * 2 * T.k))
        if (pic) {
          const inner = r * 0.92
          const a = ctx.globalAlpha
          ctx.save()
          ctx.globalAlpha = a * Math.min(1, ((z - HEADER_FROM_Z) / (HEADER_95_Z - HEADER_FROM_Z)) * 0.95)
          ctx.beginPath()
          ctx.arc(d.x, d.y, inner, 0, 6.2832)
          ctx.clip()
          ctx.drawImage(pic, d.x - inner, d.y - inner, inner * 2, inner * 2)
          ctx.restore()
          ctx.globalAlpha = a
        }
      }
    }
    if (this.trace.size && !this.skeleton) this.drawTrace(kk)
    if (pulseOn) this.drawPulse(kk, now)
    if (this.pulseMode !== 'off' && !this.skeleton && this.detailOn && (this.nodePulse.size || this.nodeWindow)) this.drawNodePulse(kk, now)
    if (this.interest.size && !this.skeleton && this.detailOn) this.drawInterest(kk, now)
    this.drawShares(kk)
    this.hubs.forEach((d, i) => {
      if (!d.vis) return
      const r = this.hubR(d, false)
      const breath = this.reduced ? 0 : Math.sin(now / 1400 + i) * 0.6
      ctx.globalAlpha = this.isNear(d) ? 0.2 : 0.04
      ctx.fillStyle = d.color
      ctx.beginPath()
      ctx.arc(d.x, d.y, r * 1.9 + breath, 0, 6.2832)
      ctx.fill()
      ctx.globalAlpha = this.isNear(d) ? 1 : 0.15
      ctx.beginPath()
      ctx.arc(d.x, d.y, r, 0, 6.2832)
      ctx.fill()
    })
    const min = T.k < 0.7 ? 12 : T.k < 1.2 ? 6 : T.k < 2.2 ? 3 : 1
    ctx.font = '500 ' + this.fs(11) + "px 'IBM Plex Sans',system-ui,sans-serif"
    ctx.textAlign = 'center'
    ctx.fillStyle = '#e8eef7'
    for (const d of this.hubs) {
      if (!d.vis || (d.vis < min && d !== sel)) continue
      ctx.globalAlpha = this.isNear(d) ? 0.92 : 0.1
      ctx.fillText(d.tag, d.x, d.y - this.hubR(d, false) - 4 / T.k)
    }
    // A Virtual World's members never get the detail view (they have no nodes on the server), so
    // their simulated member number is written inside the circle as soon as the circle is large
    // enough on screen to hold it, and their name below once zoomed in.
    for (const d of this.graphs) {
      if (!d.virtual || d.order >= kk) continue
      const m = d.virtual.members
      ctx.globalAlpha = this.isNear(d) ? 1 : 0.15
      if (m != null && d.r * T.k >= 6) {
        const txt = String(m)
        ctx.font = '600 ' + d.r * (txt.length > 2 ? 0.8 : 1) + "px 'IBM Plex Sans',system-ui,sans-serif"
        ctx.fillStyle = '#0b1220'
        ctx.textBaseline = 'middle'
        ctx.fillText(txt, d.x, d.y)
        ctx.textBaseline = 'alphabetic'
      }
      // 1.5 as the Zoom chip shows it.
      if (!this.detailOn && T.k / this.zoom0 >= 1.5) {
        ctx.font = this.fs(10) + "px 'IBM Plex Sans',system-ui,sans-serif"
        ctx.fillStyle = '#8fa0b8'
        ctx.fillText(d.title.length > 30 ? d.title.slice(0, 29) + '…' : d.title, d.x, d.y + d.r + this.fs(10) * 1.3)
      }
    }
    ctx.globalAlpha = 1
    if (this.detailOn && T.k >= 0.8) {
      // Graph titles, and node labels once zoomed in close.
      ctx.fillStyle = '#8fa0b8'
      ctx.font = this.fs(10) + "px 'IBM Plex Sans',system-ui,sans-serif"
      for (const d of this.graphs) {
        if (d.order >= kk) continue
        ctx.globalAlpha = this.isNear(d) ? 0.9 : 0.08
        const name = d.title.length > 30 ? d.title.slice(0, 29) + '…' : d.title
        ctx.fillText(d.virtual?.members != null ? `${name} · ${d.virtual.members}` : name, d.x, d.y + d.r + this.fs(10) * 1.1)
      }
      if (T.k >= 3) {
        ctx.font = this.fs(9) + "px 'IBM Plex Sans',system-ui,sans-serif"
        const spread = T.k / this.zoom0 >= SPREAD_K
        const todo: NodeItem[] = []
        // For each history node: where the next event in the same lane stands.
        const histNext = new Map<NodeItem, number>()
        const byLane = new Map<string, NodeItem[]>()
        for (const d of this.inner) {
          if (!d.hist || d.order >= kk) continue
          // One row of a lane: stacked events stand in rows of their own.
          const key = d.parent.id + '|' + d.hist.lane + '|' + Math.round(d.y * 1000)
          const list = byLane.get(key)
          if (list) list.push(d)
          else byLane.set(key, [d])
        }
        for (const list of byLane.values()) {
          list.sort((a, b) => a.x - b.x)
          for (let i = 0; i < list.length - 1; i++) histNext.set(list[i], list[i + 1].x - list[i + 1].r)
        }
        for (const d of this.inner) {
          if (d.order >= kk) continue
          if (d.hist) {
            // A history node's name to the right of it, cut to the room before the next event in
            // its lane; left out when not even the year fits. Click a node to read it whole.
            // A project timeline's section is named in its band; a note's name is written whole
            // inside its note, on as many lines as the note holds.
            if (d.pt?.kind === 'section') continue
            if (d.pt) continue // written inside its box (drawProjectTimeline)
            const room = (histNext.get(d) ?? Infinity) - d.x - d.r - 5 / T.k
            const txt = this.fitText(d.label, room)
            if (!txt) continue
            ctx.globalAlpha = this.isNear(d) ? 0.85 : 0.06
            ctx.textAlign = 'left'
            ctx.fillText(txt, d.x + d.r + 2 / T.k, d.y + this.fs(9) * 0.35)
            ctx.textAlign = 'center'
            continue
          }
          if (spread && !d.flow) {
            todo.push(d)
            continue
          }
          ctx.globalAlpha = this.isNear(d) ? (d.flow ? 0.92 : 0.75) : 0.06
          if (d.flow) {
            // Flow steps: numbered, to the right of the square, one line each.
            ctx.textAlign = 'left'
            ctx.fillText(this.flowText(d), d.x + d.r + 4 / T.k, d.y + this.fs(9) * 0.35)
            ctx.textAlign = 'center'
          } else ctx.fillText(d.label.length > 24 ? d.label.slice(0, 23) + '…' : d.label, d.x, d.y - d.r - 3 / T.k)
        }
        if (todo.length) this.spreadLabels(todo, kk)
      }
    }
    if (this.detailOn) this.drawHistoryLanes(kk)
    this.drawHistoryHover(kk)
    if (this.pulseMode === 'count' && !this.skeleton) this.drawPulseCounts(kk)
    ctx.globalAlpha = 1
  }
  // Connections between members of a Virtual World: a rose line, thicker for more exchanges a
  // week, with a point of light travelling from one member to the other and back. One exchange
  // a week takes six seconds to cross; more a week crosses faster. With reduced motion the point
  // rests in the middle. The number a week is written at the middle once zoomed in.
  private drawVirtLinks(kk: number, now: number) {
    if (!this.virtLinks.length) return
    const { ctx, T } = this
    const px = 1 / T.k
    const sel = this.selected
    const pulsing = this.pulseMode !== 'off'
    ctx.save()
    for (const l of this.virtLinks) {
      const a = l.source
      const b = l.target
      if (a.order >= kk || b.order >= kk) continue
      const two = this.second
      const lit = two ? (a === sel && b === two) || (a === two && b === sel) : !sel || a === sel || b === sel
      ctx.globalAlpha = lit ? 0.75 : 0.08
      ctx.strokeStyle = PULSE_PLAIN
      ctx.lineWidth = Math.min(4, 0.8 + l.perWeek * 0.7) * px
      ctx.beginPath()
      ctx.moveTo(a.x, a.y)
      ctx.lineTo(b.x, b.y)
      ctx.stroke()
      const period = 6000 / Math.max(0.2, l.perWeek)
      const u = this.reduced ? 0.5 : ((now + (hash(a.id + b.id) % 1000)) % (period * 2)) / period
      const t = u <= 1 ? u : 2 - u
      if (pulsing) {
        // The pulse travels the tie only while the Pulse menu is on.
        ctx.globalAlpha = lit ? 1 : 0.1
        ctx.fillStyle = '#ffd5df'
        ctx.beginPath()
        ctx.arc(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, 3.2 * px, 0, 6.2832)
        ctx.fill()
      }
      if (T.k / this.zoom0 >= 1.5) {
        ctx.font = this.fs(9) + "px 'IBM Plex Sans',system-ui,sans-serif"
        ctx.textAlign = 'center'
        ctx.fillStyle = '#ffa3ba'
        ctx.fillText(`${Math.round(l.perWeek * 10) / 10} a week`, (a.x + b.x) / 2, (a.y + b.y) / 2 - 4 * px)
      }
    }
    ctx.restore()
  }
  // Every World a graph is shared with: one small square to the left of the graph, tied to it by a
  // dashed line, the World's address beside it once zoomed in close (Tor Arne, 2026-11-19: "a small
  // square node" per World). Outlined = that World may read, filled = it may also change the graph.
  // Drawn only, not part of the simulation: the squares follow their graph and cannot be picked.
  // The left side, because a flow's steps stand in a column on the right.
  private drawShares(kk: number) {
    const { ctx, T, W, H } = this
    const label = T.k >= 3
    if (label) {
      ctx.font = this.fs(9) + "px 'IBM Plex Sans',system-ui,sans-serif"
      ctx.textAlign = 'right'
    }
    for (const d of this.graphs) {
      const shares = d.sharedWith
      if (!shares?.length || d.order >= kk) continue
      const px = d.r * T.k
      if (px < SHARE_MIN_PX) continue
      const sx = d.x * T.k + T.x
      const sy = d.y * T.k + T.y
      const reach = px * 6
      if (sx < -reach || sy < -reach || sx > W + reach || sy > H + reach) continue // outside the window
      const side = d.r * 0.42
      const gap = Math.max(side * 1.7, label ? this.fs(9) * 1.5 : 0)
      const x = d.x - (d.image ? d.r * 1.42 : d.r) - side * 2.2
      const lw = 1.1 / T.k
      ctx.globalAlpha = this.isNear(d) ? 0.9 : 0.08
      ctx.strokeStyle = SHARE_COLOR
      ctx.lineWidth = lw
      shares.forEach((sh, i) => {
        const y = d.y + (i - (shares.length - 1) / 2) * gap
        ctx.setLineDash([3 / T.k, 3 / T.k])
        ctx.beginPath()
        ctx.moveTo(d.x - d.r, d.y)
        ctx.lineTo(x + side / 2, y)
        ctx.stroke()
        ctx.setLineDash([])
        ctx.fillStyle = sh.mode === 'write' ? SHARE_COLOR : '#0b1220'
        ctx.fillRect(x - side / 2, y - side / 2, side, side)
        ctx.strokeRect(x - side / 2, y - side / 2, side, side)
        if (label) {
          ctx.fillStyle = SHARE_COLOR
          ctx.fillText(sh.world, x - side / 2 - 3 / T.k, y + this.fs(9) * 0.35)
        }
      })
    }
    ctx.setLineDash([])
    ctx.textAlign = 'center'
  }
  // How far out from a graph's centre its pulse ring stands. A course is a square: the ring goes round its corners.
  private pulseR(d: GraphItem) {
    return (d.image ? d.r * 1.42 : d.r) + 2.5 / this.T.k
  }
  // A ring round every graph that was changed in the week. Colour: the ring's colour is the count.
  // Count: one colour, the number is written beside it. Beat: one colour, a faster beat for more.
  // A node's type as an icon inside its dot or square, once the node is large enough on the
  // screen to hold one. Further out, the dots stay plain.
  private drawTypeIcons(kk: number) {
    const { ctx, T, W, H } = this
    if (!this.inner.length) return
    ctx.strokeStyle = '#0b1220'
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    for (const d of this.inner) {
      if (d.order >= kk) continue
      const px = d.r * T.k
      if (px < ICON_MIN_PX) continue
      const sx = d.x * T.k + T.x
      const sy = d.y * T.k + T.y
      if (sx < -px || sy < -px || sx > W + px || sy > H + px) continue // outside the window
      // In a project timeline only a milestone has an icon: an event is its box, with no type icon.
      if (d.pt && d.pt.kind !== 'milestone') continue
      const icon = d.pt?.kind === 'milestone' ? milestoneIcon(d.pt.icon) : typeIcon(d.icon)
      if (!icon) continue
      const s = (d.r * ICON_FILL * 2) / 24
      ctx.globalAlpha = this.isNear(d) ? 0.9 : 0.12
      ctx.save()
      ctx.translate(d.x - 12 * s, d.y - 12 * s)
      ctx.scale(s, s)
      ctx.lineWidth = 2.2
      ctx.stroke(icon)
      ctx.restore()
    }
  }
  private drawPulse(kk: number, now: number) {
    const { ctx, T } = this
    const px = 1 / T.k
    const beating = this.pulseMode === 'beat' && !this.reduced
    ctx.lineWidth = 2 * px
    for (const d of this.graphs) {
      if (d.order >= kk) continue
      const n = this.pulseN(d.id)
      if (!n) continue
      if (this.pulseMode === 'ripple') {
        this.drawRipple(d, n, now)
        continue
      }
      // Reduced motion: the beat is not animated, so the colour carries the count instead.
      const color = this.pulseMode === 'color' || (this.pulseMode === 'beat' && this.reduced) ? pulseColor(n) : PULSE_PLAIN
      const e = beating ? beat(now, n, (hash(d.id) % 1000) / 1000) : 1
      const a = (this.isNear(d) ? 0.95 : 0.12) * (beating ? 0.3 + 0.7 * e : 1)
      const rr = this.pulseR(d) + (beating ? e * 5 * px : 0)
      ctx.beginPath()
      ctx.arc(d.x, d.y, rr, 0, 6.2832)
      // A soft fill so the ring is found from far out, then the ring itself.
      ctx.globalAlpha = a * 0.18
      ctx.fillStyle = color
      ctx.fill()
      ctx.globalAlpha = a
      ctx.strokeStyle = color
      ctx.stroke()
    }
  }
  // Interest marks: a teal ring on each marked node with three rings travelling out from it, shown
  // whether the pulse layer is on or not. With reduced motion the rings stand still.
  private drawInterest(kk: number, now: number) {
    const { ctx, T } = this
    const px = 1 / T.k
    ctx.strokeStyle = INTEREST_COLOR
    for (const d of this.inner) {
      if (d.order >= kk || !this.interest.has(interestKey(d.parent.id, d.nid))) continue
      const near = this.isNear(d) ? 1 : 0.2
      const phase = (hash('i' + d.parent.id + d.nid) % 1000) / 1000
      const r0 = d.r * (d.flow ? 1.45 : 1) + 3 * px
      ctx.lineWidth = 2 * px
      ctx.globalAlpha = near
      ctx.beginPath()
      ctx.arc(d.x, d.y, r0, 0, 6.2832)
      ctx.stroke()
      ctx.lineWidth = 1.4 * px
      for (const p of ripples(now, 3, phase, this.reduced)) {
        ctx.globalAlpha = near * (this.reduced ? 0.7 - 0.5 * p : (1 - p) * Math.min(1, p * 8))
        ctx.beginPath()
        ctx.arc(d.x, d.y, r0 + (this.reduced ? p + 1 / 3 : p) * 18 * px, 0, 6.2832)
        ctx.stroke()
      }
    }
  }
  // A pulse on each node that was changed in the chosen days. Ripple: two rings travel out from
  // the node. Beat: its ring beats. Colour and Version: a still ring. With reduced motion the ring
  // stands still in every mode.
  private drawNodePulse(kk: number, now: number) {
    const { ctx, T } = this
    const px = 1 / T.k
    const ripple = this.pulseMode === 'ripple' && !this.reduced
    const beating = this.pulseMode === 'beat' && !this.reduced
    ctx.strokeStyle = PULSE_PLAIN
    for (const d of this.inner) {
      if (d.order >= kk) continue
      const w = this.nodeWindow
      if (!(w && d.upd >= w.from && d.upd <= w.to) && !this.nodePulse.get(d.parent.id)?.has(d.nid)) continue
      const near = this.isNear(d) ? 0.95 : 0.15
      const phase = (hash(d.parent.id + d.nid) % 1000) / 1000
      const e = beating ? beat(now, 4, phase) : 0
      const r0 = d.r * (d.flow ? 1.45 : 1) + 2.5 * px + e * 3 * px
      ctx.lineWidth = 1.8 * px
      ctx.globalAlpha = near * (beating ? 0.35 + 0.65 * e : 1)
      ctx.beginPath()
      ctx.arc(d.x, d.y, r0, 0, 6.2832)
      ctx.stroke()
      if (!ripple) continue
      ctx.lineWidth = 1.3 * px
      for (const p of ripples(now, 2, phase, false)) {
        ctx.globalAlpha = near * (1 - p) * Math.min(1, p * 8)
        ctx.beginPath()
        ctx.arc(d.x, d.y, r0 + p * 14 * px, 0, 6.2832)
        ctx.stroke()
      }
    }
  }
  // The search trace: an amber glow and ring on each graph a search found, weaker for each day
  // since. It stands still, and inside the pulse ring, so a change and a search are told apart.
  private drawTrace(kk: number) {
    const { ctx, T } = this
    const px = 1 / T.k
    const t0 = Date.now()
    ctx.strokeStyle = TRACE_COLOR
    ctx.fillStyle = TRACE_COLOR
    ctx.lineWidth = 1.6 * px
    for (const d of this.graphs) {
      if (d.order >= kk) continue
      const tr = this.trace.get(d.id)
      if (!tr) continue
      const s = traceStrength(tr.t, t0)
      if (s <= 0) continue
      // Never fainter than a quarter: a trace is seen until the day it is gone.
      const a = (this.isNear(d) ? 0.95 : 0.12) * (0.25 + 0.75 * s)
      const r = (d.image ? d.r * 1.42 : d.r) + 1.2 * px
      ctx.beginPath()
      ctx.arc(d.x, d.y, r + 3 * px, 0, 6.2832)
      ctx.globalAlpha = a * 0.22
      ctx.fill()
      ctx.beginPath()
      ctx.arc(d.x, d.y, r, 0, 6.2832)
      ctx.globalAlpha = a
      ctx.stroke()
    }
  }
  // Rings in water: n rings travel out from the graph and fade, so 12 changes is twelve rings at once.
  private drawRipple(d: GraphItem, n: number, now: number) {
    const { ctx, T } = this
    const px = 1 / T.k
    const r0 = this.pulseR(d)
    const span = rippleSpan(n) * px
    const near = this.isNear(d) ? 0.95 : 0.12
    const color = pulseColor(n)
    ctx.strokeStyle = color
    ctx.lineWidth = 1.5 * px
    // The graph's own ring stays, so a changed graph is found even between waves.
    ctx.globalAlpha = near
    ctx.beginPath()
    ctx.arc(d.x, d.y, r0, 0, 6.2832)
    ctx.stroke()
    for (const p of ripples(now, n, (hash(d.id) % 1000) / 1000, this.reduced)) {
      const still = this.reduced
      ctx.globalAlpha = near * (still ? 0.75 - 0.5 * p : (1 - p) * Math.min(1, p * 8))
      ctx.beginPath()
      ctx.arc(d.x, d.y, r0 + (still ? (p + 1 / Math.max(1, n)) : p) * span, 0, 6.2832)
      ctx.stroke()
    }
  }
  // Version mode: "V. n" beside every graph that has a version number, changed in the week or
  // not. The number comes with the index (Row.version); for a graph whose history has been read
  // the history's number is used. Far out only the graphs with the highest numbers are labelled.
  private drawPulseCounts(kk: number) {
    const { ctx, T } = this
    const least = T.k < 0.7 ? 50 : T.k < 1.2 ? 20 : T.k < 2.2 ? 5 : 1
    const size = this.fs(10)
    ctx.font = '600 ' + size + "px 'IBM Plex Sans',system-ui,sans-serif"
    ctx.textAlign = 'left'
    ctx.lineJoin = 'round'
    ctx.lineWidth = 3 / T.k
    ctx.strokeStyle = '#0b1220'
    ctx.fillStyle = '#e8eef7'
    for (const d of this.graphs) {
      if (d.order >= kk) continue
      const v = this.pulseVersions.get(d.id) ?? d.version
      if (v == null || (v < least && d !== this.selected)) continue
      const rr = this.pulseR(d)
      const x = d.x + rr * 0.8
      const y = d.y - rr * 0.8
      ctx.globalAlpha = this.isNear(d) ? 1 : 0.12
      ctx.strokeText(versionText(v), x, y)
      ctx.fillText(versionText(v), x, y)
    }
    ctx.textAlign = 'center'
  }
  // The history line's size on the map: wider and taller once zoomed in, so labels fit.
  private histBox(lanes: string[] = [], g?: GraphItem) {
    const close = this.T.k >= 3
    let off = 10
    if (close && lanes.length) {
      // Room for the lane names between the graph's circle and the axis, and for the graph's own
      // title, which stands centred under the circle.
      const ctx = this.ctx
      ctx.font = this.fs(8) + "px 'IBM Plex Sans',system-ui,sans-serif"
      const laneW = Math.max(...lanes.map((l) => ctx.measureText(l.length > 34 ? l.slice(0, 33) + '…' : l).width))
      ctx.font = this.fs(10) + "px 'IBM Plex Sans',system-ui,sans-serif"
      const t = g ? (g.title.length > 30 ? g.title.slice(0, 29) + '…' : g.title) : ''
      const titleW = t ? ctx.measureText(t).width : 0
      off = laneW + Math.max(0, titleW / 2 - (g?.r ?? 0)) + 12 / this.T.k
    }
    // A project timeline: one column of equal width per date, as Mermaid draws it.
    if (g?.pt) return { w: ptWidth(g.pt), gap: PT_GAP, off: 10 }
    return { w: close ? 340 * Math.pow(this.T.k / 3, 0.6) : 120, gap: close ? 9 : 4.5, off }
  }
  // History nodes follow their graph: x from the year, y from the lane.
  private placeHistory() {
    const boxes = new Map<string, ReturnType<Engine['histBox']>>()
    const loose = new Map<string, number>()
    for (const d of this.inner) {
      const h = d.parent.hist
      if (h && !d.hist && !d.flow) {
        // A node without a year (an About node): to the left of the circle, out of the lanes, in
        // columns as tall as the lanes, so it stays inside the line's room.
        const i = loose.get(d.parent.id) ?? 0
        loose.set(d.parent.id, i + 1)
        let b = boxes.get(d.parent.id)
        if (!b) boxes.set(d.parent.id, (b = this.histBox(h.lanes, d.parent)))
        const rows = Math.max(1, h.lanes.length)
        const top = d.parent.y - ((rows - 1) / 2) * b.gap
        d.x = d.fx = d.parent.x - d.parent.r - 14 / this.T.k - Math.floor(i / rows) * b.gap
        d.y = d.fy = top + (i % rows) * b.gap
        continue
      }
      if (!d.hist || !h) continue
      let b = boxes.get(d.parent.id)
      if (!b) boxes.set(d.parent.id, (b = this.histBox(h.lanes, d.parent)))
      const { w, gap, off } = b
      const pt = d.parent.pt
      if (pt?.mp && d.pt?.kind === 'mp') {
        this.placeMilestone(d, pt.mp, w, gap, off)
        continue
      }
      if (pt && d.pt) {
        // A project timeline: each item at the left of its note in its date's column; a section's
        // dot at the left end of its band.
        const colW = w / pt.cols.length
        const x0 = d.parent.x + d.parent.r + off
        const top = d.parent.y - ((h.lanes.length - 1) / 2) * gap
        const left = x0 + (d.hist.year + 0.5 - PT_NOTE / 2) * colW
        d.pt.right = left + PT_NOTE * colW
        if (d.pt.hidden) {
          // In a folded month: kept at its month's date box, out of sight.
          d.r = 0.1
          d.x = d.fx = x0 + (d.hist.year + 0.5) * colW
          d.y = d.fy = top + PT_DATE * gap
          continue
        }
        if (d.pt.kind === 'section') {
          d.r = gap * 0.16
          d.x = d.fx = x0 + d.hist.year * colW + gap * 0.4
          d.y = d.fy = top + PT_BAND * gap
          continue
        }
        d.pt.left = left
        d.pt.w = PT_NOTE * colW
        d.x = d.fx = left
        d.y = d.fy = top
        continue
      }
      d.x = d.fx = d.parent.x + d.parent.r + off + histFrac(h.y0, h.y1, h.view, d.hist.year) * w
      d.y = d.fy = d.parent.y + (d.hist.lane - (h.lanes.length - 1) / 2) * gap
      d.r = 2
    }
    this.unpackHistory()
    this.stackTimelines()
  }
  // A project timeline's notes, as Mermaid stacks them: under each date one box per event, each
  // box as tall as its text (plain, centred, wrapped at spaces), a small gap between the boxes.
  private stackTimelines() {
    const { ctx } = this
    const cols = new Map<string, NodeItem[]>()
    for (const d of this.inner) {
      if (!d.pt || !d.hist || d.pt.kind === 'section' || d.pt.hidden || !d.parent.pt || d.parent.pt.mp) continue
      const key = d.parent.id + '|' + d.hist.year
      const l = cols.get(key)
      if (l) l.push(d)
      else cols.set(key, [d])
    }
    if (!cols.size) return
    ctx.font = PT_FONT + "px 'IBM Plex Sans',system-ui,sans-serif"
    const lh = PT_FONT * 1.3
    const bottoms = new Map<GraphItem, number>()
    for (const list of cols.values()) {
      list.sort((a, b) => a.hist!.lane - b.hist!.lane)
      const g = list[0].parent
      const { gap } = this.histBox(g.hist!.lanes, g)
      const pad = lh * 0.45
      let y = g.y - ((g.hist!.lanes.length - 1) / 2) * gap
      for (const d of list) {
        const pt = d.pt!
        const w = pt.w!
        const icon = pt.kind === 'milestone' ? gap * 0.8 : 0
        pt.lines = this.wrapText(d.label, w - pad * 2 - icon, 8)
        const h = Math.max(1, pt.lines.length) * lh + pad * 1.4
        pt.top = y
        pt.h = h
        d.r = pt.kind === 'milestone' ? Math.min(gap * 0.36, h * 0.4) : Math.min(w, h) * 0.45
        d.x = d.fx = pt.kind === 'milestone' ? pt.left! + pad * 0.6 + d.r : pt.left! + w / 2
        d.y = d.fy = y + h / 2
        y += h + lh * 0.45
      }
      bottoms.set(g, Math.max(bottoms.get(g) ?? -Infinity, y))
    }
    for (const [g, b] of bottoms) {
      if (!g.pt || !g.hist) continue
      g.pt.bottom = b
      // The room below the axis grows to the tallest column, so other graphs keep out of it.
      const top = g.y - ((g.hist.lanes.length - 1) / 2) * PT_GAP
      const need = Math.ceil((b - top) / PT_GAP) + 1
      if (need > g.hist.lanes.length) g.hist.lanes = new Array(need).fill('')
    }
  }
  // Events in the same lane that would cover each other (and so each other's names) get half the
  // size, and each is moved right just enough to clear the one before it.
  private unpackHistory() {
    const lanes = new Map<string, NodeItem[]>()
    for (const d of this.inner) {
      if (!d.hist || !d.parent.hist || d.parent.pt) continue
      const key = d.parent.id + '|' + d.hist.lane
      const l = lanes.get(key)
      if (l) l.push(d)
      else lanes.set(key, [d])
    }
    const px = 1 / this.T.k
    for (const list of lanes.values()) {
      if (list.length < 2) continue
      list.sort((a, b) => a.x - b.x)
      if (!list.some((d, i) => i > 0 && d.x - list[i - 1].x < 4 + px)) continue
      let last = -Infinity
      for (const d of list) {
        d.r = 1
        d.x = d.fx = Math.max(d.x, last + 2 + px)
        last = d.x
      }
    }
  }

  // Faint lane lines, lane names on the left and decade marks above, once zoomed in.
  private drawHistoryAxes(kk: number) {
    const { ctx, T } = this
    for (const g of this.graphs) {
      const h = g.hist
      if (!h || g.order >= kk) continue
      if (g.pt) {
        if (g.pt.mp) this.drawMilestonePlan(g, g.pt.mp)
        else this.drawProjectTimeline(g)
        continue
      }
      const { w, gap, off } = this.histBox(h.lanes, g)
      const x0 = g.x + g.r + off
      const top = g.y - ((h.lanes.length - 1) / 2) * gap
      ctx.globalAlpha = this.isNear(g) ? 0.18 : 0.04
      ctx.strokeStyle = g.color
      ctx.lineWidth = Math.min(gap * 0.55, 3)
      h.lanes.forEach((_, i) => {
        ctx.beginPath()
        ctx.moveTo(x0, top + i * gap)
        ctx.lineTo(x0 + w, top + i * gap)
        ctx.stroke()
      })
      if (T.k < 3) continue
      ctx.font = this.fs(8) + "px 'IBM Plex Sans',system-ui,sans-serif"
      ctx.fillStyle = '#8fa0b8'
      ctx.globalAlpha = this.isNear(g) ? 0.85 : 0.08
      ctx.textAlign = 'center'
      // Marks follow the span shown: decades or years, or months, days or hours for a short one.
      const v = h.view
      for (const t of v ? histTicks(v.a, v.b) : histTicks(h.y0, h.y1)) {
        const x = x0 + histFrac(h.y0, h.y1, v, t.year) * w
        ctx.fillText(t.label, x, top - gap * 0.9)
      }
      this.histReset.delete(g.id)
      if (v) {
        // The strips at the edges hold what lies before and after the period: a faint wall marks
        // each, and the button above the axis brings the whole period back.
        const bottom = top + (h.lanes.length - 1) * gap
        ctx.strokeStyle = '#8fa0b8'
        ctx.lineWidth = 0.6 / T.k
        ctx.setLineDash([3 / T.k, 3 / T.k])
        for (const f of [v.a > h.y0 ? EDGE : -1, v.b < h.y1 ? 1 - EDGE : -1]) {
          if (f < 0) continue
          ctx.beginPath()
          ctx.moveTo(x0 + f * w, top - gap * 0.5)
          ctx.lineTo(x0 + f * w, bottom + gap * 0.5)
          ctx.stroke()
        }
        ctx.setLineDash([])
        const label = '↺ Whole period'
        ctx.textAlign = 'left'
        ctx.fillStyle = '#e3a008'
        const lx = x0
        const ly = top - gap * 2.1
        ctx.fillText(label, lx, ly)
        const tw = ctx.measureText(label).width
        this.histReset.set(g.id, { x: lx - 2 / T.k, y: ly - this.fs(8), w: tw + 4 / T.k, h: this.fs(8) * 1.4 })
      }
      ctx.textAlign = 'center'
    }
    ctx.lineWidth = 0.6 / Math.sqrt(T.k)
  }
  // A project timeline in the style of a Mermaid timeline: the sections as coloured bands on top,
  // a date box per column with an arrow line under them, a dashed line down each column, and each
  // event and milestone as a note in its section's colour. The names are written once zoomed in.
  private drawProjectTimeline(g: GraphItem) {
    const { ctx, T } = this
    const h = g.hist!
    const pt = g.pt!
    const { w, gap, off } = this.histBox(h.lanes, g)
    const n = pt.cols.length
    const colW = w / n
    const x0 = g.x + g.r + off
    const top = g.y - ((h.lanes.length - 1) / 2) * gap
    const near = this.isNear(g)
    const named = PT_FONT * T.k >= PT_READ_PX
    const color = (c: number) => sectionOf(pt, c)?.color ?? g.color
    const px = 1 / T.k
    ctx.save()
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    // Sections: one band over the columns each covers.
    ctx.font = '600 ' + PT_FONT * 1.25 + "px 'IBM Plex Sans',system-ui,sans-serif"
    for (const s of pt.sections) {
      const bx = x0 + s.c0 * colW + px
      const bw = (s.c1 - s.c0 + 1) * colW - 2 * px
      const by = top + PT_BAND * gap - gap * 0.42
      ctx.globalAlpha = near ? 0.85 : 0.08
      ctx.fillStyle = s.color ?? g.color
      ctx.fillRect(bx, by, bw, gap * 0.84)
      if (!named) continue
      const txt = this.fitText(s.name, bw - gap)
      if (!txt) continue
      ctx.globalAlpha = near ? 1 : 0.1
      ctx.fillStyle = '#0b1220'
      ctx.fillText(txt, bx + bw / 2, by + gap * 0.43)
    }
    // The dashed line down each column, behind the notes.
    const bottom = (pt.bottom ?? top + (h.lanes.length - 1) * gap) + gap * 0.55
    ctx.globalAlpha = near ? 0.35 : 0.05
    ctx.strokeStyle = '#8fa0b8'
    ctx.lineWidth = 0.6 * px
    ctx.setLineDash([3 * px, 3 * px])
    for (let c = 0; c < n; c++) {
      const cx = x0 + (c + 0.5) * colW
      ctx.beginPath()
      ctx.moveTo(cx, top + PT_DATE * gap + gap * 0.4)
      ctx.lineTo(cx, bottom)
      ctx.stroke()
    }
    ctx.setLineDash([])
    // The arrow line between the date boxes and the notes.
    const ay = top - gap * 0.62
    ctx.globalAlpha = near ? 0.6 : 0.06
    ctx.lineWidth = 1.2 * px
    ctx.beginPath()
    ctx.moveTo(x0, ay)
    ctx.lineTo(x0 + w + gap * 0.6, ay)
    ctx.stroke()
    ctx.fillStyle = '#8fa0b8'
    ctx.beginPath()
    ctx.moveTo(x0 + w + gap * 0.9, ay)
    ctx.lineTo(x0 + w + gap * 0.5, ay - gap * 0.2)
    ctx.lineTo(x0 + w + gap * 0.5, ay + gap * 0.2)
    ctx.closePath()
    ctx.fill()
    // A date box per column.
    ctx.font = '600 ' + PT_FONT * 1.15 + "px 'IBM Plex Sans',system-ui,sans-serif"
    for (let c = 0; c < n; c++) {
      const bx = x0 + (c + 0.5 - PT_NOTE / 2) * colW
      const by = top + PT_DATE * gap - gap * 0.38
      ctx.globalAlpha = near ? 0.9 : 0.08
      ctx.fillStyle = color(c)
      ctx.fillRect(bx, by, PT_NOTE * colW, gap * 0.76)
      if (!named) continue
      const txt = this.fitText(pt.cols[c], PT_NOTE * colW - 2 * px)
      if (!txt) continue
      ctx.globalAlpha = near ? 1 : 0.1
      ctx.fillStyle = '#0b1220'
      ctx.fillText(txt, bx + (PT_NOTE * colW) / 2, by + gap * 0.39)
    }
    // Each event as a light box in its section's colour with its text in dark, plain and centred;
    // a milestone as a full-coloured box with white text beside its icon.
    ctx.font = PT_FONT + "px 'IBM Plex Sans',system-ui,sans-serif"
    const lh = PT_FONT * 1.3
    for (const d of this.inner) {
      const p = d.pt
      if (d.parent !== g || !p || !d.hist || p.kind === 'section' || p.top == null) continue
      const mile = p.kind === 'milestone'
      const a = near ? 1 : 0.1
      ctx.globalAlpha = a
      ctx.fillStyle = mile ? d.color : color(d.hist.year)
      ctx.fillRect(p.left!, p.top, p.w!, p.h!)
      if (!mile) {
        // Lighten the section's colour, as Mermaid's notes are paler than their date.
        ctx.globalAlpha = a * 0.5
        ctx.fillStyle = '#ffffff'
        ctx.fillRect(p.left!, p.top, p.w!, p.h!)
      }
      if (!named || !p.lines?.length) continue
      ctx.globalAlpha = a
      ctx.fillStyle = mile ? '#ffffff' : '#1f2937'
      const iconW = mile ? d.r * 2 + gap * 0.2 : 0
      const cx = p.left! + iconW + (p.w! - iconW) / 2
      const y0 = p.top + p.h! / 2 - ((p.lines.length - 1) / 2) * lh
      p.lines.forEach((t, i) => ctx.fillText(t, cx, y0 + i * lh))
    }
    ctx.restore()
    ctx.lineWidth = 0.6 / Math.sqrt(T.k)
  }
  // A milestone of a plan: its box in its lane at its row; the start and the end span the lanes.
  private placeMilestone(d: NodeItem, plan: MpPlan, w: number, gap: number, off: number) {
    const g = d.parent
    const it = plan.items[d.nid]
    const p = d.pt!
    const x0 = g.x + g.r + off
    const top = g.y - ((g.hist!.lanes.length - 1) / 2) * gap
    const span = it.lane < 0
    const bw = span ? MP_COL * 1.7 : MP_COL * MP_BOX
    const left = span ? x0 + w / 2 - bw / 2 : x0 + it.lane * MP_COL + (MP_COL - bw) / 2
    const h = (span ? MP_BOX_H * 0.8 : MP_BOX_H) * gap
    const y = top + it.y * gap
    p.left = left
    p.top = y
    p.w = bw
    p.h = h
    p.right = left + bw
    const lh = PT_FONT * 1.3
    this.ctx.font = (span ? '600 ' + PT_FONT * 1.15 : PT_FONT) + "px 'IBM Plex Sans',system-ui,sans-serif"
    p.lines = this.wrapText(d.label, bw - lh * 0.9, span ? 1 : 3)
    d.r = Math.min(bw, h) * 0.45
    d.x = d.fx = left + bw / 2
    d.y = d.fy = y + h / 2
  }
  // A milestone plan as Tor Arne drew it (2026-11-26): a lane each for P, S and O with its head on
  // top, the start above and the end below spanning the lanes, a solid arrow for a dependency within
  // a lane, a dashed one across lanes, a thin line to and from the start and the end. A milestone
  // that is reached is filled with its lane's colour.
  private drawMilestonePlan(g: GraphItem, plan: MpPlan) {
    const { ctx, T } = this
    const h = g.hist!
    const { gap, off } = this.histBox(h.lanes, g)
    const x0 = g.x + g.r + off
    const top = g.y - ((h.lanes.length - 1) / 2) * gap
    const near = this.isNear(g)
    const a = near ? 1 : 0.1
    const named = PT_FONT * T.k >= PT_READ_PX
    const px = 1 / T.k
    const headTop = top - MP_HEAD * gap
    const bottom = top + (plan.height + 0.4) * gap
    ctx.save()
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    // The lanes: a pale field and a coloured head with the letter and the name.
    MP_LANES.forEach((l, i) => {
      const lx = x0 + i * MP_COL + px * 2
      const lw = MP_COL - px * 4
      ctx.globalAlpha = near ? 0.1 : 0.03
      ctx.fillStyle = l.color
      ctx.fillRect(lx, headTop, lw, bottom - headTop)
      ctx.globalAlpha = near ? 0.95 : 0.08
      ctx.fillRect(lx, headTop, lw, gap * 1.9)
      if (!named) return
      ctx.globalAlpha = a
      ctx.fillStyle = '#ffffff'
      ctx.font = '700 ' + PT_FONT * 1.7 + "px 'IBM Plex Sans',system-ui,sans-serif"
      ctx.fillText(l.key, lx + lw / 2, headTop + gap * 0.72)
      ctx.font = '600 ' + PT_FONT * 0.95 + "px 'IBM Plex Sans',system-ui,sans-serif"
      const t = this.fitText(l.name, lw - gap * 0.4)
      if (t) ctx.fillText(t, lx + lw / 2, headTop + gap * 1.45)
    })
    const by = new Map<string, NodeItem>()
    for (const d of this.inner) if (d.parent === g && d.pt?.kind === 'mp' && d.pt.top != null) by.set(d.nid, d)
    // The dependencies, behind the boxes.
    const head = (x: number, y: number, ang: number, size: number) => {
      ctx.beginPath()
      ctx.moveTo(x, y)
      ctx.lineTo(x - Math.cos(ang - 0.45) * size, y - Math.sin(ang - 0.45) * size)
      ctx.lineTo(x - Math.cos(ang + 0.45) * size, y - Math.sin(ang + 0.45) * size)
      ctx.closePath()
      ctx.fill()
    }
    const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))
    for (const dep of plan.deps) {
      const A = by.get(dep.s)?.pt
      const B = by.get(dep.t)?.pt
      if (!A || !B || A.top == null || B.top == null) continue
      const ia = plan.items[dep.s]
      const ib = plan.items[dep.t]
      const ax = A.left! + A.w! / 2
      const bx = B.left! + B.w! / 2
      if (dep.kind === 'x') {
        const right = ib.lane > ia.lane
        const x1 = right ? A.right : A.left!
        const y1 = A.top + A.h! * 0.62
        const x2 = right ? B.left! + B.w! * 0.12 : B.right - B.w! * 0.12
        const y2 = B.top - px
        const c2y = y2 - MP_ROW * gap * 0.45
        ctx.globalAlpha = near ? 0.85 : 0.06
        ctx.strokeStyle = ctx.fillStyle = '#c8d2e0'
        ctx.lineWidth = Math.max(0.3, 1.3 * px)
        ctx.setLineDash([gap * 0.32, gap * 0.22])
        ctx.beginPath()
        ctx.moveTo(x1, y1)
        ctx.bezierCurveTo(x1 + (right ? 1 : -1) * MP_COL * 0.22, y1 + gap * 0.1, x2, c2y, x2, y2)
        ctx.stroke()
        ctx.setLineDash([])
        head(x2, y2, Math.PI / 2, gap * 0.34)
        continue
      }
      let x1 = ax
      let x2 = bx
      if (dep.kind === 'end') {
        if (ia.lane < 0) x1 = clamp(bx, A.left! + gap, A.right - gap)
        if (ib.lane < 0) x2 = clamp(ax, B.left! + gap, B.right - gap)
      }
      const y1 = A.top + A.h!
      const y2 = B.top - px
      ctx.globalAlpha = near ? (dep.kind === 'end' ? 0.5 : 0.9) : 0.06
      ctx.strokeStyle = ctx.fillStyle = dep.kind === 'end' ? '#8fa0b8' : '#c8d2e0'
      ctx.lineWidth = dep.kind === 'end' ? Math.max(0.2, 0.8 * px) : Math.max(0.3, 1.4 * px)
      // A straight line that would pass behind another box (a milestone stacked in the same lane)
      // would look like a dependency it is not. It runs instead down the lane's left margin and
      // enters the box from the side (2026-11-28).
      let hidden = false
      for (const [id, o] of by) {
        const q = o.pt!
        if (id === dep.s || id === dep.t || q.top == null) continue
        if (Math.min(x1, x2) < q.right && Math.max(x1, x2) > q.left! && q.top < y2 && q.top + q.h! > y1) {
          hidden = true
          break
        }
      }
      if (hidden) {
        const lane = ib.lane >= 0 ? ib.lane : ia.lane
        const gx = x0 + lane * MP_COL + (MP_COL * (1 - MP_BOX)) / 4
        const jog = gap * 0.35
        ctx.beginPath()
        if (ia.lane < 0) {
          const sx = clamp(gx, A.left! + gap, A.right - gap)
          ctx.moveTo(sx, y1)
          ctx.lineTo(sx, y1 + jog)
          ctx.lineTo(gx, y1 + jog)
        } else {
          ctx.moveTo(A.left!, A.top + A.h! / 2)
          ctx.lineTo(gx, A.top + A.h! / 2)
        }
        if (ib.lane < 0) {
          const tx = clamp(gx, B.left! + gap, B.right - gap)
          ctx.lineTo(gx, y2 - jog)
          ctx.lineTo(tx, y2 - jog)
          ctx.lineTo(tx, y2)
          ctx.stroke()
          head(tx, y2, Math.PI / 2, gap * (dep.kind === 'end' ? 0.26 : 0.34))
        } else {
          const ty = B.top + B.h! / 2
          ctx.lineTo(gx, ty)
          ctx.lineTo(B.left! - px, ty)
          ctx.stroke()
          head(B.left! - px, ty, 0, gap * (dep.kind === 'end' ? 0.26 : 0.34))
        }
        continue
      }
      ctx.beginPath()
      ctx.moveTo(x1, y1)
      ctx.lineTo(x2, y2)
      ctx.stroke()
      head(x2, y2, Math.atan2(y2 - y1, x2 - x1), gap * (dep.kind === 'end' ? 0.26 : 0.34))
    }
    // The boxes: the start and the end light with dark text, a milestone outlined in its lane's
    // colour with its code (P1 …) in the corner; filled when it is reached.
    const lh = PT_FONT * 1.3
    for (const [nid, d] of by) {
      const p = d.pt!
      const it = plan.items[nid]
      const span = it.lane < 0
      const col = span ? '#e8eef7' : MP_LANES[it.lane].color
      ctx.globalAlpha = a
      ctx.beginPath()
      ctx.roundRect(p.left!, p.top!, p.w!, p.h!, gap * 0.28)
      ctx.fillStyle = span ? '#e8eef7' : it.done ? col : '#f8fafc'
      ctx.fill()
      if (!span) {
        ctx.strokeStyle = col
        ctx.lineWidth = gap * 0.12
        ctx.stroke()
      }
      if (!named || !p.lines?.length) continue
      const dark = span || !it.done
      if (!span) {
        ctx.textAlign = 'left'
        ctx.font = '700 ' + PT_FONT * 0.85 + "px 'IBM Plex Sans',system-ui,sans-serif"
        ctx.fillStyle = dark ? col : '#ffffff'
        ctx.fillText(it.code + (it.done ? ' ✓' : ''), p.left! + lh * 0.45, p.top! + lh * 0.6)
        ctx.textAlign = 'center'
      }
      ctx.font = (span ? '700 ' + PT_FONT * 1.15 : '500 ' + PT_FONT) + "px 'IBM Plex Sans',system-ui,sans-serif"
      ctx.fillStyle = dark ? '#1f2937' : '#ffffff'
      const cy = span ? p.top! + p.h! / 2 : p.top! + lh * 0.95 + (p.h! - lh * 0.95) / 2
      const y0 = cy - ((p.lines.length - 1) / 2) * lh
      p.lines.forEach((t, i) => ctx.fillText(t, p.left! + p.w! / 2, y0 + i * lh))
    }
    ctx.restore()
    ctx.lineWidth = 0.6 / Math.sqrt(T.k)
  }
  // Lane names, drawn last so that names held at the screen's left edge stay above the events.
  private drawHistoryLanes(kk: number) {
    const { ctx, T } = this
    if (T.k < 3) return
    ctx.font = this.fs(8) + "px 'IBM Plex Sans',system-ui,sans-serif"
    for (const g of this.graphs) {
      const h = g.hist
      if (!h || g.pt || g.order >= kk) continue
      const { w, gap, off } = this.histBox(h.lanes, g)
      ctx.font = this.fs(8) + "px 'IBM Plex Sans',system-ui,sans-serif"
      const x0 = g.x + g.r + off
      const top = g.y - ((h.lanes.length - 1) / 2) * gap
      ctx.fillStyle = '#8fa0b8'
      ctx.globalAlpha = this.isNear(g) ? 0.85 : 0.08
      ctx.textAlign = 'right'
      // When the axis is panned past the left edge, the lane names stay at that edge, on a dark
      // ground, so each row can still be told.
      // Right of the info panels on the left (about 360 px wide) on a wide screen.
      const edge = (-T.x + (this.W > 900 ? this.leftPanels + 8 : 8)) / T.k
      h.lanes.forEach((lane, i) => {
        const txt = lane.length > 34 ? lane.slice(0, 33) + '…' : lane
        const tw = ctx.measureText(txt).width
        const right = Math.max(x0 - 3 / T.k, edge + tw)
        // Past the end of the axis there is no row left to name.
        if (right > x0 + w) return
        const y = top + i * gap
        if (right > x0 - 3 / T.k + 0.01) {
          const a = ctx.globalAlpha
          ctx.globalAlpha = 1
          ctx.fillStyle = '#0b1220'
          ctx.fillRect(right - tw - 6 / T.k, y - this.fs(8) * 0.9, tw + 14 / T.k, this.fs(8) * 1.8)
          ctx.globalAlpha = a
        }
        // The lane's name in its dots' colour, so it reads as the key to them.
        ctx.fillStyle = h.colors?.[i] ?? '#8fa0b8'
        ctx.fillText(txt, right, y + this.fs(8) * 0.35)
      })
      ctx.textAlign = 'center'
    }
  }
  // The whole name of the history event under the mouse, on a dark ground above everything else.
  // Events close together in a lane leave no room for each other's names; this shows them.
  private drawHistoryHover(kk: number) {
    const d = this.hoverHist
    const { ctx, T } = this
    if (!d || !d.hist || d.order >= kk || T.k < 3) return
    ctx.font = this.fs(9) + "px 'IBM Plex Sans',system-ui,sans-serif"
    const tw = ctx.measureText(d.label).width
    const h = this.fs(9)
    const x = d.x + d.r + 2 / T.k
    const y = d.y - d.r - h * 0.9
    ctx.globalAlpha = 1
    ctx.fillStyle = '#0b1220'
    ctx.fillRect(x - 4 / T.k, y - h * 0.95, tw + 8 / T.k, h * 1.5)
    ctx.strokeStyle = '#8fa0b8'
    ctx.lineWidth = 0.6 / T.k
    ctx.strokeRect(x - 4 / T.k, y - h * 0.95, tw + 8 / T.k, h * 1.5)
    ctx.fillStyle = '#e6edf7'
    ctx.textAlign = 'left'
    ctx.fillText(d.label, x, y)
    ctx.textAlign = 'center'
    ctx.lineWidth = 0.6 / Math.sqrt(T.k)
  }
  // A label broken into lines that fit the width (the font already set), at most max lines; the
  // last line ends with … when the label is longer than that.
  private wrapText(label: string, room: number, max: number): string[] {
    if (room <= 0) return []
    const m = (t: string) => this.ctx.measureText(t).width
    const words = label.split(/\s+/).filter(Boolean)
    const lines: string[] = []
    let i = 0
    while (i < words.length && lines.length < max) {
      let line = words[i]
      if (m(line) > room) {
        // One word wider than the note: as much of it as fits, the rest on the next line.
        let n = line.length - 1
        while (n > 1 && m(line.slice(0, n)) > room) n--
        lines.push(line.slice(0, n))
        words[i] = line.slice(n)
        continue
      }
      i++
      while (i < words.length && m(line + ' ' + words[i]) <= room) line += ' ' + words[i++]
      lines.push(line)
    }
    if (i < words.length && lines.length) {
      const last = lines.length - 1
      lines[last] = this.fitText(lines[last] + ' ' + words.slice(i).join(' '), room) || lines[last]
    }
    return lines
  }
  // The longest start of a label that fits the width (the font already set), with … when cut.
  // Empty when not even the first word (the year, on a history line) fits.
  private fitText(label: string, room: number) {
    const m = (t: string) => this.ctx.measureText(t).width
    if (m(label) <= room) return label
    const first = label.split(' ')[0]
    if (m(first) > room) return ''
    let lo = first.length
    let hi = label.length
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2)
      if (m(label.slice(0, mid).trimEnd() + '…') <= room) lo = mid
      else hi = mid - 1
    }
    return lo >= label.length ? label : label.slice(0, lo).trimEnd() + (lo > first.length ? '…' : '')
  }
  private flowText(d: NodeItem) {
    const lab = d.label.length > 44 ? d.label.slice(0, 43) + '…' : d.label
    return (d.flow?.num ? d.flow.num + '. ' : d.status === 'done' ? '✓ ' : '') + lab
  }
  // Each name goes where it is free: above, right, left, below. When all four are taken it moves
  // outward, away from its graph, with a thin line back to the node. No free place: left out.
  private spreadLabels(list: NodeItem[], kk: number) {
    const { ctx, T } = this
    const h = this.fs(9)
    const gap = 3 / T.k
    const pad = 1.5 / T.k
    const reach = 140 / T.k
    const boxes: [number, number, number, number][] = []
    const vx0 = -T.x / T.k - reach
    const vy0 = -T.y / T.k - reach
    const vx1 = (this.W - T.x) / T.k + reach
    const vy1 = (this.H - T.y) / T.k + reach
    const seen = (n: Item) => n.x > vx0 && n.x < vx1 && n.y > vy0 && n.y < vy1
    const free = (a: number, b: number, c: number, e: number) => {
      for (const o of boxes) if (a < o[2] && c > o[0] && b < o[3] && e > o[1]) return false
      return true
    }
    const short = (t: string, n: number) => (t.length > n ? t.slice(0, n - 1) + '…' : t)
    for (const d of this.graphs) {
      if (d.order >= kk || !seen(d)) continue
      boxes.push([d.x - d.r, d.y - d.r, d.x + d.r, d.y + d.r])
      const tw = (ctx.measureText(short(d.title, 30)).width * 10) / 9
      boxes.push([d.x - tw / 2, d.y + d.r + this.fs(10) * 0.2, d.x + tw / 2, d.y + d.r + this.fs(10) * 1.35])
    }
    for (const d of this.inner) {
      if (d.order >= kk || !seen(d)) continue
      boxes.push([d.x - d.r, d.y - d.r, d.x + d.r, d.y + d.r])
      if (d.flow) boxes.push([d.x + d.r + 4 / T.k, d.y - h / 2, d.x + d.r + 4 / T.k + ctx.measureText(this.flowText(d)).width, d.y + h / 2])
    }
    // With something selected, its own names get the first pick of places.
    list = list.filter(seen)
    if (this.selected) list.sort((a, b) => (this.isNear(b) ? 1 : 0) - (this.isNear(a) ? 1 : 0))
    ctx.textAlign = 'left'
    ctx.lineWidth = 0.8 / T.k
    ctx.strokeStyle = '#9fb0c8'
    for (const d of list) {
      const text = short(d.label, 28)
      const w = ctx.measureText(text).width
      let put: [number, number] | null = null
      let lead: [number, number] | null = null
      const tries: [number, number][] = [
        [d.x - w / 2, d.y - d.r - gap - h],
        [d.x + d.r + gap, d.y - h / 2],
        [d.x - d.r - gap - w, d.y - h / 2],
        [d.x - w / 2, d.y + d.r + gap],
      ]
      for (let j = 0; j < 4 && !put; j++) if (free(tries[j][0] - pad, tries[j][1] - pad, tries[j][0] + w + pad, tries[j][1] + h + pad)) put = tries[j]
      let ux = d.x - d.parent.x
      let uy = d.y - d.parent.y
      const ul = Math.hypot(ux, uy)
      if (ul < 1e-6) {
        ux = 0
        uy = -1
      } else {
        ux /= ul
        uy /= ul
      }
      for (let j = 1; j <= 9 && !put; j++) {
        const ax = d.x + ux * (d.r + gap + j * h * 1.4)
        const ay = d.y + uy * (d.r + gap + j * h * 1.4)
        const bx = ux > 0.3 ? ax + gap : ux < -0.3 ? ax - gap - w : ax - w / 2
        const by = uy > 0.3 ? ay : uy < -0.3 ? ay - h : ay - h / 2
        if (free(bx - pad, by - pad, bx + w + pad, by + h + pad)) {
          put = [bx, by]
          lead = [ax, ay]
        }
      }
      if (!put) continue
      boxes.push([put[0] - pad, put[1] - pad, put[0] + w + pad, put[1] + h + pad])
      const a = this.isNear(d) ? 0.75 : 0.06
      if (lead) {
        ctx.globalAlpha = a * 0.55
        ctx.beginPath()
        ctx.moveTo(d.x + ux * d.r, d.y + uy * d.r)
        ctx.lineTo(lead[0], lead[1])
        ctx.stroke()
      }
      ctx.globalAlpha = a
      ctx.fillText(text, put[0], put[1] + h * 0.82)
    }
    ctx.textAlign = 'center'
  }

  private traceShape(ctx: CanvasRenderingContext2D, shape: NodeShape, x: number, y: number, r: number) {
    ctx.beginPath()
    if (shape === 'square') {
      ctx.rect(x - r, y - r, r * 2, r * 2)
    } else if (shape === 'diamond') {
      const s = r * 1.25
      ctx.moveTo(x, y - s)
      ctx.lineTo(x + s, y)
      ctx.lineTo(x, y + s)
      ctx.lineTo(x - s, y)
      ctx.closePath()
    } else if (shape === 'triangle') {
      const s = r * 1.3
      for (let i = 0; i < 3; i++) {
        const a = -Math.PI / 2 + (i * Math.PI * 2) / 3
        const px = x + Math.cos(a) * s
        const py = y + Math.sin(a) * s
        if (i === 0) ctx.moveTo(px, py)
        else ctx.lineTo(px, py)
      }
      ctx.closePath()
    } else if (shape === 'oval') {
      ctx.ellipse(x, y, r * 1.35, r * 0.85, 0, 0, 6.2832)
    } else if (shape === 'hexagon') {
      const s = r * 1.15
      for (let i = 0; i < 6; i++) {
        const a = -Math.PI / 6 + (i * Math.PI * 2) / 6
        const px = x + Math.cos(a) * s
        const py = y + Math.sin(a) * s
        if (i === 0) ctx.moveTo(px, py)
        else ctx.lineTo(px, py)
      }
      ctx.closePath()
    } else if (shape === 'star') {
      const outer = r * 1.35
      const inner = r * 0.6
      for (let i = 0; i < 10; i++) {
        const a = -Math.PI / 2 + (i * Math.PI) / 5
        const rad = i % 2 === 0 ? outer : inner
        const px = x + Math.cos(a) * rad
        const py = y + Math.sin(a) * rad
        if (i === 0) ctx.moveTo(px, py)
        else ctx.lineTo(px, py)
      }
      ctx.closePath()
    } else {
      ctx.arc(x, y, r, 0, 6.2832)
    }
  }

  private drawRings(ctx: CanvasRenderingContext2D, shape: NodeShape, rings: VisualRing[], x: number, y: number, r: number, k: number) {
    ctx.save()
    for (let i = 0; i < rings.length; i++) {
      const ring = rings[i]
      const pad = (2.4 + i * 2.2) / k
      ctx.strokeStyle = ring.color
      ctx.lineWidth = ring.width / k
      ctx.setLineDash(ring.style === 'dashed' ? [3 / k, 2.5 / k] : [])
      this.traceShape(ctx, shape, x, y, r + pad)
      ctx.stroke()
    }
    ctx.restore()
  }
}
