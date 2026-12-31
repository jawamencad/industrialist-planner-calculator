import { boundsOf, partBox, rotateGroup } from '../engine/edit';
import { forksOf } from '../engine/fork';
import { edgeDistance, findPort, middleOf, partShape, placedEnds, placedNodes } from '../engine/geometry';
import { RULES } from '../engine/rules';
import type { Connection, Layout, Outside, PartDef, PlacedPart, PortRef, ProductType, Rotation, Wire } from '../engine/types';
import { TRANSFORMER, type Demand } from './power';
import { turbineJoints } from './turbine';
import { turnRows, type Hop, type Lane, type Rows } from './rows';

type Catalog = ReadonlyMap<string, PartDef>;
/** Pieces that only lead a pipe on. Converters and valves count as machines here. */
export const isPiece = (p: PlacedPart, catalog: Catalog) => catalog.get(p.partId)?.kind === 'pipe' && /_(short|medium|long|turn|junction|section|intersection|passthrough)$/.test(p.partId);

/** An end that a network of pipes has to reach. Without `ref` it is a place at the edge. */
export interface NetEnd { key: string; ref?: PortRef; way: 'in' | 'out'; name: string; amount: number }
export interface NetPlan { width: 1 | 2; type: ProductType; product: string; known: boolean; ends: NetEnd[] }
/** Parts that keep their places relative to each other. */
export interface Cluster { parts: PlacedPart[]; fixed: boolean; /** Set when these are rows of equal machines. */ rows?: Rows; /** Other ways to stand the same rows. */ others?: Cluster[]; /** Ends that use another, equal end instead. */ swap?: ReadonlyMap<string, string> }
export interface Netlist {
  clusters: Cluster[];
  nets: NetPlan[];
  /** Stays exactly as it is: locked pipes, loose pipes, and everything that hangs on them. */
  kept: { parts: PlacedPart[]; connections: Connection[]; wires: Wire[]; outside: Outside[] };
  demands: Omit<Demand, 'centre'>[];
  /** Locked poles, which can be used again. */
  poles: PlacedPart[];
}

export const refKey = (r: PortRef) => `${r.part}|${r.port}`;

/** Transformers that stand between poles, as the generator places them. Like poles, they go wherever the power needs them. */
export function relaysOf(layout: Layout, catalog: Catalog): Set<string> {
  const poles = new Set(layout.parts.filter((p) => catalog.get(p.partId)?.pole).map((p) => p.id)), found = new Set(layout.parts.filter((p) => p.partId === TRANSFORMER && !p.step && !p.locked).map((p) => p.id)), into = new Set<string>(), out = new Set<string>();
  for (const w of layout.wires) {
    if (found.has(w.from.part)) { if (poles.has(w.to.part)) out.add(w.from.part); else found.delete(w.from.part); }
    if (found.has(w.to.part)) { if (poles.has(w.from.part)) into.add(w.to.part); else found.delete(w.to.part); }
  }
  for (const c of layout.connections) { found.delete(c.from.part); found.delete(c.to.part); }
  return new Set([...found].filter((p) => into.has(p) && out.has(p) && layout.wires.every((w) => w.to.part !== p || (findPort(catalog.get(TRANSFORMER)!, w.to.port) as { power_type?: string }).power_type === 'HV')));
}

/** Parts that automatic tools must not touch: locked ones, and those in a locked area. */
export function lockedParts(layout: Layout, catalog: Catalog): Set<string> {
  const out = new Set<string>();
  for (const p of layout.parts) {
    const b = partBox(p, catalog);
    if (p.locked || layout.areas?.some((a) => a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y)) out.add(p.id);
  }
  return out;
}

class Sets {
  private readonly parent = new Map<string, string>();
  root(k: string): string { let r = k; for (let p; (p = this.parent.get(r)) !== undefined && p !== r;) r = p; for (let at = k; at !== r;) { const n = this.parent.get(at) ?? r; this.parent.set(at, r); at = n; } return r; }
  join(a: string, b: string) { const x = this.root(a), y = this.root(b); if (x !== y) this.parent.set(y, x); }
}

