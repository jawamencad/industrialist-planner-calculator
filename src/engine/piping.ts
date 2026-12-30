import { newId, sameLink } from './edit';
import { endDistance, endsTouch, placedEnds } from './geometry';
import type { Connection, Layout, PartDef, PortRef } from './types';

type Catalog = ReadonlyMap<string, PartDef>;
/** What an arrow can lead to or from: an end of a machine, a pipe piece, or one lane of an intersection. */
export interface PipeNode { part: string; ports: string[] }
export type Piped = { layout: Layout; error?: undefined } | { layout?: undefined; error: string };

/** The nodes of a part. A valve has three: its input, its bypass and its output. */
export function nodesOf(part: string, def: PartDef): PipeNode[] {
  const groups = new Map<string, string[]>(), valve = /_valve_control$/.test(def.id);
  for (const p of def.ports) {
    if (p.type !== 'product') continue;
    const key = def.kind === 'machine' ? p.id : valve ? p.id.replace(/_[ab]$/, '') : def.joinedLanes ? '' : (p.lane ?? ''), list = groups.get(key);
    if (list) list.push(p.id); else groups.set(key, [p.id]);
  }
  return [...groups.values()].map((ports) => ({ part, ports }));
}

const has = (n: PipeNode, r: PortRef) => r.part === n.part && n.ports.includes(r.port);

/** The two ends that lie closest, with something going from the first to the second. */
function closest(layout: Layout, catalog: Catalog, from: PipeNode, to: PipeNode): { from: PortRef; to: PortRef } | null {
  const ends = (n: PipeNode) => { const p = layout.parts.find((x) => x.id === n.part), d = p && catalog.get(p.partId); return p && d ? placedEnds(p, d).filter((e) => n.ports.includes(e.port.id)) : []; };
  let best: { from: PortRef; to: PortRef } | null = null, near = Infinity;
  for (const a of ends(from)) for (const b of ends(to)) {
    if (a.port.direction === 'input' || b.port.direction === 'output' || a.port.product_type !== b.port.product_type || (a.port.width >= 2) !== (b.port.width >= 2)) continue;
    const away = endsTouch(a, b) ? 0 : 1 + endDistance(a, b);
    if (away < near) { near = away; best = { from: { part: from.part, port: a.port.id }, to: { part: to.part, port: b.port.id } }; }
  }
  return best;
}

/** What still has to leave a node (more than 0) or to come in (less than 0). A valve counts as a whole when something leaves it. */
function balance(layout: Layout, catalog: Catalog, n: PipeNode): number {
  const valve = /_valve_control$/.test(catalog.get(layout.parts.find((p) => p.id === n.part)?.partId ?? '')?.id ?? ''), own = (r: PortRef) => (valve ? r.part === n.part : has(n, r));
  return layout.connections.reduce((s, c) => s + (own(c.to) ? (c.flow ?? 0) : 0) - (own(c.from) ? (c.flow ?? 0) : 0), 0);
}
const productsAt = (l: readonly Connection[], n: PipeNode) => l.filter((c) => has(n, c.from) || has(n, c.to) || (n.ports.some((p) => /^(in|out|side_)/.test(p)) && (c.from.part === n.part || c.to.part === n.part))).flatMap((c) => (c.productId ? [c.productId] : []));
const MIXED = 'These two pipes carry different products.', NO_WAY = 'Nothing can flow from the one to the other.';

/** The ends that an arrow between two nodes gets. When only the other way round works, it is turned round. */
function aim(layout: Layout, catalog: Catalog, a: PipeNode, b: PipeNode) {
  const ends = closest(layout, catalog, a, b);
  if (ends) return { from: a, to: b, ends };
  const turned = closest(layout, catalog, b, a);
  return turned && { from: b, to: a, ends: turned };
}
/** The arrows that are there already, just as `joinNodes` would lead them. */
export function sameArrows(layout: Layout, catalog: Catalog, a: PipeNode, b: PipeNode): Connection[] {
  const find = (m: PipeNode, n: PipeNode) => layout.connections.filter((c) => has(m, c.from) && has(n, c.to)), there = find(a, b);
  // Only between ends that work one way does it not matter which one was first.
  return there.length || closest(layout, catalog, a, b) ? there : find(b, a);
}

/**
 * Leads an arrow from one node to another. When only the other way round works, that is what it does.
 * It carries what the second one still needs, or else what the first one has left. As in the game,
 * the same arrow once more takes it out.
 */
export function joinNodes(layout: Layout, catalog: Catalog, a: PipeNode, b: PipeNode): Piped {
  if (a.part === b.part && a.ports[0] === b.ports[0]) return { error: NO_WAY };
  const there = new Set(sameArrows(layout, catalog, a, b));
  if (there.size) return { layout: { ...layout, connections: layout.connections.filter((c) => !there.has(c)) } };
  const way = aim(layout, catalog, a, b);
  if (!way) return { error: NO_WAY };
  const { from, to, ends } = way;
  // An arrow that leads the other way turns round.
  const back = layout.connections.find((c) => has(to, c.from) && has(from, c.to));
  if (back) return { layout: { ...layout, connections: layout.connections.map((c) => (c === back ? { ...c, ...ends } : c)) } };
  const products = new Set([...productsAt(layout.connections, from), ...productsAt(layout.connections, to)]);
  if (products.size > 1) return { error: MIXED };
  const left = balance(layout, catalog, from), need = -balance(layout, catalog, to), flow = need > 1e-9 && left > 1e-9 ? Math.min(need, left) : Math.max(need, left);
  const product = [...products][0], c: Connection = { id: newId('c'), ...ends, ...(product ? { productId: product } : {}), ...(flow > 1e-9 ? { flow } : {}) };
  return { layout: { ...layout, connections: [...layout.connections, c] } };
}

/** Leads one end of an arrow to another node. What it carries stays the same. */
export function moveArrow(layout: Layout, catalog: Catalog, id: string, which: 'from' | 'to', node: PipeNode): Piped {
  const old = layout.connections.find((c) => c.id === id);
  if (!old || has(node, old[which])) return { layout };
  const part = layout.parts.find((p) => p.id === old[which === 'from' ? 'to' : 'from'].part), def = part && catalog.get(part.partId), keep = def && nodesOf(part.id, def).find((n) => has(n, old[which === 'from' ? 'to' : 'from']));
  const ends = keep && (which === 'from' ? closest(layout, catalog, node, keep) : closest(layout, catalog, keep, node));
  if (!ends) return { error: NO_WAY };
  const rest = layout.connections.filter((c) => c !== old);
  if (rest.some((c) => sameLink(c, ends.from, ends.to))) return { error: 'These are already connected.' };
  if (old.productId && productsAt(rest, node).some((p) => p !== old.productId)) return { error: MIXED };
  return { layout: { ...layout, connections: layout.connections.map((c) => (c === old ? { ...c, ...ends } : c)) } };
}
