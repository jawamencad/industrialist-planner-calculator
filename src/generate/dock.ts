import { testLink } from '../engine/checker';
import { boundsOf } from '../engine/edit';
import { endDistance, endsTouch, placedEnds, type PipeEnd } from '../engine/geometry';
import type { Connection, LayoutSettings, PartDef, PlacedPart, PortRef } from '../engine/types';
import { frontOf } from './generate';
import { shapesOf, softTouch, type Cluster, type NetEnd, type Netlist, type NetPlan, type Shape } from './netlist';
import { tilesOf } from './pipes';

type Catalog = ReadonlyMap<string, PartDef>;
/** How much larger two joined machines may be than on their own, as joining also saves the pipes. */
const WASTE = 1.2;
/** What a pipe that is no longer needed is worth, in tiles. */
const LINK = 12;
const EXTRA = { normal: 0, simple: 3, extreme: 8 };

/** Every part and used end, seen from the first part, so that equal pairs are worked out once. */
const signature = (c: Cluster, used: ReadonlySet<string>, catalog: Catalog) => {
  const o = c.parts[0]!;
  return c.parts.map((p) => [p.partId, p.x - o.x, p.y - o.y, p.rotation, catalog.get(p.partId)!.ports.filter((q) => used.has(`${p.id}|${q.id}`)).map((q) => q.id)]);
};

export interface Link { from: PortRef; to: PortRef }
interface Fit { parts: PlacedPart[]; made: number[] }

/**
 * The parts of `b`, placed so that the first link needs no pipe. The other links between the two
 * may come true as well, as with a Firebox against a Boiler, where both water ends meet.
 */
