# Garnet

**Your knowledge as one living map.** Garnet shows a World's **knowledge universe**: all its knowledge graphs as one growing network: graphs, meta areas, the nodes inside each graph, and how it all grows over time.

*"De som bøter garnet"*: it is not the people who made the net who matter most, but the people who mend it.

Open it at **[garnet.vegr.ai](https://garnet.vegr.ai)**. Garnet is part of [VEGR.AI](https://vegr.ai).

---

## What you can do

### Explore your knowledge
- See all your graphs as a network, grouped by meta area and World.
- Zoom in to see the nodes inside a graph. When a graph has a header image, it appears inside the graph as you zoom in.
- Filter by meta area, node type, or the dates a graph was created or updated.
- Search the map for a whole word. Garnet looks through the graphs you are viewing and keeps the ones that contain it. Graphs you found by searching get a fading mark.
- Mark a node as interesting from the right-click menu. It ripples on the map in its own colour until you remove the mark. The mark is kept in your browser, not written to the graph.
- See flows and tasks as columns. Open tasks are red, finished tasks are green.
- Show a crowded graph as cards, in columns by month.
- Follow growth over time on a timeline of new graphs and nodes per month.

### See what is alive
- **Pulse layer:** graphs that changed recently beat on the map. The pulse bar explains it in words and shows the three most active graphs.
- **Node pulse:** a node updated today pulses on its own, not just its graph.

### Open each kind of content the right way
- Click a node and it opens where it belongs: in the panel on the right, in a full window (diagrams get zoom and pan), or as a card.
- YouTube videos, album videos and audio play in the right-hand panel.
- Mermaid diagrams open in a full window with zoom.
- Each node type has its own icon.

### Tell stories in time
- **History lines:** events placed on a time axis that adjusts to the span, from centuries down to hours.
- **Project timelines:** sections, dated events and milestones drawn in the map.
- **Milestone plans (PSO):** person, system and organisation result paths from "agreement made" to "delivered according to the agreement", following the dependencies.

### Model organisations
- **Virtual Worlds:** describe a World that does not exist yet, such as an association and its members, and see it on the map. Members can be sized by their numbers.

### Work with the map
- A chat panel on the left that knows what you have chosen on the map.
- Speak instead of typing. Your words appear live while you talk.
- Rename or delete a graph, add a header image, or add a meta area from the right-click menu.
- Add or remove a meta area on many graphs at once.
- Screen recorder with microphone and a presenter camera bubble.
- Garnet remembers where you were, so you can come back to the same view.

---

## Your World, your look

Every World owner can give their knowledge universe its own look, and it is all set in knowledge graphs, not code.

| Layer | Graph | What it decides |
|---|---|---|
| **Outlook rules** | `#GARNET-OUTLOOK`, one per World | How graphs and nodes look on the map before anyone clicks: shape (circle, square, diamond, triangle, oval, star, hexagon), fill colour, and ring colour, style and width. A rule can match on status, node type, meta area, World, what is shared, title or label. Each rule adds a line to the map's legend. |
| **View rules** | "Garnet – visningsregler" | Where a clicked node opens: in the panel on the right, in a full window, or as a card. |
| **Brand** | `#BRAND-<host>` | Garnet's look and sign-in text for each World's address. |

If a World has no outlook rules of its own, Garnet uses the shared VEGR.AI rules. It never uses another customer's rules.

The rules can be edited in Garnet's Rules panel, or by any AI assistant connected to the VEGR.AI MCP server. Both work on the same nodes.

---

## Security in layers

You decide exactly how far your knowledge reaches. Nothing is open unless a role or a grant opens it.

**Who has access**
- **System Owner:** runs the platform and reaches every World.
- **World owner** (the World's founder or account holder): the only one who can give, change or revoke access. Access that was given cannot be passed on.
- **World members** (people carrying the World's tag): work in the World's graphs together.
- **Everyone else:** only through a share or a grant.

**Share a graph with another World** (right-click, Share with World…)
- Every member of the other World can reach the graph: read only, or read and write. Stop sharing at any time.
- The graph stays where it is: not moved, not copied, same links.
- Only people who reach the graph in its own World can share it. Someone who got it through a share cannot pass it on.

**Grants, at four levels** (the Grants panel)
1. One graph
2. A chosen set of graphs
3. A meta area. This keeps up with the content: new graphs with that tag are shared automatically.
4. A whole World, delegated to a named person (30 days by default)

- A grant goes to another World or to a named person.
- Permission: read, write, or manage. Manage means running the World, and only comes with a whole-World grant.
- Recordings and audio stay blocked unless the grant includes them.
- Revoking works at once, and expiry is checked every time. Every grant records who gave it and when; revoked grants stay in the history.

**In the knowledge universe**
- Signed out, Garnet shows only published graphs.
- A small square beside a graph for each World it is shared with. An outlined square means that World may read; a filled square means it may also change the graph.
- Nothing changes by itself: every change names the graph and waits for your yes. The chat pauses before any tool that changes something.

---

## Sign in

Use the bar at the top right. You get a sign-in link by email, in Norwegian or English.

---

## For developers

React 19, TypeScript, Vite, a d3-force canvas engine. Data comes from the VEGR.AI MCP server (knowledge.vegvisr.org) as the signed-in person.

```bash
npm install
npm run dev
```

Working notes for AI assistants are in `CLAUDE.md`.