/** Reads from a finished layout what has to be connected to what, so that it can be laid out again. */
export function readLayout(layout: Layout, catalog: Catalog): Netlist {
  const parts = new Map(layout.parts.map((p) => [p.id, p])), defOf = (id: string) => catalog.get(parts.get(id)?.partId ?? '');
  const fixed = lockedParts(layout, catalog), forks = forksOf(layout, catalog), isOwn = (p: PlacedPart) => !forks.has(p.id) && isPiece(p, catalog);
  const laneOf = (r: PortRef): string | null => {
    const p = parts.get(r.part), d = defOf(r.part);
    if (!p || !d || !isOwn(p)) return null;
    const port = findPort(d, r.port);
    return `${p.id}|${d.joinedLanes ? '' : port?.type === 'product' ? (port.lane ?? '') : ''}`;
  };
  const relays = relaysOf(layout, catalog);
  for (const id of fixed) relays.delete(id);
  const isPole = (id: string) => !!defOf(id)?.pole || relays.has(id);
  const lanes = new Sets(), devices = new Sets(), used = new Set<string>();
  const direct: Connection[] = [], pairs: Connection[] = [];
  for (const c of layout.connections) {
    const a = laneOf(c.from), b = laneOf(c.to);
    if (a) used.add(a);
    if (b) used.add(b);
    if (a && b) lanes.join(a, b);
    // Machines joined without a pipe may be taken apart, or joined in another way.
    if (!a && !b) pairs.push(c);
  }
  const solid = layout.parts.filter((p) => !isOwn(p) && !isPole(p.id));
  for (const w of layout.wires) if (!isPole(w.from.part) && !isPole(w.to.part)) devices.join(w.from.part, w.to.part);

  // A tree farm only works as long as its parts keep their places around the controller.
  const farm = solid.flatMap((p) => { const def = catalog.get(p.partId); return def?.farm ? [{ p, def, at: middleOf(p, def) }] : []; }), heads = farm.filter((f) => f.def.farm === 'controller');
  for (const f of farm) {
    const near = heads.map((c) => ({ c, away: edgeDistance(c.at, f.p, f.def) })).sort((a, b) => a.away - b.away)[0];
    if (near && (near.away <= near.c.def.reach! + 1e-9 || (f.p.step && f.p.step === near.c.p.step))) devices.join(near.c.p.id, f.p.id);
  }

  // The parts of a turbine only work end to end.
  for (const [a, b] of turbineJoints(solid, catalog)) devices.join(a, b);
  // An intersection that starts two pipes stays in front of its machine.
  for (const [id, f] of forks) devices.join(f.at.part, id);
  const isJoint = (c: Connection) => (forks.get(c.from.part)?.at.part === c.to.part || forks.get(c.to.part)?.at.part === c.from.part);

  const nets = new Map<string, { links: Connection[]; marks: Outside[]; pieces: Set<string> }>();
  const net = (lane: string) => { const r = lanes.root(lane); let n = nets.get(r); if (!n) nets.set(r, (n = { links: [], marks: [], pieces: new Set() })); return n; };
  for (const lane of used) net(lane).pieces.add(lane.slice(0, lane.lastIndexOf('|')));
  for (const c of layout.connections) { const l = laneOf(c.from) ?? laneOf(c.to); if (l) net(l).links.push(c); }
  const loose: Outside[] = [];
  for (const o of layout.outside ?? []) { if (o.power) continue; const l = laneOf(o.at); if (l && used.has(l)) net(l).marks.push(o); else loose.push(o); }

  // A network with too few ends leads nowhere yet, so it is kept as it was drawn.
  const isOpen = (n: { links: Connection[]; marks: Outside[] }) => {
    const ins = n.links.some((c) => !laneOf(c.from)) || n.marks.some((o) => o.way === 'in'), outs = n.links.some((c) => !laneOf(c.to)) || n.marks.some((o) => o.way === 'out');
    return !ins || !outs;
  };
  const keep = new Set<typeof nets extends Map<string, infer N> ? N : never>([...nets.values()].filter(isOpen));
  // Whatever hangs on something fixed is fixed too, until nothing changes any more.
  const stay = new Set([...fixed].map((id) => devices.root(id)));
  for (let changed = true; changed;) {
    changed = false;
    for (const n of nets.values()) {
      if (!keep.has(n) && [...n.pieces].some((p) => fixed.has(p))) { keep.add(n); changed = true; }
      if (!keep.has(n)) continue;
      for (const p of n.pieces) if (!fixed.has(p)) { fixed.add(p); changed = true; }
      for (const c of n.links) for (const r of [c.from, c.to]) if (!laneOf(r) && !stay.has(devices.root(r.part))) { stay.add(devices.root(r.part)); changed = true; }
    }
  }
  const single = new Set([...used].map((l) => l.slice(0, l.lastIndexOf('|'))));
  const keptParts = layout.parts.filter((p) => (isOwn(p) && (fixed.has(p.id) || !single.has(p.id))));

  const plans: NetPlan[] = [];
  for (const n of nets.values()) {
    if (keep.has(n)) continue;
    const ends = new Map<string, NetEnd>();
    let width: 1 | 2 = 1, type: ProductType = 'Item', product = '', known = true;
    const add = (r: PortRef, way: 'in' | 'out', c: Connection) => {
      const d = defOf(r.part)!, key = refKey(r), old = ends.get(key);
      if (old) old.amount += c.flow ?? 0; else ends.set(key, { key, ref: r, way, name: d.name, amount: c.flow ?? 0 });
    };
    for (const c of n.links) {
      const port = [c.from, c.to].map((r) => findPort(defOf(r.part)!, r.port)).find((p) => p?.type === 'product');
      if (port?.type === 'product') { width = port.width >= 2 ? 2 : 1; type = port.product_type; }
      product ||= c.productId ?? '';
      if (c.flow === undefined) known = false;
      if (!laneOf(c.from)) add(c.from, 'in', c);
      if (!laneOf(c.to)) add(c.to, 'out', c);
    }
    for (const o of n.marks) ends.set(o.id, { key: o.id, way: o.way, name: o.name, amount: o.amount });
    plans.push({ width, type, product, known, ends: [...ends.values()] });
  }
  for (const c of pairs) {
    const held = [c.from, c.to].filter((r) => stay.has(devices.root(r.part))), port = findPort(defOf(c.from.part)!, c.from.port);
    if (isJoint(c) || held.length === 2 || port?.type !== 'product') { direct.push(c); continue; }
    const end = (ref: PortRef, way: 'in' | 'out'): NetEnd => ({ key: refKey(ref), ref, way, name: defOf(ref.part)!.name, amount: c.flow ?? 0 });
    // An end that serves several connections stays one end of one network.
    const a = end(c.from, 'in'), b = end(c.to, 'out'), at = plans.filter((p) => p.ends.some((e) => e.key === a.key || e.key === b.key)), into = at[0];
    if (!into) { plans.push({ width: port.width >= 2 ? 2 : 1, type: port.product_type, product: c.productId ?? '', known: c.flow !== undefined, ends: [a, b] }); continue; }
    for (const p of at.slice(1)) { into.ends.push(...p.ends); into.known &&= p.known; plans.splice(plans.indexOf(p), 1); }
    if (c.flow === undefined) into.known = false;
    for (const e of [a, b]) { const old = into.ends.find((x) => x.key === e.key); if (old) old.amount += e.amount; else into.ends.push(e); }
  }
  // A converter belongs to the one machine it stands in front of.
  for (const p of plans) if (p.width === 2 && p.ends.length === 2 && p.ends.every((e) => e.ref) && p.ends.some((e) => parts.get(e.ref!.part)!.partId === 'pipe_large_4_converter')) devices.join(p.ends[0]!.ref!.part, p.ends[1]!.ref!.part);
  const stays = new Set([...stay].map((r) => devices.root(r)));
  const groups = new Map<string, PlacedPart[]>();
  for (const p of solid) { const r = devices.root(p.id), g = groups.get(r); if (g) g.push(p); else groups.set(r, [p]); }

  const demands: Netlist['demands'] = [], direct2: Wire[] = [], demand = new Map<string, Netlist['demands'][number]>();
  for (const w of layout.wires) {
    const a = isPole(w.from.part), b = isPole(w.to.part);
    if (a && b) continue;
    if (!a && !b) { direct2.push(w); continue; }
    const user = a ? w.to : w.from, port = findPort(defOf(user.part)!, user.port), old = demand.get(refKey(user));
    if (old) { old.amount += w.power ?? 0; continue; }
    const d = { at: user, amount: w.power ?? 0, type: port?.type === 'power' && port.power_type === 'HV' ? 'HV' as const : 'MV' as const, way: a ? 'in' as const : 'out' as const, name: defOf(user.part)!.name };
    demand.set(refKey(user), d); demands.push(d);
  }
  const keptLinks = [...keep].flatMap((n) => n.links);
  return {
    clusters: [...groups].map(([r, list]) => ({ parts: list, fixed: stays.has(r) })), nets: plans, demands,
    kept: { parts: keptParts, connections: [...direct, ...keptLinks], wires: direct2, outside: [...loose, ...[...keep].flatMap((n) => n.marks)] },
    poles: layout.parts.filter((p) => isPole(p.id) && fixed.has(p.id)),
  };
}

