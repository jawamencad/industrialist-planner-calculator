import { forBorder, innerBox, insideOf, outFor, trimOut, type BorderChoice } from '../engine/border';
import { analyse } from '../engine/checker';
import { boundsOf, swapOutputs, swappable } from '../engine/edit';
import { distance, middleOf, placedEnds } from '../engine/geometry';
import { RULES } from '../engine/rules';
import { dock } from './dock';
import type { Connection, Layout, LayoutSettings, Outside, PartDef, PlacedPart, Wire } from '../engine/types';
import { frontOf } from './generate';
import { farmSpacing } from './farm';
import { standInRows, type Even } from './rows';
import { useJunctions } from './halves';
import { connectSelf, joinSelf } from './self';
import { isEven, removeValves } from './valves';
import { centreOf, readLayout, refKey, shapesOf, softTouch, type NetEnd, type Netlist, type Shape, relaysOf } from './netlist';
import { buildPipes, tilesOf } from './pipes';
import { powerUp, type Demand } from './power';
import { CAPACITY, DX, DY, Router, type Choice, type Dir, type Net } from './router';
import { groupOf, isBetter, scoreOf, type Goal, type Score, type Together } from './score';

type Catalog = ReadonlyMap<string, PartDef>;
export interface Progress { done: number; text: string; best?: Best }
/** `errors` counts the broken rules, which is 0 unless the layout to start from had some. */
export interface Best { layout: Layout; score: Score; errors: number }

/** The least effort for whole rows, which soon settle. */
const EASE = 0.1;
/** How many lines are tried in each direction of a pass. */
const lineCount = (n: number) => (n > 250 ? 6 : 24);

/** The same seed always gives the same numbers. */
function random(seed: number) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/** Where each cluster stands. `turn` picks one of its four shapes. */
interface Spot { x: number; y: number; turn: number }
type Placing = Spot[];
interface Tried { layout: Layout; score: Score; placing: Placing; margin: number; p: Problem }

/** Links the pairs of a network, so that all of them share one line of pipes instead of each having its own. */
function chain(net: Net) {
  const group = new Map<string, number>(), all = net.edges;
  let count = 0;
  net.edges = [];
  for (const e of all) {
    const a = group.get(e.from), b = group.get(e.to), last = net.edges.at(-1);
    if (a === undefined && b === undefined && last) net.edges.push({ from: last.from, to: e.to, amount: 0 });
    if (a === undefined) group.set(e.from, count);
    if (b === undefined) group.set(e.to, count);
    net.edges.push(e);
    count++;
  }
}

/** One layout problem: what stands and what has to be connected, for any arrangement. */
class Problem {
  readonly shapes: Shape[][];
  readonly fixed: boolean[];
  /** Ends of each net as cluster number and key. Places at the edge are left out. */
  readonly netEnds: { c: number; key: string }[][];
  readonly netsOf: number[][];
  readonly start: Placing;
  private readonly solidTiles: Set<string>;
  readonly clipping: boolean;
  /** Whether it has rows of machines, which share their pipes. */
  readonly rows: boolean;
  private readonly inUse: ReadonlySet<string>;
  /** Connections from a machine to itself. */
  private readonly loops: Connection[];
  /** Other places where a pipe can meet each end, for each cluster and turn. Only when the problem counts on quantum piping. */
  readonly alts: Map<string, { x: number; y: number }[]>[][] | null;
  /** The network of each end that takes something in. */
  readonly takes: ReadonlyMap<string, number>;
  /** Clusters of each group that should stand together. */
  readonly groups: number[][];
  readonly groupsAt: number[][];
  /** Drills that have to stay apart, for each cluster and turn, seen from its corner. */
  readonly drills: { kind: string; far: number; x: number; y: number }[][][];
  /** How many tiles of each cluster may stick out past the right side and the bottom, for each turn. */
  readonly out: { x: number; y: number }[][];
  /** The clusters that can. */
  readonly hangs: number[];
  /** The clusters that have such drills. */
  readonly spaced: number[];
  /** Ids of what stays, which new parts must not get. */
  private readonly names: Set<string>;

  private readonly relays: ReadonlySet<string>;

  constructor(readonly layout: Layout, readonly list: Netlist, readonly catalog: Catalog, readonly goal: Goal, readonly toggles: LayoutSettings, readonly together: Together, readonly loose = false, /** How much power may come from outside, in MF/s. */ private readonly supply: { drawn: number } = { drawn: Infinity }, border: BorderChoice | null = null) {
    this.clipping = toggles.clipping;
    this.relays = relaysOf(layout, catalog);
    this.rows = list.clusters.some((c) => c.rows);
    this.names = new Set([...list.kept.parts, ...list.kept.connections, ...list.kept.wires, ...list.kept.outside, ...list.poles, ...list.clusters.flatMap((c) => c.parts), ...list.nets.flatMap((n) => n.ends.filter((e) => !e.ref).map((e) => ({ id: e.key })))].map((x) => x.id));
    // An end that a machine connects to itself has no pipe, so the pipe of another end may stand there. From the user's screenshot.
    const used = (this.inUse = new Set(list.nets.flatMap((n) => n.ends.flatMap((e) => (e.ref ? [e.key] : [])))));
    this.loops = list.kept.connections.filter((c) => c.from.part === c.to.part);
    const busyEnds = new Set([...used, ...this.loops.flatMap((c) => [refKey(c.from), refKey(c.to)])]);
    this.takes = new Map(list.nets.flatMap((n, i) => n.ends.flatMap((e) => (e.ref && e.way === 'out' ? [[e.key, i] as const] : []))));
    this.shapes = list.clusters.map((c) => {
      const plain = [c, ...(c.others ?? [])].flatMap((x) => shapesOf(x, used, catalog, x.swap)), one = c.parts[0]!, def = catalog.get(one.partId)!;
      if (!this.clipping || c.fixed || c.parts.length > 1) return plain;
      // With clipping, equal inputs can swap, so that those of two machines meet on one tile.
      const swaps = (def.twins ?? []).flatMap((l) => { const busy = l.filter((p) => busyEnds.has(`${one.id}|${p}`)); return busy.length === 1 && this.takes.has(`${one.id}|${busy[0]}`) ? l.filter((p) => p !== busy[0]).map((p) => new Map([[`${one.id}|${busy[0]}`, p]])) : []; });
      return [...plain, ...swaps.flatMap((s) => shapesOf(c, used, catalog, s))];
    });
    this.fixed = list.clusters.map((c) => c.fixed);
    this.out = this.shapes.map((four, i) => four.map((s) => {
      const one = s.parts[0]!, out = s.parts.length === 1 && !this.fixed[i] ? outFor(one.partId, one.rotation, catalog, border) : undefined;
      if (!this.fixed[i]) s.parts = s.parts.map(({ out: _, ...p }) => (out ? { ...p, out } : p));
      if (!out) return { x: 0, y: 0 };
      const { x, y } = insideOf(catalog.get(one.partId)!, one.rotation);
      return { x: out.includes('x') ? s.w - x.to : 0, y: out.includes('y') ? s.h - y.to : 0 };
    }));
    this.hangs = this.out.flatMap((four, i) => (four.some((o) => o.x || o.y) ? [i] : []));
    this.alts = loose ? this.others() : null;
    const groups = new Map<string, Set<number>>();
    list.clusters.forEach((c, i) => { for (const p of c.parts) { const k = groupOf(p, catalog, together); if (k !== null) { const g = groups.get(k); if (g) g.add(i); else groups.set(k, new Set([i])); } } });
    this.groups = [...groups.values()].filter((g) => g.size > 1).map((g) => [...g]);
    this.groupsAt = list.clusters.map((_, i) => this.groups.flatMap((g, k) => (g.includes(i) ? [k] : [])));
    this.drills = this.shapes.map((four) => four.map((s) => s.parts.flatMap((q) => { const d = catalog.get(q.partId)!; return d.farm === 'controller' ? [{ kind: 'farm', far: farmSpacing(s.parts, catalog), ...middleOf(q, d) }] : d.spacing ? [{ kind: d.id, far: d.spacing, ...middleOf(q, d) }] : []; })));
    this.spaced = this.drills.flatMap((d, i) => (d[0]!.length ? [i] : []));
    this.start = list.clusters.map((c) => { const b = boundsOf(c.parts, catalog)!; return { x: b.x, y: b.y, turn: 0 }; });
    const owner = new Map(list.clusters.flatMap((c, i) => c.parts.map((p) => [p.id, i] as const)));
    this.netEnds = list.nets.map((n) => n.ends.flatMap((e) => (e.ref ? [{ c: owner.get(e.ref.part)!, key: e.key }] : [])));
    this.netsOf = list.clusters.map(() => []);
    this.netEnds.forEach((ends, n) => { for (const c of new Set(ends.map((e) => e.c))) this.netsOf[c]!.push(n); });
    this.solidTiles = new Set([...list.kept.parts, ...list.poles].flatMap((p) => tilesOf(p, catalog.get(p.partId)!).map((t) => `${t.x},${t.y}`)));
    for (const a of layout.areas ?? []) for (let y = a.y; y < a.y + a.height; y++) for (let x = a.x; x < a.x + a.width; x++) this.solidTiles.add(`${x},${y}`);
  }

