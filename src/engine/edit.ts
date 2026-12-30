import { distance, partShape, placedEnds, placedNodes, rotatedSize, rotateSide, type PipeEnd } from './geometry';
import type { Connection, Layout, PartDef, PlacedPart, Point, Port, PortRef, ProductPort, ProductType, Rotation, Side, Wire } from './types';

type Catalog = ReadonlyMap<string, PartDef>;

let counter = 0;
/** Short id that does not repeat between sessions. */
export const newId = (prefix: string) => `${prefix}${Date.now().toString(36)}${(counter++).toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;

export const emptyLayout = (): Layout => ({ parts: [], connections: [], wires: [], settings: { quantum: 'off', clipping: false } });

export interface Box { x: number; y: number; width: number; height: number }

export function partBox(part: PlacedPart, catalog: Catalog): Box {
  const size = rotatedSize(catalog.get(part.partId)?.size ?? { x: 1, y: 1 }, part.rotation);
  return { x: part.x, y: part.y, width: size.x, height: size.y };
}

export function boundsOf(parts: PlacedPart[], catalog: Catalog): Box | null {
  if (!parts.length) return null;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const part of parts) {
    const b = partBox(part, catalog);
    x0 = Math.min(x0, b.x); y0 = Math.min(y0, b.y); x1 = Math.max(x1, b.x + b.width); y1 = Math.max(y1, b.y + b.height);
  }
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

export function moveParts(layout: Layout, ids: ReadonlySet<string>, dx: number, dy: number): Layout {
  if (!dx && !dy) return layout;
  return { ...layout, parts: layout.parts.map((p) => (ids.has(p.id) ? { ...p, x: p.x + dx, y: p.y + dy } : p)) };
}

/** Turns parts together around their shared middle. Four turns end where they started. */
export function rotateGroup(parts: PlacedPart[], catalog: Catalog, clockwise = true): PlacedPart[] {
  const all = boundsOf(parts, catalog);
  if (!all) return parts;
  const left = all.x + Math.trunc((all.width - all.height) / 2), top = all.y + Math.trunc((all.height - all.width) / 2);
  return parts.map((part) => {
    const b = partBox(part, catalog);
    const rx = b.x - all.x, ry = b.y - all.y;
    return {
      ...part, ...(part.out === 'x' ? { out: 'y' as const } : part.out === 'y' ? { out: 'x' as const } : {}),
      x: left + (clockwise ? all.height - ry - b.height : ry),
      y: top + (clockwise ? rx : all.width - rx - b.width),
      rotation: ((part.rotation + (clockwise ? 1 : 3)) % 4) as Rotation,
    };
  });
}

export function rotateParts(layout: Layout, ids: ReadonlySet<string>, catalog: Catalog, clockwise = true): Layout {
  const turned = new Map(rotateGroup(layout.parts.filter((p) => ids.has(p.id)), catalog, clockwise).map((p) => [p.id, p]));
  return turned.size ? { ...layout, parts: layout.parts.map((p) => turned.get(p.id) ?? p) } : layout;
}

/** Removes parts, connections and wires by id, along with everything attached to a removed part. */
export function removeItems(layout: Layout, ids: ReadonlySet<string>): Layout {
  const keep = (link: Connection | Wire) => !ids.has(link.id) && !ids.has(link.from.part) && !ids.has(link.to.part);
  return { ...layout, parts: layout.parts.filter((p) => !ids.has(p.id)), connections: layout.connections.filter(keep), wires: layout.wires.filter(keep), ...(layout.outside ? { outside: layout.outside.filter((o) => !ids.has(o.at.part)) } : {}) };
}

export type Clip = Pick<Layout, 'parts' | 'connections' | 'wires'>;

/** The given parts and the links between them. */
export function copyParts(layout: Layout, ids: ReadonlySet<string>): Clip {
  const inside = (l: Connection | Wire) => ids.has(l.from.part) && ids.has(l.to.part);
  return { parts: layout.parts.filter((p) => ids.has(p.id)), connections: layout.connections.filter(inside), wires: layout.wires.filter(inside) };
}

/** A copy with new ids, moved by `dx`, `dy`. */
export function renewClip(clip: Clip, dx: number, dy: number): Clip {
  const ids = new Map(clip.parts.map((p) => [p.id, newId('p')]));
  const ref = (r: PortRef): PortRef => ({ part: ids.get(r.part)!, port: r.port });
  return {
    // Copies can be moved freely, even when the original is locked.
    parts: clip.parts.map(({ locked: _, ...p }) => ({ ...p, id: ids.get(p.id)!, x: p.x + dx, y: p.y + dy })),
    connections: clip.connections.map((c) => ({ ...c, id: newId('c'), from: ref(c.from), to: ref(c.to) })),
    wires: clip.wires.map((w) => ({ ...w, id: newId('w'), from: ref(w.from), to: ref(w.to) })),
  };
}

export const addClip = (layout: Layout, clip: Clip): Layout => ({
  ...layout,
  parts: [...layout.parts, ...clip.parts],
  connections: [...layout.connections, ...clip.connections],
  wires: [...layout.wires, ...clip.wires],
});

const gives = (p: Port) => p.direction !== 'input';
const takes = (p: Port) => p.direction !== 'output';

/** Puts two clicked ends in the direction that works. Keeps the clicked order when both do, or neither. */
export function orient<T extends { ref: PortRef; port: Port }>(a: T, b: T): [T, T] {
  return !(gives(a.port) && takes(b.port)) && gives(b.port) && takes(a.port) ? [b, a] : [a, b];
}

export const sameRef = (a: PortRef, b: PortRef) => a.part === b.part && a.port === b.port;
export const sameLink = (l: { from: PortRef; to: PortRef }, a: PortRef, b: PortRef) =>
  (sameRef(l.from, a) && sameRef(l.to, b)) || (sameRef(l.from, b) && sameRef(l.to, a));

const VALVE = /_valve_control$/;
/** Lets a valve send to its bypass what went straight on, and the other way round. The bypass of an item valve carries twice as much. */
export function swapOutputs(layout: Layout, ids: ReadonlySet<string>): Layout {
  const valves = new Set(layout.parts.filter((p) => ids.has(p.id) && VALVE.test(p.partId)).map((p) => p.id)), side = new Map(layout.connections.flatMap((c) => (valves.has(c.from.part) && c.from.port.startsWith('side_') ? [[c.from.part, c.from.port] as const] : [])));
  if (!layout.connections.some((c) => valves.has(c.from.part))) return layout;
  return { ...layout, connections: layout.connections.map((c) => (valves.has(c.from.part) ? { ...c, from: { part: c.from.part, port: c.from.port === 'out' ? (side.get(c.from.part) ?? 'side_a') : 'out' } } : c)) };
}
/** Valves that carry too much straight on, and that would not with their outputs swapped. */
export function swappable(layout: Layout, catalog: Catalog): string[] {
  const valves = new Map(layout.parts.filter((p) => VALVE.test(p.partId) && catalog.get(p.partId)?.lanes).map((p) => [p.id, { lanes: catalog.get(p.partId)!.lanes!, on: 0, side: 0 }]));
  for (const c of layout.connections) { const v = valves.get(c.from.part); if (v) { if (c.from.port === 'out') v.on += c.flow ?? 0; else v.side += c.flow ?? 0; } }
  return [...valves].filter(([, v]) => v.on > (v.lanes.straight ?? Infinity) + 1e-6 && v.on <= (v.lanes.side ?? 0) + 1e-6 && v.side <= v.lanes.straight! + 1e-6).map(([id]) => id);
}

const large = (p: ProductPort) => p.width >= 2;

interface Side2 { part: PlacedPart; def: PartDef; port: ProductPort; node: string }
interface Pair { a: Side2; b: Side2; way: 0 | 1 | -1; done: boolean; /** On the way from a machine to another. */ main?: true }

/**
 * The pipes that these connections make up, and which of them may become one. Intersections are open on
 * all sides, so pipes that only pass each other often touch.
 */
class Runs {
  private readonly parent = new Map<string, string>();
  private readonly info = new Map<string, { products: Set<string>; gives: boolean; takes: boolean }>();
  private readonly parts: Map<string, PlacedPart>;
  constructor(layout: Layout, private readonly catalog: Catalog, links: readonly Connection[]) {
    this.parts = new Map(layout.parts.map((p) => [p.id, p]));
    for (const c of links) this.join(c);
    for (const o of layout.outside ?? []) { const n = o.power ? null : this.node(o.at); if (n && this.info.has(this.root(n))) { const i = this.of(n); if (o.way === 'in') i.gives = true; else i.takes = true; if (o.productId) i.products.add(o.productId); } }
  }
  private node(r: PortRef): string | null {
    const p = this.parts.get(r.part), def = p && this.catalog.get(p.partId), port = def?.ports.find((q) => q.id === r.port);
    return !def || port?.type !== 'product' ? null : JSON.stringify([r.part, def.kind === 'machine' ? port.id : def.joinedLanes ? '' : port.lane]);
  }
  private root(k: string): string { let r = k; for (let p; (p = this.parent.get(r)) !== undefined;) r = p; if (r !== k) this.parent.set(k, r); return r; }
  private of(k: string) { const r = this.root(k); let i = this.info.get(r); if (!i) this.info.set(r, (i = { products: new Set(), gives: false, takes: false })); return i; }
  private isMachine(r: PortRef) { return this.catalog.get(this.parts.get(r.part)?.partId ?? '')?.kind === 'machine'; }
  /** Makes one pipe of the two that a connection joins. */
  join(c: Connection) {
    const a = this.node(c.from), b = this.node(c.to);
    if (!a || !b) return;
    const x = this.of(a), y = this.of(b);
    if (c.productId) x.products.add(c.productId);
    x.gives ||= this.isMachine(c.from); x.takes ||= this.isMachine(c.to);
    if (x === y) return;
    for (const p of y.products) x.products.add(p);
    x.gives ||= y.gives; x.takes ||= y.takes;
    const old = this.root(b);
    this.info.delete(old); this.parent.set(old, this.root(a));
  }
  /** Whether both ends are on one pipe, or on two that already lead from somewhere to somewhere. */
  settled(a: PortRef, b: PortRef): boolean {
    const m = this.node(a), n = this.node(b);
    if (!m || !n) return false;
    const x = this.info.get(this.root(m)), y = this.info.get(this.root(n));
    return !!x && !!y && (x === y || (x.gives && x.takes && y.gives && y.takes));
  }
  /** Whether joining them would put two products in one pipe. */
  mixes(a: PortRef, b: PortRef): boolean {
    const m = this.node(a), n = this.node(b);
    if (!m || !n) return false;
    const all = new Set([...(this.info.get(this.root(m))?.products ?? []), ...(this.info.get(this.root(n))?.products ?? [])]);
    return all.size > 1;
  }
}

/**
 * Takes out connections between pipes that only pass each other. Earlier versions made them when a part was
 * placed with Auto-connect on. They can be told by having neither a product nor an amount.
 */
export function untangle(layout: Layout, catalog: Catalog): { layout: Layout; removed: number } {
  const bare = (c: Connection) => c.productId === undefined && c.flow === undefined, kindOf = new Map(layout.parts.map((p) => [p.id, catalog.get(p.partId)?.kind]));
  if (!layout.connections.some(bare)) return { layout, removed: 0 };
  const runs = new Runs(layout, catalog, layout.connections.filter((c) => !bare(c))), first = new Runs(layout, catalog, layout.connections.filter((c) => !bare(c))), gone = new Set<string>();
  for (const c of layout.connections) {
    if (!bare(c)) continue;
    if (kindOf.get(c.from.part) === 'pipe' && kindOf.get(c.to.part) === 'pipe' && (first.settled(c.from, c.to) || runs.mixes(c.from, c.to))) gone.add(c.id); else runs.join(c);
  }
  return gone.size ? { layout: { ...layout, connections: layout.connections.filter((c) => !gone.has(c.id)) }, removed: gone.size } : { layout, removed: 0 };
}

/** Pairs of matching pipe ends that face each other and are not connected yet. */
function touchingPairs(layout: Layout, catalog: Catalog): Pair[] {
  const linked = new Set(layout.connections.flatMap((c) => {
    const x = JSON.stringify([c.from.part, c.from.port]), y = JSON.stringify([c.to.part, c.to.port]);
    return [x + y, y + x];
  }));
  const edges = new Map<string, { side: Side; end: Side2 }[]>();
  const pairs = new Map<string, Pair>();
  for (const part of layout.parts) {
    const def = catalog.get(part.partId);
    if (!def || def.dataStatus === 'incomplete') continue;
    for (const { port, side, tiles } of placedEnds(part, def)) {
      const end: Side2 = { part, def, port, node: JSON.stringify([part.id, def.kind === 'machine' ? port.id : def.joinedLanes ? '' : port.lane]) };
      const key = JSON.stringify([part.id, port.id]);
      for (const t of tiles) {
        const edge = side === 'top' ? `h${t.x},${t.y}` : side === 'bottom' ? `h${t.x},${t.y + 1}` : side === 'left' ? `v${t.x},${t.y}` : `v${t.x + 1},${t.y}`;
        const here = edges.get(edge) ?? [];
        for (const other of here) {
          const o = other.end;
          if (o.part === part || other.side !== rotateSide(side, 2)) continue;
          if (o.port.product_type !== port.product_type || large(o.port) !== large(port)) continue;
          if (!(gives(o.port) && takes(port)) && !(gives(port) && takes(o.port))) continue;
          const otherKey = JSON.stringify([o.part.id, o.port.id]);
          if (linked.has(otherKey + key)) continue;
          pairs.set([otherKey, key].sort().join(), { a: o, b: end, way: 0, done: false });
        }
        here.push({ side, end });
        edges.set(edge, here);
      }
    }
  }
  return [...pairs.values()];
}

/**
 * Connects every pair of facing pipe ends whose flow direction is clear. Pipes work both ways, so
 * the direction comes from the machines at either end of the line: first a route to every machine
 * input, then a route from every machine output, then the dead ends branching off those.
 * Lines that do not reach a machine output yet are left alone and counted in `waiting`. Pipes that only
 * pass each other stay apart: those that are finished already, and those with different products.
 */
export function connectTouching(layout: Layout, catalog: Catalog): { layout: Layout; added: number; waiting: number } {
  const runs = new Runs(layout, catalog, layout.connections), at = (s: Side2): PortRef => ({ part: s.part.id, port: s.port.id });
  const pairs = touchingPairs(layout, catalog).filter((p) => !runs.settled(at(p.a), at(p.b)) && !runs.mixes(at(p.a), at(p.b)));
  if (!pairs.length) return { layout, added: 0, waiting: 0 };
  interface Step { from: string; to: string; pair?: Pair; way: 1 | -1 }
  const out = new Map<string, Step[]>(), into = new Map<string, Step[]>();
  const push = (map: Map<string, Step[]>, key: string, step: Step) => { const list = map.get(key); if (list) list.push(step); else map.set(key, [step]); };
  const addStep = (step: Step) => { push(out, step.from, step); push(into, step.to, step); };
  for (const pair of pairs) {
    if (gives(pair.a.port) && takes(pair.b.port)) addStep({ from: pair.a.node, to: pair.b.node, pair, way: 1 });
    if (gives(pair.b.port) && takes(pair.a.port)) addStep({ from: pair.b.node, to: pair.a.node, pair, way: -1 });
  }
  const parts = new Map(layout.parts.map((p) => [p.id, p]));
  const sources = new Set<string>(), sinks = new Set<string>(), fed = new Set<string>();
  const nodeOf = (ref: PortRef) => {
    const def = catalog.get(parts.get(ref.part)?.partId ?? '');
    const port = def?.ports.find((p) => p.id === ref.port);
    if (!def || port?.type !== 'product') return;
    const node = JSON.stringify([ref.part, def.kind === 'machine' ? port.id : def.joinedLanes ? '' : port.lane]);
    if (def.kind === 'machine') (port.direction === 'input' ? sinks : sources).add(node);
    return node;
  };
  for (const { a, b } of pairs) for (const s of [a, b]) if (s.def.kind === 'machine') (s.port.direction === 'input' ? sinks : sources).add(s.node);
  const usedSinks = new Set<string>(), usedSources = new Set<string>();
  for (const c of layout.connections) {
    const from = nodeOf(c.from), to = nodeOf(c.to);
    if (!from || !to) continue;
    addStep({ from, to, way: 1 });
    if (sinks.has(to)) usedSinks.add(to);
    if (sources.has(from)) usedSources.add(from);
  }
  const open = (s: Step) => !s.pair || s.pair.way === 0 || s.pair.way === s.way;
  const search = (start: string, map: Map<string, Step[]>, next: 'from' | 'to', goal: (node: string) => boolean): Step[] | null => {
    const back = new Map<string, Step | null>([[start, null]]);
    const queue = [start];
    for (let i = 0; i < queue.length; i++) {
      const node = queue[i]!;
      if (i && goal(node)) {
        const path: Step[] = [];
        for (let at = node, step; (step = back.get(at)); at = step[next === 'to' ? 'from' : 'to']) path.push(step);
        return path;
      }
      // A machine port is the end of a line, so nothing passes through it.
      if (i && (sources.has(node) || sinks.has(node))) continue;
      for (const s of map.get(node) ?? []) if (open(s) && !back.has(s[next])) { back.set(s[next], s); queue.push(s[next]); }
    }
    return null;
  };
  const take = (path: Step[] | null) => {
    for (const s of path ?? []) { if (s.pair) { s.pair.way = s.way; s.pair.done = true; s.pair.main = true; } fed.add(s.from); fed.add(s.to); }
  };
  for (const sink of sinks) if (!usedSinks.has(sink)) take(search(sink, into, 'from', (n) => sources.has(n)));
  for (const source of sources) if (!usedSources.has(source) && !fed.has(source)) take(search(source, out, 'to', (n) => sinks.has(n) || (fed.has(n) && !sources.has(n))));
  // Dead ends: away from whatever already carries something.
  const queue = [...new Set([...sources, ...fed])];
  const seen = new Set(queue);
  for (let i = 0; i < queue.length; i++) {
    for (const s of out.get(queue[i]!) ?? []) {
      if (!open(s) || sinks.has(queue[i]!)) continue;
      if (s.pair && !s.pair.done) { s.pair.way = s.way; s.pair.done = true; }
      if (!seen.has(s.to)) { seen.add(s.to); queue.push(s.to); }
    }
  }
  const ref = (s: Side2): PortRef => ({ part: s.part.id, port: s.port.id });
  // What leads somewhere comes first. A new piece between two products joins only one of them.
  const added = [...pairs.filter((p) => p.main), ...pairs.filter((p) => p.done && !p.main)].flatMap(({ a, b, way }): Connection[] => {
    const c = { id: newId('c'), from: ref(way === 1 ? a : b), to: ref(way === 1 ? b : a) };
    if (runs.mixes(c.from, c.to)) return [];
    runs.join(c);
    return [c];
  });
  return { layout: added.length ? { ...layout, connections: [...layout.connections, ...added] } : layout, added: added.length, waiting: pairs.length - added.length };
}

export type PipeStyle = 'item_1' | 'fluid_1' | 'item_3' | 'fluid_3' | 'large_4';
export const PIPE_STYLES: Record<PipeStyle, { label: string; type: ProductType; width: number; lengths: [number, string][] }> = {
  item_1: { label: 'Item, tier 1 (6/s)', type: 'Item', width: 1, lengths: [[1, 'short']] },
  fluid_1: { label: 'Fluid, tier 1 (6/s)', type: 'Fluid', width: 1, lengths: [[1, 'short']] },
  item_3: { label: 'Item, tier 3 (120/s)', type: 'Item', width: 1, lengths: [[4, 'long'], [2, 'medium'], [1, 'short']] },
  fluid_3: { label: 'Fluid, tier 3 (120/s)', type: 'Fluid', width: 1, lengths: [[4, 'long'], [2, 'medium'], [1, 'short']] },
  large_4: { label: 'Large fluid, tier 4 (12,000/s)', type: 'Fluid', width: 2, lengths: [[4, 'long'], [2, 'medium'], [1, 'short']] },
};

/**
 * Pipes from one tile to another with at most one turn. The tile is the top-left one for large
 * pipes. Uses the longest pieces that fit, which needs the fewest models.
 */
export function pipeRun(style: PipeStyle, a: Point, b: Point, acrossFirst: boolean): PlacedPart[] {
  const { width: w, lengths } = PIPE_STYLES[style];
  const parts: PlacedPart[] = [];
  const add = (piece: string, x: number, y: number, rotation: Rotation) => parts.push({ id: newId('p'), partId: `pipe_${style}_${piece}`, x, y, rotation });
  const straight = (x: number, y: number, length: number, across: boolean) => {
    for (let at = 0; at < length;) {
      const [size, piece] = lengths.find(([l]) => l <= length - at)!;
      add(piece, across ? x + at : x, across ? y : y + at, across ? 0 : 1);
      at += size;
    }
  };
  const dx = b.x - a.x, dy = b.y - a.y;
  // Large pipes need room for the turn itself, so a side step of one tile is not possible.
  if (!dy || !dx || Math.abs(dx) < w || Math.abs(dy) < w) {
    const across = dy === 0 || (dx !== 0 && Math.abs(dx) >= Math.abs(dy));
    if (across) straight(Math.min(a.x, b.x), a.y, Math.abs(dx) + w, true);
    else straight(a.x, Math.min(a.y, b.y), Math.abs(dy) + w, false);
    return parts;
  }
  const corner = acrossFirst ? { x: b.x, y: a.y } : { x: a.x, y: b.y };
  const [h, v] = acrossFirst ? [a, b] : [b, a];
  if (h.x < corner.x) straight(h.x, corner.y, corner.x - h.x, true); else straight(corner.x + w, corner.y, h.x - corner.x, true);
  if (v.y < corner.y) straight(corner.x, v.y, corner.y - v.y, false); else straight(corner.x, corner.y + w, v.y - corner.y, false);
  const right = h.x > corner.x, down = v.y > corner.y;
  add('turn', corner.x, corner.y, right ? (down ? 0 : 3) : down ? 1 : 2);
  return parts;
}

const FACE: Record<Side, Point> = { top: { x: 0, y: -0.5 }, right: { x: 0.5, y: 0 }, bottom: { x: 0, y: 0.5 }, left: { x: -0.5, y: 0 } };

/** Middle of a pipe end's opening, on the edge of the part. `depth` 0 is the tile centre. */
export function endPoint(end: PipeEnd, depth = 1): Point {
  const n = end.tiles.length;
  const x = end.tiles.reduce((s, t) => s + t.x, 0) / n + 0.5, y = end.tiles.reduce((s, t) => s + t.y, 0) / n + 0.5;
  return { x: x + FACE[end.side].x * depth, y: y + FACE[end.side].y * depth };
}

/** Which parts stand on each tile. */
const OUT: Record<PipeEnd['side'], Point> = { top: { x: 0, y: -1 }, right: { x: 1, y: 0 }, bottom: { x: 0, y: 1 }, left: { x: -1, y: 0 } };
/**
 * Where a pipe drawn at `p` begins or ends, and which pipe fits there. On an end of a machine, that
 * is the tile outside it. Next to an end, it is the tile itself.
 */
export function pipeAt(index: TileIndex, p: Point, style: PipeStyle): { tile: Point; style: PipeStyle } {
  const tile = { x: Math.floor(p.x), y: Math.floor(p.y) };
  const fit = (end: PipeEnd): PipeStyle => (large(end.port) ? 'large_4' : `${end.port.product_type === 'Item' ? 'item' : 'fluid'}_${style.endsWith('_1') ? 1 : 3}`);
  const on = index.at(p).filter((e) => e.def.kind === 'machine').length ? index.end(p) : null;
  if (on) { const t = on.end.tiles[0]!, o = OUT[on.end.side]; return { tile: { x: t.x + o.x * (o.x < 0 && large(on.end.port) ? 2 : 1), y: t.y + o.y * (o.y < 0 && large(on.end.port) ? 2 : 1) }, style: fit(on.end) }; }
  for (const o of Object.values(OUT)) for (const { part, def } of index.at({ x: tile.x - o.x, y: tile.y - o.y })) {
    const end = placedEnds(part, def).find((e) => OUT[e.side] === o && e.tiles.some((t) => t.x + o.x === tile.x && t.y + o.y === tile.y));
    if (end) return { tile, style: fit(end) };
  }
  return { tile, style };
}

export class TileIndex {
  private readonly tiles = new Map<string, { part: PlacedPart; def: PartDef; core: boolean }[]>();

  /** Parts that cannot be pointed at, as the grid does not show them. */
  hidden: (def: PartDef) => boolean = () => false;

  constructor(layout: Pick<Layout, 'parts'>, private readonly catalog: Catalog) {
    for (const part of layout.parts) {
      const def = catalog.get(part.partId);
      if (!def) continue;
      const shape = partShape(def, part.rotation);
      const core = new Set(shape.core.map((t) => `${t.x},${t.y}`));
      for (const t of shape.tiles) {
        const key = `${t.x + part.x},${t.y + part.y}`, entry = { part, def, core: core.has(`${t.x},${t.y}`) };
        const here = this.tiles.get(key);
        if (here) here.push(entry); else this.tiles.set(key, [entry]);
      }
    }
  }

  at(p: Point) { return this.tiles.get(`${Math.floor(p.x)},${Math.floor(p.y)}`) ?? []; }

  /** The part to pick at a point: a solid one first, then the smallest. */
  part(p: Point): PlacedPart | null {
    const area = (d: PartDef) => d.size.x * d.size.y;
    return this.at(p).filter((e) => !this.hidden(e.def)).sort((a, b) => Number(b.core) - Number(a.core) || area(a.def) - area(b.def))[0]?.part ?? null;
  }

  /**
   * The pipe end nearest to a point, on the tile under it. Clipped parts can have ends in the same
   * place. Then one that fits the end `partner` comes first, and after that the part placed last.
   */
  end(p: Point, partner?: { part: string; port: ProductPort }): { part: PlacedPart; end: PipeEnd } | null {
    const fits = (part: PlacedPart, port: ProductPort) => !partner || (part.id !== partner.part && port.product_type === partner.port.product_type
      && large(port) === large(partner.port) && ((gives(port) && takes(partner.port)) || (takes(port) && gives(partner.port))));
    let best: { part: PlacedPart; end: PipeEnd } | null = null, near = Infinity;
    const x = Math.floor(p.x), y = Math.floor(p.y);
    for (const { part, def } of this.at(p)) for (const end of placedEnds(part, def)) {
      if (this.hidden(def) || !end.tiles.some((t) => t.x === x && t.y === y)) continue;
      const d = distance(p, endPoint(end)) + (fits(part, end.port) ? 0 : 1);
      if (d <= near) { near = d; best = { part, end }; }
    }
    return best;
  }

  /** The power node nearest to a point, on the part under it. */
  node(p: Point) {
    let best: { part: PlacedPart; def: PartDef; node: ReturnType<typeof placedNodes>[number] } | null = null, near = Infinity;
    for (const { part, def } of this.at(p)) for (const node of placedNodes(part, def)) {
      const d = distance(p, node.centre);
      if (d < near) { near = d; best = { part, def, node }; }
    }
    // A mast can stand outside the tiles of its machine.
    if (!best) for (const part of new Set([...this.around(p)])) {
      const def = this.catalog.get(part.partId)!;
      for (const node of placedNodes(part, def)) { const d = distance(p, node.centre); if (d < 1 && d < near) { near = d; best = { part, def, node }; } }
    }
    return best;
  }

  private *around(p: Point) {
    for (let dx = -2; dx <= 2; dx++) for (let dy = -2; dy <= 2; dy++) for (const e of this.at({ x: p.x + dx, y: p.y + dy })) yield e.part;
  }
}

/**
 * Wires two clicked nodes. `choice` picks the node of a pole, counted from 1. With 0, two poles
 * connect every pair of the same colour, and a machine goes to the pole's first node.
 */
export function wireNodes(layout: Layout, catalog: Catalog, a: PortRef, b: PortRef, choice: number): { layout: Layout; added: number } {
  const defOf = (r: PortRef) => catalog.get(layout.parts.find((p) => p.id === r.part)?.partId ?? '');
  const da = defOf(a), db = defOf(b);
  if (!da || !db || a.part === b.part) return { layout, added: 0 };
  const nodes = (d: PartDef) => d.ports.filter((p) => p.type === 'power');
  const pick = (r: PortRef, d: PartDef): PortRef => (d.pole ? { part: r.part, port: (nodes(d)[choice ? choice - 1 : 0] ?? nodes(d)[0]!).id } : r);
  let links: [PortRef, PortRef][] = [[pick(a, da), pick(b, db)]];
  if (!choice && da.pole && db.pole && !da.pole.anyColor && !db.pole.anyColor) {
    links = nodes(da).flatMap((n): [PortRef, PortRef][] => {
      const match = nodes(db).find((m) => m.color === n.color);
      return match ? [[{ part: a.part, port: n.id }, { part: b.part, port: match.id }]] : [];
    });
  }
  const port = (r: PortRef) => defOf(r)!.ports.find((p) => p.id === r.port)!;
  const wires = links.filter(([x, y]) => !layout.wires.some((w) => sameLink(w, x, y))).map(([x, y]): Wire => {
    const [from, to] = orient({ ref: x, port: port(x) }, { ref: y, port: port(y) });
    return { id: newId('w'), from: from.ref, to: to.ref };
  });
  return { layout: wires.length ? { ...layout, wires: [...layout.wires, ...wires] } : layout, added: wires.length };
}