function fit(a: Cluster, b: Cluster, links: Link[], width: Map<string, 1 | 2>, catalog: Catalog, settings: LayoutSettings): Fit | null {
  const used: ReadonlySet<string> = new Set(width.keys()), sa = shapesOf(a, used, catalog)[0]!, box = boundsOf(a.parts, catalog)!, far = settings.quantum === 'off' ? 1 : 3;
  const endsOf = (p: PlacedPart) => placedEnds(p, catalog.get(p.partId)!), inA = new Map(a.parts.map((p) => [p.id, endsOf(p)]));
  /** A rectangle around the parts and the places that their pipes need. Null when a pipe has no place. */
  const wanted = (parts: PlacedPart[], done: ReadonlySet<string>): number | null => {
    const tiles = new Map<string, number>(), fronts = new Set<string>();
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    const grow = (x: number, y: number) => { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x + 1); y1 = Math.max(y1, y + 1); };
    for (const p of parts) for (const t of tilesOf(p, catalog.get(p.partId)!)) { const k = `${t.x},${t.y}`; tiles.set(k, (tiles.get(k) ?? 0) + 1); grow(t.x, t.y); }
    for (const p of parts) for (const e of endsOf(p)) {
      const w = width.get(`${p.id}|${e.port.id}`);
      if (!w || done.has(`${p.id}|${e.port.id}`)) continue;
      if (e.tiles.some((t) => tiles.get(`${t.x},${t.y}`)! > 1)) return null;
      const { block } = frontOf(p, catalog.get(p.partId)!, e.port.id);
      for (let y = block.y; y < block.y + w; y++) for (let x = block.x; x < block.x + w; x++) { const k = `${x},${y}`; if (tiles.has(k) || fronts.has(k)) return null; fronts.add(k); grow(x, y); }
    }
    return (x1 - x0) * (y1 - y0);
  };
  const none = new Set<string>(), alone = (wanted(a.parts, none) ?? Infinity) + (wanted(b.parts, none) ?? Infinity);
  /** Quick test of a link. The checker has the last word. */
  const maybe = (l: Link, ofB: Map<string, PipeEnd[]>): boolean => {
    const from = inA.get(l.from.part) ?? ofB.get(l.from.part)!, to = inA.get(l.to.part) ?? ofB.get(l.to.part)!, end = from.find((e) => e.port.id === l.from.port)!;
    if (settings.quantum === 'off') return endDistance(end, to.find((e) => e.port.id === l.to.port)!) <= 1;
    return Math.min(...to.map((e) => endDistance(end, e))) <= 3 && from.some((x) => to.some((y) => endsTouch(x, y)));
  };
  const first = links[0]!, flip = !inA.has(first.from.part), [mineRef, otherRef] = flip ? [first.to, first.from] : [first.from, first.to];
  const mine = inA.get(mineRef.part)!, spots: { score: number; shape: Shape; x: number; y: number; made: number[] }[] = [];
  for (const shape of shapesOf(b, used, catalog)) {
    const ends = new Map(shape.parts.map((p) => [p.id, endsOf(p)])), inner = ends.get(otherRef.part)!, seen = new Set<string>();
    // With quantum piping, any end of the receiving machine may be near the output.
    const anchors = (l: PipeEnd[], port: string, taking: boolean) => (far > 1 && taking ? l : l.filter((e) => e.port.id === port));
    for (const m of anchors(mine, mineRef.port, flip)) for (const e of anchors(inner, otherRef.port, !flip)) for (let dy = -far; dy <= far; dy++) for (let dx = -far; dx <= far; dx++) {
      const x = m.tiles[0]!.x - e.tiles[0]!.x + dx, y = m.tiles[0]!.y - e.tiles[0]!.y + dy;
      if (seen.has(`${x},${y}`)) continue;
      seen.add(`${x},${y}`);
      if (!softTouch(sa, box.x, box.y, shape, x, y, settings.clipping)) continue;
      const size = (Math.max(box.x + box.width, x + shape.w) - Math.min(box.x, x)) * (Math.max(box.y + box.height, y + shape.h) - Math.min(box.y, y));
      if (size > alone * WASTE + 2 * LINK * links.length) continue;
      const moved = new Map([...ends].map(([id, l]) => [id, l.map((q) => ({ ...q, tiles: q.tiles.map((t) => ({ x: t.x + x, y: t.y + y })) }))]));
      if (!maybe(first, moved)) continue;
      const made = links.flatMap((l, i) => (i === 0 || maybe(l, moved) ? [i] : []));
      spots.push({ score: size - LINK * made.length, shape, x, y, made });
    }
  }
  spots.sort((p, q) => p.score - q.score);
  let best: (Fit & { score: number }) | null = null, tests = 0;
  for (const s of spots) {
    if (best && s.score >= best.score) break;
    if (tests++ > 150) break;
    const parts = s.shape.parts.map((p) => ({ ...p, x: p.x + s.x, y: p.y + s.y })), all = [...a.parts, ...parts];
    let extra = 0;
    const made = s.made.filter((i) => { const l = links[i]!, kind = testLink(all, { id: 'x', ...l }, catalog, settings); if (kind) extra += EXTRA[kind]; return kind; });
    if (made[0] !== 0) continue;
    const size = wanted(all, new Set(made.flatMap((i) => [links[i]!.from, links[i]!.to].map((r) => `${r.part}|${r.port}`))));
    if (size === null || size > alone * WASTE + 2 * LINK * made.length) continue;
    const score = size + extra - LINK * made.length;
    if (!best || score < best.score) best = { parts, made, score };
  }
  return best;
}

/**
 * Puts machines that feed each other end to end, so that they need no pipe in between. The toggles
 * decide what is allowed: touching ends always, overlaps with clipping, other ends with quantum
 * piping. Returns null when nothing can be joined.
 */