  /** Finds the other places for each end, and frees the sides of the machines that need no room for pipes then. */
  private others() {
    const width = new Map(this.list.nets.flatMap((n) => n.ends.flatMap((e) => (e.ref ? [[e.key, { width: n.width, out: e.way === 'in' }] as const] : []))));
    return this.shapes.map((four) => four.map((s) => {
      const out = new Map<string, { x: number; y: number }[]>(), sides = [0, 0, 0, 0], spare: Set<number>[] = [];
      const free = (x: number, y: number) => x < 0 || y < 0 || x >= s.w || y >= s.h || !s.grid[y * s.w + x];
      for (const p of s.parts) for (const q of this.catalog.get(p.partId)!.ports) {
        const key = `${p.id}|${q.id}`, n = width.get(key);
        if (!n) continue;
        const list = this.choices(p, s.swap.get(key) ?? q.id, n.width, n.out, free, () => false), at = new Set(list.map((c) => (c.side + 2) % 4));
        out.set(key, list.map((c) => ({ x: c.block.x + (n.width - 1) / 2, y: c.block.y + (n.width - 1) / 2 })));
        if (at.size === 1) sides[[...at][0]!]! += n.width; else if (at.size) spare.push(at);
      }
      // Ends that can go elsewhere share the sides that need room anyway.
      for (const at of spare) { const best = [...at].sort((a, b) => sides[b]! - sides[a]!)[0]!; sides[best]! += sides[best] ? 0.5 : 1; }
      s.sides.splice(0, 4, ...sides);
      return out;
    }));
  }

  hits(x: number, y: number, w: number, h: number): boolean {
    if (!this.solidTiles.size) return false;
    for (let v = y; v < y + h; v++) for (let u = x; u < x + w; u++) if (this.solidTiles.has(`${u},${v}`)) return true;
    return false;
  }

  /** How many tiles the drills of two clusters are too close. */
  tooClose(i: number, a: Spot, j: number, b: Spot): number {
    let sum = 0;
    for (const p of this.drills[i]![a.turn]!) for (const q of this.drills[j]![b.turn]!) if (p.kind === q.kind) sum += Math.max(0, Math.ceil(Math.max(p.far, q.far) - 1e-9 - distance({ x: p.x + a.x, y: p.y + a.y }, { x: q.x + b.x, y: q.y + b.y })));
    return sum;
  }

  /**
   * With quantum piping, a pipe may meet a machine at any end where no other pipe stands. What comes out
   * of a machine has to be collected near its own end. Returns all places for one end, its own first.
   */
  private choices(part: PlacedPart, port: string, width: 1 | 2, out: boolean, free: (x: number, y: number) => boolean, covered: (tiles: { x: number; y: number }[]) => boolean): Choice[] {
    const def = this.catalog.get(part.partId)!, extreme = this.toggles.quantum === 'extreme', ends = placedEnds(part, def), own = ends.find((e) => e.port.id === port)!, hidden = covered(own.tiles);
    const list: Choice[] = [];
    if (hidden && !extreme) return list;
    for (const e of [own, ...ends.filter((x) => x !== own)]) {
      if (e !== own && this.inUse.has(`${part.id}|${e.port.id}`)) continue;
      const f = frontOf(part, def, e.port.id);
      if (f.width < width || covered(e.tiles)) continue;
      // A small pipe has two places in front of a large end.
      const down = f.side % 2, spots = f.width > width ? [0, 1].map((k) => ({ x: f.block.x + (down ? (f.side === 1 ? 1 : 0) : k), y: f.block.y + (down ? k : f.side === 2 ? 1 : 0) })) : [f.block];
      for (const b of spots) {
        let open = true, away = Infinity;
        for (let y = b.y; y < b.y + width; y++) for (let x = b.x; x < b.x + width; x++) { open &&= free(x, y); for (const t of own.tiles) away = Math.min(away, distance(t, { x, y })); }
        if (!open || (e !== own && ((out && away > RULES.outputRange.value) || (!extreme && away > RULES.simpleQuantumDistance.value)))) continue;
        list.push({ block: b, side: f.side, cost: e === own ? 0 : 1 });
      }
    }
    return list;
  }

  /** Builds the whole layout for an arrangement, or null when something does not fit. */
  build(placing: Placing, margin: number, patience: number, tidy = this.shapes.length > 60 ? 0 : 1): Tried | null {
    if (this.toggles.quantum === 'off') return this.lay(placing, margin, patience, false, tidy);
    if (this.loose) return this.lay(placing, margin, patience, true, tidy);
    // Other ends can shorten the pipes, or be in the way. The better one counts.
    const other = this.lay(placing, margin, patience, true, tidy), plain = this.shapes.length > 60 && other ? null : this.lay(placing, margin, patience, false, tidy);
    return plain && other ? (isBetter(other.score, plain.score, this.goal) ? other : plain) : (plain ?? other);
  }

