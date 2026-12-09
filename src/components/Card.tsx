import { useEffect, useState } from 'react'
import { loadGraph } from '../api/kg'
import type { Item, NodeItem, Pair } from '../engine/Engine'
import { EditorLink, useEditorBase } from '../lib/editorLink'
import { textHtml } from '../lib/graphRules'
import { dayOf, SHARED } from '../lib/rows'
import type { User } from '../lib/types'


// The node's own text, read from the graph (already cached when the node is drawn).
function NodeText({ graphId, nodeId, user }: { graphId: string; nodeId: string; user: User }) {
  const [html, setHtml] = useState('<p>Loading the text…</p>')
  useEffect(() => {
    let live = true
    setHtml('<p>Loading the text…</p>')
    loadGraph(user, graphId)
      .then((g) => {
        const node = g.nodes.find((n) => n.id === nodeId)
        if (live) setHtml(node ? textHtml(node) : '<p>The node was not found in the graph.</p>')
      })
      .catch((e) => {
        if (live) setHtml('<p>Could not load the text from the graph (' + String(e?.message || 'unknown error').replace(/[<>&]/g, '') + ').</p>')
      })
    return () => {
      live = false
    }
  }, [graphId, nodeId, user])
  // textHtml escapes everything it takes from the graph before adding its own tags.
  return <div className="cardBody" dangerouslySetInnerHTML={{ __html: html }} />
}

// SEO page badge + one-click social share bar for any graph with a live SEO page.
function SeoShareBar({ graphId, title, world, initialSlug }: { graphId: string; title: string; world: string; initialSlug?: string }) {
  const host = world ? `seo.${world}` : 'seo.vegvisr.org'
  const [slug, setSlug] = useState(initialSlug || '')
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    setSlug(initialSlug || '')
    setCopied(false)
    let live = true
    // Confirm live SEO page via /meta-by-graph (also works when index cache predates seoSlug).
    fetch(`https://${host}/meta-by-graph?graphId=${encodeURIComponent(graphId)}`, { headers: { Accept: 'application/json' } })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (live && j?.slug) setSlug(String(j.slug))
      })
      .catch(() => {})
    return () => {
      live = false
    }
  }, [graphId, host, initialSlug])

  if (!slug) return null
  const seoUrl = `https://${host}/graph/${encodeURIComponent(slug)}`
  const encUrl = encodeURIComponent(seoUrl)
  const encText = encodeURIComponent(title)

  const copy = () => {
    navigator.clipboard?.writeText(seoUrl).then(() => {
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1800)
    }).catch(() => {})
  }

  return (
    <div className="seoShare">
      <div className="seoShareHead">
        <span className="seoBadge">SEO</span>
        <a href={seoUrl} target="_blank" rel="noopener noreferrer" className="seoLink">
          {host}/graph/{slug}
        </a>
      </div>
      <div className="seoShareBtns">
        <button type="button" className="seoBtn" onClick={copy}>
          {copied ? 'Copied!' : 'Copy link'}
        </button>
        <a className="seoBtn" href={`https://www.facebook.com/sharer/sharer.php?u=${encUrl}`} target="_blank" rel="noopener noreferrer">
          Facebook
        </a>
        <a className="seoBtn" href={`https://www.linkedin.com/sharing/share-offsite/?url=${encUrl}`} target="_blank" rel="noopener noreferrer">
          LinkedIn
        </a>
        <a className="seoBtn" href={`https://twitter.com/intent/tweet?url=${encUrl}&text=${encText}`} target="_blank" rel="noopener noreferrer">
          X
        </a>
        <a className="seoBtn" href={`https://wa.me/?text=${encodeURIComponent(`${title} ${seoUrl}`)}`} target="_blank" rel="noopener noreferrer">
          WhatsApp
        </a>
        <a className="seoBtn" href={`mailto:?subject=${encText}&body=${encodeURIComponent(`${title}\n\n${seoUrl}`)}`}>
          Email
        </a>
      </div>
    </div>
  )
}