/** A cluster turned one way, with its top-left corner at 0, 0. */
export interface Shape {
  parts: PlacedPart[];
  w: number;
  h: number;
  /** Ends in use: how many pipe widths leave on each side, clockwise from the top. */
  sides: number[];
  /** How deep soft edges of other machines may overlap it on each side. */
  soft: number[];
  /** For each tile: 0 empty, 1 soft, 2 solid, 3 part of something too small to clip. */
  grid: Uint8Array;
  tiny: boolean;
  /** Middle of the place in front of each end. */
  ends: Map<string, { x: number; y: number }>;
  /** The tiles of the ends in use, inside the machine. */
  tips: { key: string; x: number; y: number; side: number }[];
  /** Ends that use another, equal end of the machine instead. */
  swap: ReadonlyMap<string, string>;
  /** Where pipes should run, for rows of machines. */
  lanes: Lane[];
  /** How many tiles in front of an end its pipe runs straight on. */
  stems: ReadonlyMap<string, number>;
  hops: ReadonlyMap<string, Hop>;
  bridges: ReadonlyMap<string, number>;
}

const NONE = new Map<string, never>();
export function shapesOf(cluster: Cluster, used: ReadonlySet<string>, catalog: Catalog, swap: ReadonlyMap<string, string> = new Map()): Shape[] {
  const out: Shape[] = [], original = new Map([...swap].map(([key, port]) => [`${key.slice(0, key.lastIndexOf('|'))}|${port}`, key]));
  let { parts, rows } = cluster;
  for (let r = 0; r < 4; r++) {
    const b = boundsOf(parts, catalog)!, at = parts.map((p) => ({ ...p, x: p.x - b.x, y: p.y - b.y })), sides = [0, 0, 0, 0], ends = new Map<string, { x: number; y: number }>(), tips: Shape['tips'] = [];
    for (const p of at) for (const e of placedEnds(p, catalog.get(p.partId)!)) {
      const place = `${p.id}|${e.port.id}`, key = original.get(place) ?? place;
      if (!used.has(key) || (swap.has(key) && key === place)) continue;
      const side = ['top', 'right', 'bottom', 'left'].indexOf(e.side), dx = [0, 1, 0, -1][side]!, dy = [-1, 0, 1, 0][side]!;
      const x = e.tiles.reduce((s, t) => s + t.x, 0) / e.tiles.length + dx, y = e.tiles.reduce((s, t) => s + t.y, 0) / e.tiles.length + dy;
      ends.set(key, { x, y });
      for (const t of e.tiles) tips.push({ key, x: t.x, y: t.y, side });
      // Ends that look at another machine of the cluster do not need room outside.
      if (x < 0 || y < 0 || x >= b.width || y >= b.height) sides[side]! += e.port.width;
    }
    if (rows) sides.splice(0, 4, ...rows.sides);
    const w = b.width, h = b.height, grid = new Uint8Array(w * h);
    let tiny = false;
    for (const p of at) {
      const def = catalog.get(p.partId)!, shape = partShape(def, p.rotation), small = Math.max(def.size.x, def.size.y) < RULES.clipMinSize.value;
      tiny ||= small;
      const set = (t: { x: number; y: number }, v: number) => { const x = t.x + p.x, y = t.y + p.y; if (x >= 0 && y >= 0 && x < w && y < h) grid[y * w + x] = Math.max(grid[y * w + x]!, v); };
      for (const t of shape.tiles) set(t, small ? 3 : 1);
      if (!small) for (const t of shape.core) set(t, 2);
    }
    const hard = (x: number, y: number) => grid[y * w + x]! > 1, row = (y: number) => Array.from({ length: w }, (_, x) => x).some((x) => hard(x, y)), column = (x: number) => Array.from({ length: h }, (_, y) => y).some((y) => hard(x, y));
    const depth = (test: (i: number) => boolean, size: number) => { let i = 0; while (i < size && !test(i)) i++; return i === size ? 0 : i; };
    const soft = [depth(row, h), depth((i) => column(w - 1 - i), w), depth((i) => row(h - 1 - i), h), depth(column, w)];
    out.push({ parts: at, w, h, sides, soft, grid, tiny, ends, tips, swap, lanes: rows?.lanes ?? [], stems: rows?.stems ?? NONE, hops: rows?.hops ?? NONE, bridges: rows?.bridges ?? NONE });
    rows &&= turnRows(rows, h);
    parts = rotateGroup(parts, catalog);
  }
  return out;
}

/** Whether two shapes can stand at these places. Without clipping, their rectangles stay apart. */
export function softTouch(a: Shape, ax: number, ay: number, b: Shape, bx: number, by: number, clipping: boolean): boolean {
  const x0 = Math.max(ax, bx), y0 = Math.max(ay, by), x1 = Math.min(ax + a.w, bx + b.w), y1 = Math.min(ay + a.h, by + b.h);
  if (x0 >= x1 || y0 >= y1) return true;
  if (!clipping) return false;
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
    const p = a.grid[(y - ay) * a.w + x - ax]!, q = b.grid[(y - by) * b.w + x - bx]!;
    if (p && q && (p > 1 || q > 1)) return false;
  }
  return true;
}

export const centreOf = (part: PlacedPart, port: string, catalog: Catalog) => placedNodes(part, catalog.get(part.partId)!).find((n) => n.port.id === port)?.centre;
export type { Rotation };