  private lay(placing: Placing, margin: number, patience: number, anyEnd: boolean, tidy: number): Tried | null {
    const { list, catalog, goal } = this, { quantum } = this.toggles, cheap = goal === 'cost', neat = goal === 'tidy' || goal === 'balance';
    const machines = placing.flatMap((s, i) => this.shapes[i]![s.turn]!.parts.map((p) => ({ ...p, x: p.x + s.x, y: p.y + s.y })));
    const poles = machines.filter((p) => catalog.get(p.partId)!.pole || this.relays.has(p.id)), still = [...list.kept.parts, ...list.poles], box = innerBox([...machines, ...still], catalog);
    if (!box) return null;
    const ox = box.x - margin, oy = box.y - margin, router = new Router(box.width + 2 * margin, box.height + 2 * margin);
    if (cheap) router.crossing = 40;
    if (neat) router.turn = 3;
    // Sharing a tile is a quantum connection for one of the two pipes.
    if (quantum !== 'off') router.sharing = cheap ? 60 : goal === 'models' || neat ? 9 : 5.5;
    const taken = new Set<string>();
    for (const p of [...machines, ...still]) for (const t of tilesOf(p, catalog.get(p.partId)!)) { router.block(t.x - ox, t.y - oy); taken.add(`${t.x - ox},${t.y - oy}`); }
    for (const a of this.layout.areas ?? []) for (let y = a.y; y < a.y + a.height; y++) for (let x = a.x; x < a.x + a.width; x++) { router.block(x - ox, y - oy); taken.add(`${x - ox},${y - oy}`); }
    const byId = new Map(machines.map((p) => [p.id, p]));
    const swapped = new Map(placing.flatMap((s, i) => [...this.shapes[i]![s.turn]!.swap])), portOf = (e: NetEnd) => swapped.get(e.key) ?? e.ref!.port;
    /** Ends that are fed together with another one, as both lie on the same tile. */
    const together = new Map<string, NetEnd[]>();
    const cover = new Map<string, number>();
    if (this.clipping) for (const p of machines) for (const t of tilesOf(p, catalog.get(p.partId)!)) { const k = `${t.x},${t.y}`; cover.set(k, (cover.get(k) ?? 0) + 1); }
    const covered = (tiles: { x: number; y: number }[]) => this.clipping && tiles.some((t) => cover.get(`${t.x},${t.y}`)! > 1);
    // Hidden ends need Extreme quantum piping.
    if (this.clipping && quantum !== 'extreme') for (const c of this.loops) { const p = byId.get(c.from.part); if (p && placedEnds(p, catalog.get(p.partId)!).some((e) => (e.port.id === c.from.port || e.port.id === c.to.port) && covered(e.tiles))) return null; }
    const stems = new Map(placing.flatMap((s, i) => [...this.shapes[i]![s.turn]!.stems]));
    const hops = new Map(placing.flatMap((s, i) => [...this.shapes[i]![s.turn]!.hops])), bridges = new Map(placing.flatMap((s, i) => [...this.shapes[i]![s.turn]!.bridges]));
    const nets: Net[] = [];
    for (const n of list.nets) {
      const span = n.ends.reduce((s, e) => s || (bridges.get(e.key) ?? 0), 0);
      const net: Net = { id: nets.length + 1, width: n.width, type: n.type, product: n.product, terminals: new Map(), edges: [] };
      const at = new Map<string, number>(), ends: NetEnd[] = [];
      if (!this.clipping || n.width > 1 || span) ends.push(...n.ends);
      else {
        const here = new Map<string, NetEnd>();
        for (const e of n.ends) {
          const part = e.ref && e.way === 'out' ? byId.get(e.ref.part)! : null, end = part && placedEnds(part, catalog.get(part.partId)!).find((x) => x.port.id === portOf(e))!;
          const key = end ? `${end.tiles[0]!.x},${end.tiles[0]!.y},${end.side}` : e.key, i = here.has(key) ? ends.findIndex((x) => x.key === here.get(key)!.key) : -1;
          if (i < 0 || ends[i]!.amount + e.amount > CAPACITY[1] + 1e-6) { here.set(key, e); ends.push(e); continue; }
          together.set(ends[i]!.key, [...(together.get(ends[i]!.key) ?? [ends[i]!]), e]);
          ends[i] = { ...ends[i]!, amount: ends[i]!.amount + e.amount };
        }
      }
      for (const e of ends) {
        if (!e.ref) { net.terminals.set(e.key, { key: e.key, side: (e.way === 'in' ? 3 : 1) as Dir, way: e.way, name: e.name }); at.set(e.key, 1e9); continue; }
        const part = byId.get(e.ref.part)!, port = portOf(e), ref = { part: e.ref.part, port }, twins = together.get(e.key)?.length ?? 1, hop = hops.get(e.key), f = frontOf(part, catalog.get(part.partId)!, hop?.via ?? port), stem = stems.get(e.key) ?? 0, block = { x: f.block.x - ox - DX[f.side]! * stem, y: f.block.y - oy - DY[f.side]! * stem };
        if (span) { net.terminals.set(e.key, { key: e.key, block, side: f.side, ref, way: e.way, name: e.name }); continue; }
        // Ends in rows that lead straight to their shared pipe stay where they are.
        if (anyEnd && twins === 1 && !stems.has(e.key)) {
          const choices = this.choices(part, port, n.width, e.way === 'in', (x, y) => router.isFree(x - ox, y - oy), covered).map((c) => ({ ...c, block: { x: c.block.x - ox, y: c.block.y - oy } }));
          if (!choices.length) return null;
          net.terminals.set(e.key, { key: e.key, block: choices[0]!.block, side: choices[0]!.side, choices, ref, way: e.way, name: e.name });
        } else {
          for (let y = block.y; y < block.y + n.width; y++) for (let x = block.x; x < block.x + n.width; x++) if (!router.isFree(x, y)) return null;
          // An end under another machine can only be reached with the free camera.
          const tiles = placedEnds(part, catalog.get(part.partId)!).find((x) => x.port.id === port)!.tiles;
          if (twins > 1 ? cover.get(`${tiles[0]!.x},${tiles[0]!.y}`)! > twins : quantum !== 'extreme' && covered(tiles)) return null;
          net.terminals.set(e.key, { key: e.key, block, side: f.side, ref, way: e.way, name: e.name, ...(stem ? { stem } : {}), ...(hop?.dive ? { dive: true } : {}) });
          if (!router.stem(net, net.terminals.get(e.key)!)) return null;
        }
        at.set(e.key, block.y * 1000 + block.x);
      }
      if (span) {
        const from = ends.find((e) => e.way === 'in')!, to = ends.find((e) => e.way === 'out')!;
        net.edges.push({ from: from.key, to: to.key, amount: from.amount });
        nets.push(net);
        if (!router.bridge(net, net.terminals.get(from.key)!, net.terminals.get(to.key)!, span, !!hops.get(to.key)?.dive)) return null;
        continue;
      }
      const sorted = (way: 'in' | 'out') => ends.filter((e) => e.way === way).sort((a, b) => at.get(a.key)! - at.get(b.key)! || (a.key < b.key ? -1 : 1));
      const from = sorted('in'), to = sorted('out');
      if (n.known) {
        const left = to.map((e) => e.amount);
        let j = 0;
        for (const e of from) for (let rest = e.amount; rest > 1e-6 && j < to.length;) {
          const amount = Math.min(rest, left[j]!);
          if (amount > 1e-6) net.edges.push({ from: e.key, to: to[j]!.key, amount });
          rest -= amount; left[j]! -= amount;
          if (left[j]! <= 1e-6) j++;
        }
      }
      // Rounding can leave an end without a share. It is joined anyway.
      for (const e of to) if (!net.edges.some((x) => x.to === e.key)) net.edges.push({ from: from[0]!.key, to: e.key, amount: 0 });
      for (const e of from) if (!net.edges.some((x) => x.from === e.key)) net.edges.push({ from: e.key, to: to[0]!.key, amount: 0 });
      if (this.rows) chain(net);
      nets.push(net);
    }
    const netAt = new Map(nets.flatMap((n) => [...n.terminals.keys()].map((k) => [k, n.id] as const)));
    placing.forEach((s, i) => { for (const l of this.shapes[i]![s.turn]!.lanes) { const id = netAt.get(l.key); if (id) for (let k = 0; k < l.length; k++) router.lane(id, l.x + s.x - ox + (l.across ? k : 0), l.y + s.y - oy + (l.across ? 0 : k)); } });
    placing.forEach((s, i) => { const f = this.shapes[i]![s.turn]!; if (f.lanes.length) router.zone(s.x - ox, s.y - oy, f.w, f.h, new Set(f.parts.flatMap((p) => this.catalog.get(p.partId)!.ports.flatMap((q) => netAt.get(`${p.id}|${q.id}`) ?? [])))); });
    if (!router.run(nets, patience) || router.failed.size) return null;
    if (tidy) router.tidy(nets, tidy);
    router.joinStems(nets);
    let counter = 0;
    const id = (prefix: string): string => { const name = `o${prefix}${(counter++).toString(36)}`; return this.names.has(name) ? id(prefix) : name; };
    const pipes = buildPipes(router, nets, catalog, { x: 0, y: 0 }, id, undefined, cheap);
    for (const p of pipes.parts) for (const t of tilesOf(p, catalog.get(p.partId)!)) taken.add(`${t.x},${t.y}`);
    const demands = list.demands.map((d): Demand => { const c = centreOf(byId.get(d.at.part)!, d.at.port, catalog)!; return { ...d, centre: { x: c.x - ox, y: c.y - oy } }; });
    const power = powerUp(demands, taken, { width: router.w, height: router.h }, catalog, id, [...list.poles, ...poles].map((p) => ({ ...p, x: p.x - ox, y: p.y - oy })));
    // Machines that run on the layout's own power keep doing so.
    if (power.report.length || drawn(power.outside) > this.supply.drawn) return null;
    const back = (p: PlacedPart): PlacedPart => ({ ...p, x: p.x + ox, y: p.y + oy });
    const plain = new Set(list.nets.filter((n) => !n.known).map((n) => n.product));
    // One pipe end that feeds several inputs is connected to each of them.
    const shared = new Map([...together].map(([, l]) => [`${l[0]!.ref!.part}|${portOf(l[0]!)}`, l]));
    const all = pipes.connections.flatMap((c) => { const l = shared.get(`${c.to.part}|${c.to.port}`); return l ? l.map((e, i) => ({ ...c, id: i ? id('k') : c.id, to: { part: e.ref!.part, port: portOf(e) }, flow: e.amount })) : [c]; });
    const connections = all.map(({ flow, productId, ...c }): Connection => ({ ...c, ...(productId ? { productId } : {}), ...(flow !== undefined && !(flow === 0 && plain.has(productId ?? '')) ? { flow } : {}) }));
    const outside: Outside[] = [...list.kept.outside, ...pipes.outside, ...power.outside];
    // A pole that ended up without work is not built.
    const wired = new Set([...list.kept.wires, ...power.wires].flatMap((w) => [w.from.part, w.to.part])), idle = new Set(poles.filter((p) => !wired.has(p.id)).map((p) => p.id));
    const turned = new Map([...swapped].map(([key, port]) => { const k = key.lastIndexOf('|'); return [key.slice(0, k), { from: key.slice(k + 1), to: port }] as const; }));
    const named = machines.filter((p) => !idle.has(p.id)).map((p) => { const t = turned.get(p.id); return t ? { ...p, unused: [...(p.unused ?? []).filter((u) => u !== t.to), t.from] } : p; });
    const full: Layout = {
      ...this.layout, parts: [...named, ...still, ...pipes.parts.map(back), ...power.parts.map(back)], connections: [...list.kept.connections, ...connections],
      wires: [...list.kept.wires, ...power.wires] satisfies Wire[], ...(this.layout.outside || outside.length ? { outside } : {}),
    };
    // The bypass of an item valve carries twice as much, so it gets the rest where that is too much for the output.
    const eased = full.settings.quantum === 'off' ? full : swapOutputs(full, new Set(swappable(full, catalog).filter(isEven)));
    // A valve that only halves does nothing that a junction does not do.
    const { layout: made } = useJunctions(eased, catalog, id, (p) => isEven(p.id)), layout = { ...made, parts: trimOut(made.parts, catalog) };
    return { layout, score: scoreOf(layout, catalog, this.together), placing, margin, p: this };
  }
}

