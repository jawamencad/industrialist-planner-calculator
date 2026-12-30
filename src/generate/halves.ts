import { endsTouch, placedEnds } from '../engine/geometry';
import type { Connection, Layout, PartDef, PlacedPart, PortRef, Rotation } from '../engine/types';
import { lockedParts } from './netlist';

type Catalog = ReadonlyMap<string, PartDef>;
const VALVE = /^(pipe_(?:item|fluid)_3)_valve_control$/;
interface Half { valve: PlacedPart; in: Connection[]; side: Connection; out: Connection }

/** Valves that send half to one side and half straight on. A junction does the same without a setting. */
export function halves(layout: Layout, catalog: Catalog, which: (p: PlacedPart) => boolean = () => true): Half[] {
  const valves = new Map(layout.parts.filter((p) => VALVE.test(p.partId) && catalog.has(p.partId) && which(p)).map((p) => [p.id, p]));
  if (!valves.size) return [];
  const parts = new Map(layout.parts.map((p) => [p.id, p])), locked = lockedParts(layout, catalog), links = new Map<string, Connection[]>(), marked = new Set(layout.outside?.map((o) => o.at.part));
  for (const c of layout.connections) for (const r of [c.from, c.to]) if (valves.has(r.part)) { const l = links.get(r.part); if (l) l.push(c); else links.set(r.part, [c]); }
  const end = (r: PortRef) => { const p = parts.get(r.part), d = p && catalog.get(p.partId); return p && d && placedEnds(p, d).find((e) => e.port.id === r.port); };
  /** Pieces only join where their ends meet. A quantum connection to the valve could be out of reach for them. */
  const meets = (c: Connection) => { const a = end(c.from), b = end(c.to); return !!a && !!b && endsTouch(a, b); };
  const out: Half[] = [];
  for (const [id, valve] of valves) {
    const own = links.get(id) ?? [], into = own.filter((c) => c.to.part === id), side = own.filter((c) => c.from.part === id && c.from.port.startsWith('side_')), on = own.filter((c) => c.from.part === id && c.from.port === 'out');
    if (locked.has(id) || marked.has(id) || !into.length || side.length !== 1 || on.length !== 1 || !own.every(meets)) continue;
    const a = side[0]!.flow, b = on[0]!.flow;
    if (a && b && Math.abs(a - b) <= 1e-6 * a) out.push({ valve, in: into, side: side[0]!, out: on[0]! });
  }
  return out;
}

/** Puts a short pipe, a junction and another short pipe in the place of each of these valves. They take the same three tiles. */
export function useJunctions(layout: Layout, catalog: Catalog, id: (prefix: string) => string, which?: (p: PlacedPart) => boolean): { layout: Layout; count: number } {
  const found = halves(layout, catalog, which);
  if (!found.length) return { layout, count: 0 };
  const gone = new Set(found.map((h) => h.valve.id)), parts = layout.parts.filter((p) => !gone.has(p.id)), swap = new Map<string, PortRef>(), more: Connection[] = [];
  for (const h of found) {
    const kind = VALVE.exec(h.valve.partId)![1]!, ends = placedEnds(h.valve, catalog.get(h.valve.partId)!), at = (port: string) => ends.find((e) => e.port.id === port)!;
    const first = at('in'), last = at('out'), side = at(h.side.from.port), flat = (h.valve.rotation % 2) as Rotation;
    const place = (p: Omit<PlacedPart, 'id'>): { p: PlacedPart; port: (s: string) => string } => { const part = { id: id('p'), ...p }; parts.push(part); return { p: part, port: (s) => placedEnds(part, catalog.get(part.partId)!).find((e) => e.side === s)!.port.id }; };
    const a = place({ partId: `${kind}_short`, ...first.tiles[0]!, rotation: flat }), b = place({ partId: `${kind}_short`, ...last.tiles[0]!, rotation: flat });
    const open = [first.side, last.side, side.side], def = catalog.get(`${kind}_junction`)!, turn = ([0, 1, 2, 3] as Rotation[]).find((rotation) => { const s = placedEnds({ id: '', partId: def.id, x: 0, y: 0, rotation }, def).map((e) => e.side); return open.every((o) => s.includes(o)); })!;
    const j = place({ partId: def.id, ...side.tiles[0]!, rotation: turn });
    swap.set(`${h.valve.id}|in`, { part: a.p.id, port: a.port(first.side) });
    swap.set(`${h.valve.id}|out`, { part: b.p.id, port: b.port(last.side) });
    swap.set(`${h.valve.id}|${side.port.id}`, { part: j.p.id, port: j.port(side.side) });
    const product = h.side.productId ? { productId: h.side.productId } : {};
    more.push({ id: id('c'), from: { part: a.p.id, port: a.port(last.side) }, to: { part: j.p.id, port: j.port(first.side) }, ...product, flow: h.side.flow! + h.out.flow! });
    more.push({ id: id('c'), from: { part: j.p.id, port: j.port(last.side) }, to: { part: b.p.id, port: b.port(first.side) }, ...product, flow: h.out.flow! });
  }
  const is = (r: PortRef) => swap.get(`${r.part}|${r.port}`) ?? r;
  return { layout: { ...layout, parts, connections: [...layout.connections.map((c) => (gone.has(c.from.part) || gone.has(c.to.part) ? { ...c, from: is(c.from), to: is(c.to) } : c)), ...more] }, count: found.length };
}