export function dock(list: Netlist, catalog: Catalog, settings: LayoutSettings, most: number, /** Machines that stay on their own. */ alone: ReadonlySet<string> = new Set()): Netlist | null {
  const clusters = list.clusters.map((c) => ({ ...c })), nets = list.nets.map((n) => ({ ...n, ends: [...n.ends] }));
  const owner = new Map(clusters.flatMap((c) => c.parts.map((p) => [p.id, c] as const))), gone = new Set<Cluster>();
  const width = new Map(nets.flatMap((n) => n.ends.flatMap((e) => (e.ref ? [[e.key, n.width] as const] : []))));
  const cache = new Map<string, { made: number[]; places: Pick<PlacedPart, 'x' | 'y' | 'rotation'>[] } | null>();
  const touching = new Map<Cluster, Set<NetPlan>>();
  for (const n of nets) for (const e of n.ends) if (e.ref) { const c = owner.get(e.ref.part)!, l = touching.get(c); if (l) l.add(n); else touching.set(c, new Set([n])); }
  const direct: Connection[] = [];
  const middle = (e: NetEnd) => { const p = owner.get(e.ref!.part)!.parts.find((x) => x.id === e.ref!.part)!; return { x: p.x, y: p.y }; };
  /** Whether one end gives exactly what the other takes. */
  const equal = (n: NetPlan, a: NetEnd, b: NetEnd) => n.ends.length === 2 || (n.known && Math.abs(a.amount - b.amount) <= 1e-6 * Math.max(1, a.amount));
  const join = (n: NetPlan, a: NetEnd, b: NetEnd): boolean => {
    const ca = owner.get(a.ref!.part)!, cb = owner.get(b.ref!.part)!;
    if (ca === cb || ca.fixed || cb.fixed || ca.parts.length + cb.parts.length > most || [...ca.parts, ...cb.parts].some((p) => alone.has(p.partId))) return false;
    // Joined drills would stand far too close.
    if (ca.parts.some((p) => catalog.get(p.partId)!.spacing && cb.parts.some((q) => q.partId === p.partId))) return false;
    const links: { n: NetPlan; a: NetEnd; b: NetEnd }[] = [{ n, a, b }], busy = new Set([a, b]);
    for (const m of touching.get(ca) ?? []) {
      const side = (e: NetEnd) => { const c = e.ref && owner.get(e.ref.part); return c === ca ? 1 : c === cb ? 2 : 0; };
      for (const x of m.ends) for (const y of m.ends) {
        if (x.way !== 'in' || y.way !== 'out' || busy.has(x) || busy.has(y) || side(x) + side(y) !== 3 || !side(x) || !side(y) || !equal(m, x, y)) continue;
        busy.add(x); busy.add(y);
        links.push({ n: m, a: x, b: y });
      }
    }
    const used = new Set(width.keys()), at = (r: PortRef) => { const i = ca.parts.findIndex((p) => p.id === r.part); return [i, i < 0 ? cb.parts.findIndex((p) => p.id === r.part) : 0, r.port]; }, o = ca.parts[0]!;
    const key = JSON.stringify([signature(ca, used, catalog), signature(cb, used, catalog), links.map((l) => [at(l.a.ref!), at(l.b.ref!)])]);
    let found = cache.get(key);
    if (found === undefined) {
      const f = fit(ca, cb, links.map((l) => ({ from: l.a.ref!, to: l.b.ref! })), width, catalog, settings);
      found = f && { made: f.made, places: cb.parts.map((p) => { const q = f.parts.find((x) => x.id === p.id)!; return { x: q.x - o.x, y: q.y - o.y, rotation: q.rotation }; }) };
      cache.set(key, found);
    }
    if (!found) return false;
    ca.parts = [...ca.parts, ...found.places.map((f, i) => ({ ...cb.parts[i]!, x: o.x + f.x, y: o.y + f.y, rotation: f.rotation }))];
    for (const p of cb.parts) owner.set(p.id, ca);
    gone.add(cb);
    touching.set(ca, new Set([...(touching.get(ca) ?? []), ...(touching.get(cb) ?? [])]));
    for (const i of found.made) {
      const l = links[i]!;
      l.n.ends = l.n.ends.filter((e) => e !== l.a && e !== l.b);
      width.delete(l.a.key); width.delete(l.b.key);
      direct.push({ id: `d${direct.length}`, from: l.a.ref!, to: l.b.ref!, ...(l.n.product ? { productId: l.n.product } : {}), ...(l.n.known ? { flow: l.a.amount } : {}) });
    }
    return true;
  };
  // Pairs first. In larger networks, whoever gives exactly what another takes can be joined too.
  for (const n of [...nets].sort((p, q) => p.ends.length - q.ends.length)) {
    for (const a of n.ends.filter((e) => e.way === 'in' && e.ref)) {
      const same = n.ends.filter((e) => e.way === 'out' && e.ref && n.ends.includes(a) && equal(n, a, e)), p = middle(a);
      const near = same.map((e) => { const q = middle(e); return { e, away: Math.abs(p.x - q.x) + Math.abs(p.y - q.y) }; }).sort((x, y) => x.away - y.away || (x.e.key < y.e.key ? -1 : 1));
      for (const { e } of near.slice(0, 3)) if (n.ends.includes(a) && n.ends.includes(e) && join(n, a, e)) break;
    }
  }
  if (!direct.length) return null;
  const names = new Set(list.kept.connections.map((c) => c.id));
  for (const c of direct) while (names.has(c.id)) c.id = `d${c.id}`;
  return { ...list, clusters: clusters.filter((c) => !gone.has(c)), nets: nets.filter((n) => n.ends.length), kept: { ...list.kept, connections: [...list.kept.connections, ...direct] } };
}