/** Power that comes from outside, in MF/s. */
const drawn = (list: Outside[]) => list.reduce((s, o) => s + (o.power && o.way === 'in' ? o.amount : 0), 0);

/**
 * Looks for a tighter arrangement without laying pipes. Machines are moved, turned and swapped, with
 * some room kept at the sides that have pipes. What counts is the area around them plus the length
 * of the pipes times `wire`, as both take space.
 */
function arrange(p: Problem, from: Placing, room: number, wire: number, heat: number, rounds: number, rnd: () => number): Placing {
  const n = from.length, at = from.map((s) => ({ ...s })), free = at.map((_, i) => i).filter((i) => !p.fixed[i]);
  if (!free.length) return at;
  /** Room at each side of each shape. */
  const pads = p.shapes.map((four) => four.map((s) => s.sides.map((k) => (k ? Math.max(1, Math.round(room * (k + 1))) : 0))));
  const x0 = new Int32Array(n), y0 = new Int32Array(n), x1 = new Int32Array(n), y1 = new Int32Array(n);
  const edges = (i: number, s: Spot) => { const shape = p.shapes[i]![s.turn]!, m = pads[i]![s.turn]!; return [s.x - m[3]!, s.y - m[0]!, s.x + shape.w + m[1]!, s.y + shape.h + m[2]!] as const; };
  type Rect = readonly [number, number, number, number];
  const shared = (a: Rect, b: Rect) => Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])) * Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));
  /** With clipping: the part nobody may stand on, the machine itself, and the strips its pipes need. */
  const hard: Rect[] = [], core: Rect[] = [], whole: Rect[] = [], strips: Rect[][] = [];
  const outline = (i: number, s: Spot) => {
    const f = p.shapes[i]![s.turn]!, m = pads[i]![s.turn]!, [l, t, r, b] = [s.x, s.y, s.x + f.w, s.y + f.h], g = (k: number) => (m[k] ? -m[k]! : f.tiny ? 0 : f.soft[k]!);
    whole[i] = [l, t, r, b];
    core[i] = f.tiny ? whole[i]! : [l + f.soft[3]!, t + f.soft[0]!, r - f.soft[1]!, b - f.soft[2]!];
    hard[i] = [l + g(3), t + g(0), r - g(1), b - g(2)];
    strips[i] = [m[0] ? [l, t - m[0], r, t] : null, m[1] ? [r, t, r + m[1], b] : null, m[2] ? [l, b, r, b + m[2]] : null, m[3] ? [l - m[3], t, l, b] : null].filter((x): x is [number, number, number, number] => x !== null);
  };
  /** Ends of `i` that `j` stands on. Two inputs of one network may share their tile, as one pipe feeds both then. */
  const buried = (i: number, j: number) => {
    const a = p.shapes[i]![at[i]!.turn]!, b = p.shapes[j]![at[j]!.turn]!, s = at[i]!, o = at[j]!, w = whole[j]!;
    let sum = 0;
    for (const e of a.tips) {
      const x = e.x + s.x, y = e.y + s.y;
      if (x < w[0] || y < w[1] || x >= w[2] || y >= w[3]) continue;
      const net = p.takes.get(e.key);
      if (net === undefined || !b.tips.some((q) => q.side === e.side && q.x + o.x === x && q.y + o.y === y && p.takes.get(q.key) === net)) sum += 2;
    }
    return sum;
  };
  const conflict = (i: number, j: number) => {
    let sum = shared(hard[i]!, hard[j]!);
    // Only soft edges may share tiles, so each core stays clear of the whole other machine.
    sum += shared(core[i]!, whole[j]!) + shared(core[j]!, whole[i]!) - 2 * shared(core[i]!, core[j]!);
    sum += buried(i, j) + buried(j, i);
    for (const r of strips[i]!) sum += shared(r, whole[j]!);
    for (const r of strips[j]!) sum += shared(r, whole[i]!);
    return sum;
  };
  // Which machines are near a place, so that a move only looks at its neighbours.
  const cells = new Map<number, number[]>(), seen = new Int32Array(n);
  let stamp = 0;
  const eachCell = (i: number, visit: (key: number) => void) => { for (let v = y0[i]! >> 4; v <= (y1[i]! - 1) >> 4; v++) for (let u = x0[i]! >> 4; u <= (x1[i]! - 1) >> 4; u++) visit(v * 65536 + u); };
  const enter = (key: number, i: number) => { const c = cells.get(key); if (c) c.push(i); else cells.set(key, [i]); };
  const leave = (key: number, i: number) => { const c = cells.get(key)!, q = c.indexOf(i); c[q] = c[c.length - 1]!; c.pop(); };
  const put = (i: number, s: Spot) => { at[i] = s; if (p.clipping) outline(i, s); [x0[i], y0[i], x1[i], y1[i]] = edges(i, s) as unknown as [number, number, number, number]; eachCell(i, (k) => enter(k, i)); };
  const set = (i: number, s: Spot) => { eachCell(i, (k) => leave(k, i)); put(i, s); };
  at.forEach((s, i) => put(i, s));
  const overlap = (i: number, skip = -1) => {
    let sum = 0;
    stamp++;
    eachCell(i, (key) => {
      for (const j of cells.get(key) ?? []) {
        if (j === i || j === skip || seen[j] === stamp) continue;
        seen[j] = stamp;
        const w = Math.min(x1[i]!, x1[j]!) - Math.max(x0[i]!, x0[j]!), h = Math.min(y1[i]!, y1[j]!) - Math.max(y0[i]!, y0[j]!);
        if (w > 0 && h > 0) sum += p.clipping ? conflict(i, j) : w * h;
      }
    });
    // Much worse than any space it could save.
    if (p.drills[i]![0]!.length) for (const j of p.spaced) if (j !== i && j !== skip) sum += 60 * p.tooClose(i, at[i]!, j, at[j]!);
    return sum;
  };
  const length = (k: number) => {
    let a = Infinity, b = -Infinity, c = Infinity, d = -Infinity;
    for (const e of p.netEnds[k]!) { const s = at[e.c]!, q = p.shapes[e.c]![s.turn]!.ends.get(e.key)!, x = q.x + s.x, y = q.y + s.y; if (x < a) a = x; if (x > b) b = x; if (y < c) c = y; if (y > d) d = y; }
    return b < a ? 0 : (b - a + d - c) * p.list.nets[k]!.width;
  };
  /** The same when pipes may meet the machines at other ends: each takes the place nearest to the rest. */
  const looseLength = (k: number) => {
    let a = Infinity, b = -Infinity, c = Infinity, d = -Infinity;
    const wait: { s: Spot; l: { x: number; y: number }[] }[] = [];
    const grow = (x: number, y: number) => { if (x < a) a = x; if (x > b) b = x; if (y < c) c = y; if (y > d) d = y; };
    for (const e of p.netEnds[k]!) { const s = at[e.c]!, l = p.alts![e.c]![s.turn]!.get(e.key) ?? []; if (l.length === 1) grow(l[0]!.x + s.x, l[0]!.y + s.y); else if (l.length) wait.push({ s, l }); }
    if (b < a && wait.length) { const { s } = wait[0]!, f = p.shapes[p.netEnds[k]![0]!.c]![s.turn]!; if (wait.length > 1) { const o = wait[1]!.s; grow((s.x + o.x + f.w) / 2, (s.y + o.y + f.h) / 2); } else grow(s.x, s.y); }
    for (const { s, l } of wait) {
      let best = Infinity, bx = 0, by = 0;
      for (const q of l) { const x = q.x + s.x, y = q.y + s.y, more = Math.max(0, a - x, x - b) + Math.max(0, c - y, y - d); if (more < best) { best = more; bx = x; by = y; } }
      grow(bx, by);
    }
    return b < a ? 0 : (b - a + d - c) * p.list.nets[k]!.width;
  };
  const measured = p.alts ? looseLength : length;
  const lengths = p.netEnds.map((_, k) => measured(k));
  /** Ground between the machines of a group, which is what scattering them costs. */
  const gaps = (k: number) => {
    let a = Infinity, b = -Infinity, c = Infinity, d = -Infinity, own = 0;
    for (const i of p.groups[k]!) { a = Math.min(a, x0[i]!); b = Math.max(b, x1[i]!); c = Math.min(c, y0[i]!); d = Math.max(d, y1[i]!); own += (x1[i]! - x0[i]!) * (y1[i]! - y0[i]!); }
    return Math.max(0, (b - a) * (d - c) - own) + 2 * (b - a + d - c);
  };
  const spread = p.groups.map((_, k) => gaps(k));
  let apart = spread.reduce((t, v) => t + v, 0);
  let left = 0, top = 0, right = 0, bottom = 0;
  const measure = () => { left = top = Infinity; right = bottom = -Infinity; for (let i = 0; i < n; i++) { if (x0[i]! < left) left = x0[i]!; if (y0[i]! < top) top = y0[i]!; const r = rim(i), b = foot(i); if (r > right) right = r; if (b > bottom) bottom = b; } };
  /** Where a machine ends inside the border. What sticks out does not count. */
  const rim = (i: number) => { const o = p.out[i]![at[i]!.turn]!.x; return o ? x1[i]! - o : x1[i]!; }, foot = (i: number) => { const o = p.out[i]![at[i]!.turn]!.y; return o ? y1[i]! - o : y1[i]!; };
  measure();
  /** With a machine over one side, a long strip as high as that machine looks small, but nobody has room for it and the search gets stuck there. */
  const ground = () => { const w = right - left, h = bottom - top; return p.hangs.length ? w * h * (1 + 0.25 * Math.max(0, Math.max(w / h, h / w) - 1.5)) : w * h; };
  let now = ground(), wires = lengths.reduce((s, l) => s + l, 0), clash = at.reduce((s, _, i) => s + overlap(i), 0) / 2;
  const cost = () => now + wire * wires + 6 * clash + 1.5 * apart;
  let value = cost(), best = value, bestAt = at.map((s) => ({ ...s })), clean = clash === 0;
  const partners = p.netsOf.map((list, i) => [...new Set(list.flatMap((k) => p.netEnds[k]!.map((e) => e.c)))].filter((c) => c !== i));
  const pick = <T,>(l: T[]) => l[Math.floor(rnd() * l.length)]!;
  const total = rounds * free.length;
  for (let step = 0; step < total; step++) {
    // Measured by the share of one machine, or the search shuffles large designs until nothing is left of their order.
    const T = heat * value * Math.min(0.02, (n > 250 ? 0.3 : 1) / n) * (1 - step / total) ** 2 + 1e-9;
    const edge = p.hangs.length && rnd() < 0.05 ? overEdge(p, at, { left, top, right, bottom }, rnd) : null;
    const i = edge ? edge.i : pick(free), old = at[i]!, kind = rnd();
    const moves: [number, Spot][] = [];
    const meet = p.clipping && kind > 0.88 ? meeting(p, at, i, rnd) : null;
    if (edge) moves.push([i, edge.spot]);
    else if (meet) moves.push([i, meet]);
    else if (kind < 0.3) { const d = 1 + Math.floor(rnd() * 3), way = Math.floor(rnd() * 4); moves.push([i, { ...old, x: old.x + [0, d, 0, -d][way]!, y: old.y + [-d, 0, d, 0][way]! }]); }
    else if (kind < 0.42) moves.push([i, { ...old, turn: Math.floor(rnd() * p.shapes[i]!.length) }]);
    else if (kind < 0.55) { const j = pick(free); if (j === i) continue; const o = at[j]!; moves.push([i, { ...old, x: o.x, y: o.y }], [j, { ...o, x: old.x, y: old.y }]); }
    else if (p.spaced.length > 1 && p.drills[i]![0]!.length && rnd() < 0.5) {
      // As close to another drill as the game allows.
      const j = pick(p.spaced), a = p.drills[i]![old.turn]![0]!, o = at[j]!, b = p.drills[j]![o.turn]![0]!, way = rnd() * 2 * Math.PI, dx = Math.cos(way) * a.far, dy = Math.sin(way) * a.far;
      if (j === i) continue;
      const out = (v: number) => (v < 0 ? Math.floor(v) : Math.ceil(v));
      moves.push([i, { ...old, x: Math.round(o.x + b.x - a.x) + out(dx), y: Math.round(o.y + b.y - a.y) + out(dy) }]);
    } else {
      // Next to another machine, preferably one it is connected to.
      const near = partners[i]!, mates = p.groupsAt[i]!.length && rnd() < 0.5 ? p.groups[pick(p.groupsAt[i]!)]! : null, j = mates ? pick(mates) : near.length && rnd() < 0.6 ? pick(near) : Math.floor(rnd() * n);
      if (j === i) continue;
      const turn = mates && rnd() < 0.7 ? at[j]!.turn % p.shapes[i]!.length : rnd() < 0.5 ? old.turn : Math.floor(rnd() * p.shapes[i]!.length), shape = p.shapes[i]![turn]!, m = pads[i]![turn]!, w = shape.w + m[1]! + m[3]!, h = shape.h + m[0]! + m[2]!, side = Math.floor(rnd() * 4), along = rnd();
      const slide = (a: number, b: number, s: number) => (along < 0.35 ? a : along < 0.7 ? b - s : Math.round(a - s + rnd() * (b - a + s)));
      const x = side === 1 ? x1[j]! : side === 3 ? x0[j]! - w : slide(x0[j]!, x1[j]!, w), y = side === 2 ? y1[j]! : side === 0 ? y0[j]! - h : slide(y0[j]!, y1[j]!, h);
      moves.push([i, { x: x + m[3]!, y: y + m[0]!, turn }]);
    }
    if (moves.some(([k, s]) => { const f = p.shapes[k]![s.turn]!; return p.hits(s.x, s.y, f.w, f.h); })) continue;
    const before = moves.map(([k]) => at[k]!), other = moves[1]?.[0] ?? -1;
    const sumClash = () => { let s = overlap(i); if (other >= 0) s += overlap(other, i); return s; };
    const was = sumClash();
    const oldArea = now, oldWires = wires, oldClash = clash, border = [left, top, right, bottom] as const;
    // The outer border only has to be measured again when something on it moves inwards.
    const onBorder = moves.some(([k]) => x0[k] === left || y0[k] === top || rim(k) === right || foot(k) === bottom);
    for (const [k, s] of moves) set(k, s);
    if (onBorder) measure(); else for (const [k] of moves) { left = Math.min(left, x0[k]!); top = Math.min(top, y0[k]!); right = Math.max(right, rim(k)); bottom = Math.max(bottom, foot(k)); }
    clash += sumClash() - was;
    const touched = other < 0 ? p.netsOf[i]! : [...new Set([...p.netsOf[i]!, ...p.netsOf[other]!])], oldLengths = touched.map((k) => lengths[k]!);
    for (const k of touched) { const l = measured(k); wires += l - lengths[k]!; lengths[k] = l; }
    const oldApart = apart, both = p.groups.length ? [...new Set(moves.flatMap(([k]) => p.groupsAt[k]!))] : [], oldGaps = both.map((k) => spread[k]!);
    for (const k of both) { const v = gaps(k); apart += v - spread[k]!; spread[k] = v; }
    now = ground();
    const next = cost();
    if (next <= value || rnd() < Math.exp((value - next) / T)) {
      value = next;
      if (clash < 0.5 ? !clean || value < best : !clean && value < best) { best = value; bestAt = at.map((s) => ({ ...s })); clean = clash < 0.5; }
    } else {
      moves.forEach(([k], q) => set(k, before[q]!));
      touched.forEach((k, q) => { lengths[k] = oldLengths[q]!; });
      [left, top, right, bottom] = border;
      both.forEach((k, q) => { spread[k] = oldGaps[q]!; });
      now = oldArea; wires = oldWires; clash = oldClash; apart = oldApart;
    }
  }
  return bestAt;
}