export function Card({ item, user, N, trace, skeleton, scopeAll, pair, onPickSecond, onClose, onDiagram }: { item: Item | null; user: User; N: number; trace?: { text: string; color: string }; skeleton: boolean; scopeAll: boolean; pair: Pair | null; onPickSecond: () => void; onClose: () => void; onDiagram: (n: NodeItem) => void }) {
  // After "Select a second member": the next click on the map picks it.
  const [picking, setPicking] = useState<string | null>(null)
  // A Virtual World has no editor of its own: its defining graph opens in the platform editor.
  const editor = useEditorBase(item?.kind === 'g' ? (item.virtual ? '' : item.world) : item?.kind === 'n' ? item.parent.world : '')
  if (!item) return null
  let title = ''
  let meta = ''
  let body = null
  let link: { graphId: string; text: string } | null = null
  if (item.kind === 'h') {
    title = item.tag
    meta = skeleton ? `${item.seed} graphs on 13 Nov 2026` : `${item.vis} of ${item.members.length} graphs shown at this point in the history`
  } else if (item.kind === 'n') {
    title = item.label
    meta = 'Node' + (item.type ? ' of type ' + item.type : '') + ' in the graph ' + item.parent.title + (item.links.length ? ` · ${item.links.length} edges` : '')
    body = <NodeText graphId={item.parent.id} nodeId={item.nid} user={user} />
    link = { graphId: item.parent.id, text: 'Open Knowledge Graph' }
  } else if (item.virtual && pair && pair.a === item) {
    // Two members of a Virtual World selected together: what ties them.
    const short = (t: string) => (t.length > 34 ? t.slice(0, 33) + '…' : t)
    title = `${short(pair.a.title)} ⇄ ${short(pair.b.title)}`
    meta =
      (pair.perWeek != null ? `Tie: ${Math.round(pair.perWeek * 10) / 10} exchanges a week.` : 'No tie is defined between these two.') +
      ` Pulse: ${pair.a.title} ${pair.pulseA || 'none'} · ${pair.b.title} ${pair.pulseB || 'none'}.` +
      ' Strength: not set for this tie.' +
      ` Members of the Virtual World ${item.world.replace(/ \(virtual\)$/, '')}; the numbers come from the graph that defines it.`
    link = { graphId: item.virtual.graphId, text: 'Open the graph that defines this Virtual World' }
  } else if (item.virtual) {
    // A member of a Virtual World: not a graph on the server, only a node in the defining graph.
    title = item.title
    meta = `Member of the Virtual World ${item.world.replace(/ \(virtual\)$/, '')}. This World is not real: it is defined in a knowledge graph and has no account of its own.` + (item.tags.length ? ' · ' + item.tags.join(' ') : '') + (item.virtual.members != null ? ` · Simulated members: ${item.virtual.members} (an invented number)` : '')
    body = <NodeText graphId={item.virtual.graphId} nodeId={item.virtual.nodeId} user={user} />
    link = { graphId: item.virtual.graphId, text: 'Open the graph that defines this Virtual World' }
  } else {
    const d = item
    title = d.title
    meta =
      (d.t ? 'Created ' + dayOf(d.t) + ' · ' : '') +
      `Graph ${d.order + 1} of ${N} · ${d.n} nodes · ${d.status} · ` +
      (d.tags.length ? d.tags.join(' ') : 'no meta area') +
      (scopeAll ? ' · World: ' + (d.world || SHARED) : '') +
      (d.sharedVia ? ` · shared with ${d.sharedVia} from ${d.world} (${d.sharedMode === 'write' ? 'read and write' : 'read only'})` : '') +
      (d.sharedWith?.length ? ' · shared with ' + d.sharedWith.map((s) => `${s.world} (${s.mode === 'write' ? 'read and write' : 'read only'})`).join(', ') : '') +
      (d.sem.length ? ` · ${d.sem.length} semantic links` : '') +
      (d.types.length ? ' · node types: ' + d.types.join(', ') : '') +
      (d.live ? ' · live at ' + d.live : '')
    link = { graphId: d.id, text: 'Open Knowledge Graph' }
  }
  return (
    <div className="card">
      <button className="x" type="button" aria-label="Close" onClick={onClose}>
        ×
      </button>
      <h2>{title}</h2>
      <p>{meta}</p>
      {trace && <p style={{ color: trace.color }}>{trace.text}</p>}
      {body}
      {item.kind === 'g' && item.virtual && !(pair && pair.a === item) && (
        <p>
          <button
            type="button"
            className="ghost"
            onClick={() => {
              setPicking(item.id)
              onPickSecond()
            }}
          >
            Select a second member
          </button>{' '}
          {picking === item.id ? 'Now click another member on the map.' : 'or Shift-click another member, to see what ties the two.'}
        </p>
      )}
      {item.kind === 'n' && item.type === 'mermaid-diagram' && (
        <p>
          <button type="button" className="ghost" onClick={() => onDiagram(item)}>
            Show the diagram
          </button>
        </p>
      )}
      {item.kind === 'g' && !item.virtual && (
        <SeoShareBar graphId={item.id} title={item.title} world={item.world} initialSlug={item.seoSlug} />
      )}
      {link && (
        <div className="cardlink">
          <EditorLink editor={editor} graphId={link.graphId} text={link.text} />
        </div>
      )}
    </div>
  )
}
