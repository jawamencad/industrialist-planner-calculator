import { findPort } from './geometry';
import type { Layout, Outside, PartDef, PlacedPart, PortRef } from './types';

export interface FlowEnd { ref: PortRef; amount: number }
/** Everything that one product runs through: pipes, splits, crossings and the machine ends they lead to. */
export interface Flow {
  product: string | null;
  /** Machine ends it comes from and goes to. */
  from: FlowEnd[];
  to: FlowEnd[];
  outside: Outside[];
  /** The pipe lanes it uses, as part id and lane. `null` stands for all lanes of a part that joins them. */
  lanes: { part: string; lane: string | null; amount: number }[];
  connections: string[];
  /** Per second, through the whole network. */
  total: number;
  /** False when some amounts are not known. */
  known: boolean;
}
export interface Trace {
  /** The flow at an end of any part, and how much passes there. */
  at(ref: PortRef): { flow: Flow; amount: number } | null;
}

const laneOf = (def: PartDef, port: string): string | null => {
  const p = findPort(def, port);
  return def.joinedLanes || p?.type !== 'product' ? null : (p.lane ?? '');
};

const keyOf = (part: string, pipe: boolean, end: string | null) => `${part}\n${pipe ? 'lane' : 'port'}\n${end ?? '*'}`;

/** Follows the connections of a layout. Work grows with the number of connections only. */
export function traceLayout(layout: Layout, catalog: ReadonlyMap<string, PartDef>): Trace {
  const parts = new Map(layout.parts.map((p): [string, PlacedPart] => [p.id, p]));
  interface Node { part: string; port: string | null; lane: string | null; into: number; out: number; parent: Node }
  const nodes = new Map<string, Node>();
  const nodeOf = (r: PortRef): Node | null => {
    const def = catalog.get(parts.get(r.part)?.partId ?? '');
    if (!def || !findPort(def, r.port)) return null;
    const pipe = def.kind === 'pipe', lane = pipe ? laneOf(def, r.port) : null, key = keyOf(r.part, pipe, pipe ? lane : r.port);
    let n = nodes.get(key);
    if (!n) { n = { part: r.part, port: pipe ? null : r.port, lane, into: 0, out: 0 } as Node; n.parent = n; nodes.set(key, n); }
    return n;
  };
  const root = (n: Node): Node => { while (n.parent !== n) { n.parent = n.parent.parent; n = n.parent; } return n; };
  const unknown = new Set<Node>();
  for (const c of layout.connections) {
    const a = nodeOf(c.from), b = nodeOf(c.to);
    if (!a || !b) continue;
    a.out += c.flow ?? 0; b.into += c.flow ?? 0;
    if (c.flow === undefined) unknown.add(a);
    root(b).parent = root(a);
  }
  for (const o of layout.outside ?? []) { if (o.power) continue; const n = nodeOf(o.at); if (n) { if (o.way === 'in') n.into += o.amount; else n.out += o.amount; } }
  const flows = new Map<Node, Flow>();
  const flowOf = (n: Node): Flow => {
    const r = root(n);
    let f = flows.get(r);
    if (!f) flows.set(r, (f = { product: null, from: [], to: [], outside: [], lanes: [], connections: [], total: 0, known: true }));
    return f;
  };
  for (const n of nodes.values()) {
    const f = flowOf(n);
    if (n.port === null) f.lanes.push({ part: n.part, lane: n.lane, amount: Math.max(n.into, n.out) });
    else {
      const ref = { part: n.part, port: n.port };
      if (n.out > 0 || layoutGives(ref)) f.from.push({ ref, amount: n.out });
      else f.to.push({ ref, amount: n.into });
    }
  }
  function layoutGives(ref: PortRef) { const p = findPort(catalog.get(parts.get(ref.part)!.partId)!, ref.port); return p?.direction === 'output'; }
  for (const c of layout.connections) { const a = nodeOf(c.from); if (a) { const f = flowOf(a); f.connections.push(c.id); f.product ??= c.productId ?? null; } }
  for (const o of layout.outside ?? []) { if (o.power) continue; const n = nodeOf(o.at); if (n) { const f = flowOf(n); f.outside.push(o); f.product ??= o.productId ?? null; } }
  for (const n of unknown) flowOf(n).known = false;
  for (const f of flows.values()) f.total = Math.max(f.from.reduce((s, e) => s + e.amount, 0) + f.outside.reduce((s, o) => s + (o.way === 'in' ? o.amount : 0), 0), f.to.reduce((s, e) => s + e.amount, 0) + f.outside.reduce((s, o) => s + (o.way === 'out' ? o.amount : 0), 0));
  return {
    at(ref) {
      const def = catalog.get(parts.get(ref.part)?.partId ?? '');
      if (!def) return null;
      const n = nodes.get(keyOf(ref.part, def.kind === 'pipe', def.kind === 'pipe' ? laneOf(def, ref.port) : ref.port));
      return n ? { flow: flowOf(n), amount: Math.max(n.into, n.out) } : null;
    },
  };
}