/** A place at the border for a machine that may stick out. */
function overEdge(p: Problem, at: Placing, box: { left: number; top: number; right: number; bottom: number }, rnd: () => number): { i: number; spot: Spot } {
  const i = p.hangs[Math.floor(rnd() * p.hangs.length)]!, turns = p.out[i]!.flatMap((o, turn) => (o.x || o.y ? [turn] : [])), turn = turns[Math.floor(rnd() * turns.length)]!;
  const f = p.shapes[i]![turn]!, o = p.out[i]![turn]!, inX = f.w - o.x, inY = f.h - o.y, along = (from: number, to: number, own: number) => Math.round(from + rnd() * Math.max(0, to - from - own));
  // Its inner part ends at the border or a little further out.
  const more = Math.floor(rnd() * 4), right = !!o.x && (!o.y || rnd() < 0.5), spot = right ? { turn, x: box.right - inX + more, y: along(box.top, box.bottom, inY) } : { turn, x: along(box.left, box.right, inX), y: box.bottom - inY + more };
  return { i, spot: { ...at[i]!, ...spot } };
}

/** A place for a machine where one of its inputs lies on that of another machine, so that one pipe feeds both. */
function meeting(p: Problem, at: Placing, i: number, rnd: () => number): Spot | null {
  const pick = <T,>(l: readonly T[]) => l[Math.floor(rnd() * l.length)]!;
  const mine = p.shapes[i]![at[i]!.turn]!.tips.filter((t) => p.takes.has(t.key));
  if (!mine.length) return null;
  const { key } = pick(mine), others = p.netEnds[p.takes.get(key)!]!.filter((e) => e.c !== i && p.takes.has(e.key));
  if (!others.length) return null;
  const o = pick(others), tip = p.shapes[o.c]![at[o.c]!.turn]!.tips.find((t) => t.key === o.key)!;
  const ways = p.shapes[i]!.flatMap((s, turn) => s.tips.flatMap((t) => (t.key === key && t.side === tip.side ? [{ turn, x: at[o.c]!.x + tip.x - t.x, y: at[o.c]!.y + tip.y - t.y }] : [])))
    .filter((s) => softTouch(p.shapes[i]![s.turn]!, s.x, s.y, p.shapes[o.c]![at[o.c]!.turn]!, at[o.c]!.x, at[o.c]!.y, true));
  return ways.length ? pick(ways) : null;
}

/** Whether machines stand on each other. */
function collides(p: Problem, at: Placing): boolean {
  if (p.spaced.some((i, k) => p.spaced.slice(k + 1).some((j) => p.tooClose(i, at[i]!, j, at[j]!) > 0))) return true;
  const boxes = at.map((s, i) => ({ x: s.x, y: s.y, w: p.shapes[i]![s.turn]!.w, h: p.shapes[i]![s.turn]!.h }));
  return boxes.some((a, i) => (!p.fixed[i] && p.hits(a.x, a.y, a.w, a.h)) || boxes.some((b, j) => j > i && !softTouch(p.shapes[i]![at[i]!.turn]!, a.x, a.y, p.shapes[j]![at[j]!.turn]!, b.x, b.y, p.clipping)));
}

/** Moves everything right of (or below) a line closer by `by` tiles. */
function squeezed(p: Problem, at: Placing, across: boolean, line: number, by: number): Placing | null {
  let moved = false;
  const next = at.map((s, i) => { if (p.fixed[i] || (across ? s.x : s.y) < line) return s; moved = true; return across ? { ...s, x: s.x - by } : { ...s, y: s.y - by }; });
  return moved && !collides(p, next) ? next : null;
}

export type Effort = 'quick' | 'normal' | 'thorough';
/** `worker` counts the searches that run side by side. Each takes another way. */
export interface Options { together?: Together; effort?: Effort; worker?: number; /** Whether what machines share is divided evenly, and how. */ even?: Even; /** Which structures may stick out past the edge of the map. */ border?: BorderChoice | null }

/**
 * Improves a layout step by step and reports each better one. The result keeps every connection, breaks
 * no rule that the start did not break, and is never worse for the goal. The same layout and seed
 * give the same steps.
 */
export function* optimize(given: Layout, catalog: Catalog, goal: Goal, seed = 1, { together = 'off', effort: power = 'normal', worker = 0, even = false, border = null }: Options = {}): Generator<Progress, void> {
  const layout = forBorder(given, catalog, border), alone = new Set(border?.parts);
  const more = { quick: 0.4, normal: 1, thorough: 3 }[power];
  const original = readLayout(layout, catalog), read = removeValves(original), OFF: LayoutSettings = { quantum: 'off', clipping: false };
  const relays = relaysOf(layout, catalog);
  // Large poles need so much room that they are arranged together with the machines.
  const list: Netlist = { ...read, clusters: [...read.clusters, ...layout.parts.filter((p) => (['pole_hv', 'pole_hmvt', 'battery_hv_mk2'].includes(p.partId) || relays.has(p.id)) && !read.poles.includes(p)).map((p) => ({ parts: [p], fixed: false }))] };
  /** Machines that feed themselves need no pipe for that. */
  const listFor = (toggles: LayoutSettings) => joinSelf(list, catalog, toggles);
  let n = 0, large = false, huge = false, ease = 1, effort = 0;
  const count = (l: Layout) => { const { problems } = analyse(l, catalog); return { errors: problems.filter((x) => x.severity === 'error').length, warnings: problems.length }; };
  const start = count(layout);
  // Drills that stand far apart make even a small design cover much ground, and pipes take long to find there.
  const ground = scoreOf(layout, catalog).area, times = (k: number) => Math.max(1, Math.round(k * more * ease));
  /** Sets how much is tried for a design with this many things to move. */
  const sizeFor = (l: Netlist, blocks = false) => {
    n = l.clusters.length; large = n > 60; huge = n > 250;
    ease = large ? 1 : Math.min(1, ((n > 12 ? 6000 : 3000) / Math.max(1, ground)) ** 2);
    // Rows start from scratch, so how far the machines stood apart before does not matter.
    if (blocks) ease = Math.max(ease, EASE);
    effort = Math.max(3000, Math.min(6000, Math.round(600_000 / n)));
  };
  sizeFor(list);
  /** How long to try to fit the pipes of a small change. In large designs, one that does not fit soon hardly ever does. */
  const calm = (patience: number) => (list.clusters.length > 60 ? 0.03 : patience);
  let { errors } = start;
  const valved = read !== original;
  let best: Best = { layout, score: scoreOf(layout, catalog, together), errors: start.errors }, done = 0;
  /** What share of the score a result may have at most to count as better. */
  let bar = 1;
  /** Whether valves have to be added or taken out. Then the first result counts, even when it is larger. */
  let other = false;
  // Machines that run on the layout's own power keep doing so. Once more of them do, that stays as well.
  const kept = drawn(list.kept.outside), imports = (l: Layout) => Math.max(0, drawn(l.outside ?? []) - kept), supply = { drawn: imports(layout) * (1 + 1e-6) + 1 };
  /** Takes over a result if it is better and just as correct. */
  const offer = (t: Tried | null): boolean => {
    if (!t || imports(t.layout) > supply.drawn) return false;
    // Making its own power is worth some more space.
    const own = imports(t.layout) < supply.drawn * 0.95 - 1 && t.score[goal] < best.score[goal] * 1.15 && !other && !errors;
    if (own) {
      const now = count(t.layout);
      if (now.errors > errors || now.warnings > start.warnings) return false;
      supply.drawn = imports(t.layout) * (1 + 1e-6) + 1;
      best = { layout: t.layout, score: t.score, errors: now.errors };
      return true;
    }
    // A layout that breaks fewer rules is better at any size.
    if ((!errors && !other && (!isBetter(t.score, best.score, goal) || (bar < 1 && t.score.stray >= best.score.stray && t.score[goal] > bar * best.score[goal])))) return false;
    const now = count(t.layout);
    if (now.errors > errors || now.warnings > start.warnings || (now.errors === errors && !other && !isBetter(t.score, best.score, goal))) return false;
    other = false;
    if (!t.p.rows) bar = 1;
    best = { layout: t.layout, score: t.score, errors: now.errors }; errors = now.errors;
    supply.drawn = Math.min(supply.drawn, imports(t.layout) * (1 + 1e-6) + 1);
    return true;
  };
  const report = (text: string, fresh: boolean): Progress => ({ done, text, ...(fresh ? { best } : {}) });
  if (!n || !list.clusters.some((c) => !c.fixed) && !list.nets.length) return;
  // Machines that feed themselves lose their pipe at once, as large designs may find nothing else.
  const names = new Set([...layout.parts, ...layout.connections, ...layout.wires, ...(layout.outside ?? [])].map((x) => x.id));
  let used = 0;
  const own = connectSelf(layout, catalog, (p) => { let id; do id = `own${p}${++used}`; while (names.has(id)); return id; });
  if (own.count) {
    const now = count(own.layout), score = scoreOf(own.layout, catalog, together);
    if (now.errors <= start.errors && now.warnings <= start.warnings && isBetter(score, best.score, goal)) { best = { layout: own.layout, score, errors: now.errors }; errors = now.errors; yield report('Connecting machines to themselves', true); }
  }

  /** Pulls the layout together line by line, laying all pipes again each time. */
  function* squeeze(from: Tried, share: number, passes: number, text: string): Generator<Progress, Tried> {
    let at = from;
    const { p } = from;
    const first = done;
    for (let pass = 0; pass < passes; pass++) {
      let gained = false, part = 0;
      for (const by of pass ? [2, 1] : [6, 3, 1]) for (const across of [true, false]) {
        const all = [...new Set(at.placing.map((s) => (across ? s.x : s.y)))].sort((a, b) => a - b).slice(1);
        // Large designs have too many lines to try each one every time.
        const skip = Math.ceil(all.length / lineCount(n)), lines = all.filter((_, i) => i % skip === (pass + part) % skip);
        for (const [i, original] of lines.entries()) {
          let line = original;
          for (let tries = 0; tries < 8; tries++) {
            const next = squeezed(p, at.placing, across, line, by), t = next && p.build(next, at.margin, calm(0.3));
            if (!t || !isBetter(t.score, at.score, goal)) break;
            at = t; gained = true; line -= by;
            if (offer(t)) yield report(text, true);
          }
          // Nobody knows how many passes it takes, so each gets half of what is left.
          done = first + share * (1 - 0.5 ** (pass + (part + i / lines.length) / 6));
          yield report(text, false);
        }
        part++;
      }
      for (const margin of [0, 1, 2]) { if (margin >= at.margin) break; const t = p.build(at.placing, margin, calm(0.3)); if (t && isBetter(t.score, at.score, goal)) { at = t; gained = true; if (offer(t)) yield report(text, true); break; } }
      if (!gained) break;
    }
    done = first + share;
    return at;
  }

  /**
   * Moves, turns and swaps single machines and lays the real pipes for each try. Slightly worse
   * layouts are accepted at first, so that it can get around a bad place.
   */
  function* refine(from: Tried, tries: number, share: number, dice: () => number, text: string): Generator<Progress, Tried> {
    const { p } = from, movable = p.fixed.flatMap((f, i) => (f ? [] : [i])), first = done, pick = <T,>(l: readonly T[]) => l[Math.floor(dice() * l.length)]!;
    // Scattered machines count so much that no step ever scatters more of them.
    // One machine rarely changes the size of the whole, so moving inwards counts as well.
    const pull = (l: Placing) => {
      let sum = 0, mx = 0, my = 0, all = 0;
      const box = l.map((q, i) => { const f = p.shapes[i]![q.turn]!; const o = p.out[i]![q.turn]!, w = f.w - o.x, h = f.h - o.y; return { x: q.x + w / 2, y: q.y + h / 2, a: w * h + 6 }; });
      for (const b of box) { all += b.a; mx += b.a * b.x; my += b.a * b.y; }
      mx /= all; my /= all;
      for (const b of box) sum += b.a * ((b.x - mx) ** 2 + (b.y - my) ** 2);
      return sum / all;
    };
    const value = (t: Tried) => { const q = t.score; return q[goal] * (1 + 0.1 * q.stray) + (goal === 'area' ? 0.12 * q.tidy + 1.5 * pull(t.placing) : goal === 'balance' ? 1.5 * pull(t.placing) : 0.02 * q.area); };
    let at = from, now = value(from), top = from;
    if (!movable.length) return from;
    for (let k = 0; k < tries; k++) {
      const next = at.placing.map((s) => s), size = (i: number) => p.shapes[i]![next[i]!.turn]!, inner = (i: number) => { const f = size(i), o = p.out[i]![next[i]!.turn]!; return { w: f.w - o.x, h: f.h - o.y }; };
      const x0 = Math.min(...next.map((s) => s.x)), y0 = Math.min(...next.map((s) => s.y)), x1 = Math.max(...next.map((s, i) => s.x + inner(i).w)), y1 = Math.max(...next.map((s, i) => s.y + inner(i).h));
      // Machines at the border are what keeps the layout large.
      const edge = movable.filter((i) => next[i]!.x === x0 || next[i]!.y === y0 || next[i]!.x + inner(i).w === x1 || next[i]!.y + inner(i).h === y1);
      const i = dice() < 0.5 && edge.length ? pick(edge) : pick(movable), old = next[i]!, kind = dice();
      const meet = p.clipping && kind > 0.88 ? meeting(p, next, i, dice) : null, over = p.hangs.length && dice() < 0.1 ? overEdge(p, next, { left: x0, top: y0, right: x1, bottom: y1 }, dice) : null;
      if (over) next[over.i] = over.spot;
      else if (meet) next[i] = meet;
      else if (kind < 0.3) next[i] = { ...old, x: old.x + Math.floor(dice() * 5) - 2, y: old.y + Math.floor(dice() * 5) - 2 };
      else if (kind < 0.42) next[i] = { ...old, turn: Math.floor(dice() * p.shapes[i]!.length) };
      else if (kind < 0.55) { const j = pick(movable); if (j === i) continue; next[i] = { ...old, x: next[j]!.x, y: next[j]!.y }; next[j] = { ...next[j]!, x: old.x, y: old.y }; }
      else if (kind < 0.7) {
        // A piece of the layout moves as one.
        const across = dice() < 0.5, line = across ? old.x : old.y, by = dice() < 0.7 ? -1 : 1, low = across ? old.y : old.x, high = low + (across ? size(i).h : size(i).w) + 4;
        for (const j of movable) { const q = next[j]!, a = across ? q.y : q.x, b = a + (across ? size(j).h : size(j).w); if ((across ? q.x : q.y) >= line && a < high && b > low) next[j] = across ? { ...q, x: q.x + by } : { ...q, y: q.y + by }; }
      } else {
        const mates = p.groupsAt[i]!.length && dice() < 0.6 ? p.groups[pick(p.groupsAt[i]!)]! : null, j = mates ? pick(mates) : Math.floor(dice() * next.length);
        if (j === i) continue;
        const o = next[j]!, turn = mates && dice() < 0.7 ? o.turn % p.shapes[i]!.length : dice() < 0.5 ? old.turn : Math.floor(dice() * p.shapes[i]!.length), a = p.shapes[i]![turn]!, b = size(j), side = Math.floor(dice() * 4), gap = Math.floor(dice() * 3), along = dice() < 0.4 ? 0 : dice() < 0.5 ? 1 : dice();
        const slide = (start: number, long: number, own: number) => start + Math.round(along * (long - own));
        next[i] = { turn, x: side === 1 ? o.x + b.w + gap : side === 3 ? o.x - a.w - gap : slide(o.x, b.w, a.w), y: side === 2 ? o.y + b.h + gap : side === 0 ? o.y - a.h - gap : slide(o.y, b.h, a.h) };
      }
      if (k % 8 === 7) { done = first + (share * k) / tries; yield report(text, false); }
      if (collides(p, next)) continue;
      const t = p.build(next, at.margin, calm(0.2));
      if (!t) continue;
      const v = value(t), heat = 0.015 * now * (1 - k / tries) ** 2 + 1e-9;
      if (v > now && dice() >= Math.exp((now - v) / heat)) continue;
      at = t; now = v;
      if (isBetter(t.score, top.score, goal)) { top = t; if (offer(t)) { done = first + (share * k) / tries; yield report(text, true); } }
    }
    done = first + share;
    return top;
  }

  /** Builds an arrangement, spreading it out until all pipes fit. */
  function* spreadOut(p: Problem, placed: Placing, text: string): Generator<Progress, Tried | null> {
    const x = Math.min(...placed.map((s) => s.x)), y = Math.min(...placed.map((s) => s.y));
    // Laying the pipes of a huge design takes long, so it starts roomy and gets the time it needs.
    for (const spread of huge ? [1.3, 1.7, 2.2] : [1, 1.12, 1.25, 1.4, 1.6, 1.9, 2.3]) {
      const at = placed.map((s, i) => (p.fixed[i] ? s : { ...s, x: x + Math.round((s.x - x) * spread), y: y + Math.round((s.y - y) * spread) }));
      const t = collides(p, at) ? null : p.build(at, 3, huge ? 1.9 : 0.5);
      if (t) return t;
      yield report(text, false);
    }
    return null;
  }

  /** One whole search with these toggles, which takes `part` of the time. */
  function* search(toggles: LayoutSettings, dice: () => number, part: number, blocks: Netlist[] = [], roomy: Netlist | null = null): Generator<Progress, void> {
    const list = listFor(toggles);
    sizeFor(blocks[0] ?? list, blocks.length > 0);
    const first = done, at = (share: number) => first + part * share, quantum = toggles.quantum !== 'off', base = new Problem(layout, list, catalog, goal, toggles, together, false, supply, border);
    // The same with machines joined end to end where they feed each other, in small and larger groups.
    const joined = blocks.length ? [] : [3, 6].flatMap((most) => { const l = dock(list, catalog, toggles, most, alone); return l ? [new Problem(layout, l, catalog, goal, toggles, together, quantum, supply, border)] : []; });
    const problems = blocks.length ? blocks.flatMap((l) => (quantum ? [true, false] : [false]).map((any) => new Problem(layout, any && roomy ? roomy : l, catalog, goal, toggles, together, any, supply, border))) : huge && joined.length ? [joined[0]!] : quantum ? [new Problem(layout, list, catalog, goal, toggles, together, true, supply, border), ...joined, base] : [base, ...joined], some = toggles.quantum === 'off' ? [0.6, 1, 0.8, 0.5, 1.3, 0.7] : [0.6, 0.4, 0.8, 0.5, 1, 0.3];
    let current: Tried | null = null;
    // The arrangement as it is, with its pipes laid again.
    yield report('Laying the pipes again', false);
    const found: Tried[] = [], same = blocks.length ? null : base.build(base.start, 3, 2) ?? base.build(base.start, 5, 2);
    if (same) { found.push(same); yield report('Trying new arrangements', offer(same)); }

    // New arrangements. This gains most, so it comes first.
    const rounds = large ? 1 : times(n > 12 ? 1 : 8) * problems.length, sizes = huge ? [1, 0.6] : large ? [0.8, 0.5, 1.2] : ease < 0.5 ? some.slice(0, 3) : some;
    const tasks = sizes.flatMap((room, i) => Array.from({ length: rounds }, (_, k) => ({ p: problems[(large ? worker + i : k) % problems.length]!, room, k: i + Math.floor(k / problems.length) })));
    for (const [k, { p, room, k: turn }] of tasks.entries()) {
      const text = `Trying new arrangements, ${k + 1} of ${tasks.length}`;
      const placed = arrange(p, p.start, room, wire(turn), 1, effort, dice);
      yield report(text, false);
      const t: Tried | null = yield* spreadOut(p, placed, text);
      if (t) found.push(t);
      done = at((0.25 * (k + 1)) / tasks.length);
      yield report(text, offer(t));
    }
    // The most promising ones are pulled together.
    found.sort(byScore);
    const chosen = found.slice(0, large ? 1 : Math.min(n > 12 ? 3 : 12, Math.ceil(12 * ease)));
    for (const t of chosen) { const r: Tried = yield* squeeze(t, (part * 0.2) / chosen.length, huge ? 1 : large ? 2 : 6, 'Pulling machines together'); if (!current || isBetter(r.score, current.score, goal)) current = r; }
    done = at(0.45);
    // Small changes to the best one.
    const turns = current ? times(huge ? 1 : large ? 2 : n > 12 ? 5 : 30) : 0;
    for (let k = 0; k < turns; k++) {
      const text = `Fine tuning, ${k + 1} of ${turns}`;
      const { p }: Tried = current!, placed = arrange(p, current!.placing, sizes[k % sizes.length]!, wire(k), 0.15, effort / 2, dice);
      yield report(text, false);
      const t: Tried | null = yield* spreadOut(p, placed, text);
      if (t) {
        yield report(text, offer(t));
        // Only promising ones are worth the time.
        if (t.score[goal] < current!.score[goal] * 1.4) { const r: Tried = yield* squeeze(t, (part * 0.1) / turns, huge ? 1 : large ? 2 : 6, text); if (isBetter(r.score, current!.score, goal)) current = r; }
      }
      done = at(0.45 + (0.15 * (k + 1)) / turns);
      yield report(text, false);
    }
    done = at(0.6);
    if (current) {
      const tries = times((n > 250 ? 6 : n > 60 ? 60 : n > 12 ? 1500 : 3000)), text = 'Moving single machines';
      let t: Tried = yield* refine(current, tries, part * 0.36, dice, text);
      t = yield* squeeze(t, part * 0.03, large ? 1 : 4, text);
      // One last clean-up of the pipes.
      const clean = t.p.build(t.placing, t.margin, 1, large ? 2 : 4);
      yield report('Tidying the pipes', offer(clean));
    }
    done = at(1);
  }

  const byScore = (a: Tried, b: Tried) => (isBetter(a.score, b.score, goal) ? -1 : 1);
  /** Fewer pipes count more for the other goals, and now and then for area too, as they leave more room. */
  const wire = (k: number) => (huge ? 1 : goal === 'area' ? 1 + (k % 2) : 4);
  const { settings } = layout, extra = settings.clipping || settings.quantum !== 'off';
  // The plain search always runs as well, so that switching something on never gives less.
  const runs: [LayoutSettings, number][] = [...(extra ? [[settings, 104_729] as [LayoutSettings, number]] : []), ...(settings.clipping && settings.quantum !== 'off' && !large ? [[{ ...settings, clipping: false }, 15_485] as [LayoutSettings, number]] : []), [OFF, 7919]];
  // For large designs the plain one comes first, as it soon gives a good result.
  if (large && worker % 2 === 0) runs.reverse();
  if (even) {
    const ways = runs.flatMap(([toggles, by]) => { const l = standInRows(listFor(toggles), catalog, toggles, even, false, layout.settings.quantum !== 'off'); return l ? [{ toggles, by, l }] : []; });
    if (ways.length) {
      other = !valved;
      for (const { toggles, by, l } of ways) yield* search(toggles, random((seed * 64 + worker) * by + 2), 1 / ways.length, [l]);
      done = 1;
      yield report('Finished', false);
      return;
    }
  }
  other = valved;
  // Whole rows come first. They give the tidiest result, and there is much less to move.
  const orderly = goal === 'balance' || goal === 'tidy', machines = list.clusters.length;
  const blocks = runs.flatMap(([toggles, by]) => { const l = standInRows(listFor(toggles), catalog, toggles); return l ? [{ toggles, by, l }] : []; }), was = best;
  // In very large designs, machines that are joined to each other save more than rows do, so only every second search begins with rows.
  // Below that, the first search does, and without a goal of tidy pipes every second one goes straight to single machines.
  if (machines <= 60 || (machines <= 250 ? orderly || worker % 2 === 0 : worker % 2 === 1)) {
    // In large designs, each search works on rows or on single machines. Both after each other would take several times as long.
    const settled = machines > 60 && (orderly ? machines <= 250 : worker % 2 === (machines > 250 ? 1 : 0));
    for (const { toggles, by, l } of blocks) yield* search(toggles, random((seed * 64 + worker) * by + 1), (settled ? 0.98 : 0.4) / blocks.length, [l], toggles.quantum === 'off' ? null : standInRows(listFor(toggles), catalog, toggles, false, true));
    if (best !== was) {
      if (settled) { done = 1; yield report('Finished', false); return; }
      // Single machines only break up the rows again when that gains a lot.
      if (orderly && together !== 'off') bar = 0.9;
    }
  }
  for (const [i, [toggles, by]] of runs.entries()) yield* search(toggles, random((seed * 64 + worker) * by), (1 - done) / (runs.length - i));
  done = 1;
  yield report('Finished', false);
}
