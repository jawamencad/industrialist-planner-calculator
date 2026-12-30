import type { Point, PortRef, ProductType } from '../engine/types';

/** Directions, clockwise. The side of a block a direction leads to has the same number. */
export type Dir = 0 | 1 | 2 | 3;
export const DX = [0, 1, 0, -1], DY = [-1, 0, 1, 0];
export const back = (d: number) => ((d + 2) % 4) as Dir;

/** Where a net begins or ends. A block is the top-left tile of the pipe piece in front of the end. */
export interface Terminal {
  key: string;
  /** Missing for a place at the edge of the layout, which the router picks. */
  block?: Point;
  /** Side of the block that leads to the end, or out of the layout. */
  side: Dir;
  /** With quantum piping: every place where the pipe may meet the machine. The router picks one. */
  choices?: Choice[];
  ref?: PortRef;
  way: 'in' | 'out';
  name: string;
  /** Tiles between the end and `block`. A straight pipe runs there, and others may only cross it. */
  stem?: number;
  /** The last tile of the stem belongs to a pipe that serves another end of the same machine. An intersection carries both there. */
  dive?: boolean;
}
/** `cost` is what a place counts on top of the way there, in tiles. */
export interface Choice { block: Point; side: Dir; cost: number }
export interface Edge { from: string; to: string; amount: number }
/** Ends that share pipes: one product, one pipe width. */
export interface Net {
  id: number;
  width: 1 | 2;
  type: ProductType;
  product: string;
  terminals: Map<string, Terminal>;
  edges: Edge[];
}

export interface TreeNode { x: number; y: number; sides: (Link | null)[] }
/** `flow` is positive into the node. */
export interface Link { segment?: Segment; terminal?: string; flow: number }
/** A straight run from node `a` in direction `dir`. */
export interface Segment { a: TreeNode; b: TreeNode; dir: Dir; length: number }
export interface Tree { nodes: Map<number, TreeNode>; segments: Set<Segment>; at: Map<string, TreeNode> }

export const CAPACITY = { 1: 120, 2: 12_000 } as const;
const EPS = 1e-6;
const enum Kind { Free, Node, Across, Down, Cross, Shared }
const PUSH = 60;

/** A Large Fluid Pipe Passthrough: its top-left tile, which way the large pipe runs, and what passes through it. */
export interface Pass { x: number; y: number; across: boolean; type: ProductType; owner: number }
/** Where a small pipe goes through a large one, counted along the large one. */
interface Through { at: number; type: ProductType; net: number }
/** A passthrough is this long, and small pipes fit through its two middle tiles. */
const PASS = 4;
/** A tile on which a small pipe runs through a large one, in `wide`. */
const MIXED = 3;

/**
 * Where passthroughs have to stand between `from` and `to` so that everything gets through, or null when they do not fit.
 * Two small pipes side by side share one, if they carry the same type.
 */
export function passSlots(list: Through[], from: number, to: number): { at: number; type: ProductType }[] | null {
  const out: { at: number; type: ProductType }[] = [], sorted = [...list].sort((a, b) => a.at - b.at);
  for (let i = 0; i < sorted.length; i++) {
    const c = sorted[i]!, next = sorted[i + 1], pair = next?.at === c.at + 1, at = pair ? c.at - 1 : Math.max(from, c.at - 2);
    if (next?.at === c.at || (pair && (next!.type !== c.type || next!.net === c.net)) || at < from || at > c.at - 1 || at + PASS > to) return null;
    out.push({ at, type: c.type });
    from = at + PASS;
    if (pair) i++;
  }
  return out;
}

/** Corner points, the nets that have to make way, and the direction it starts in. */
interface Route { points: Point[]; through: Set<number>; first: Dir }

class Heap {
  private readonly keys: number[] = [];
  private readonly values: number[] = [];
  get size() { return this.keys.length; }
  clear() { this.keys.length = this.values.length = 0; }
  push(key: number, value: number) {
    const { keys, values } = this;
    let i = keys.length;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (keys[p]! <= key) break;
      keys[i] = keys[p]!; values[i] = values[p]!; i = p;
    }
    keys[i] = key; values[i] = value;
  }
  pop(): number {
    const { keys, values } = this, top = values[0]!, key = keys.pop()!, value = values.pop()!, n = keys.length;
    if (n) {
      let i = 0;
      for (;;) {
        let c = 2 * i + 1;
        if (c >= n) break;
        if (c + 1 < n && keys[c + 1]! < keys[c]!) c++;
        if (keys[c]! >= key) break;
        keys[i] = keys[c]!; values[i] = values[c]!; i = c;
      }
      keys[i] = key; values[i] = value;
    }
    return top;
  }
}

/**
 * Finds pipe routes on the grid. Nets are routed one by one. A net that is in the way of another is
 * taken out and routed again later, and places that are fought over get more expensive.
 */
export class Router {
  private readonly blocked: Uint8Array;
  /** Net on each tile. On a crossing, `owner` runs across and `under` runs down. */
  readonly owner: Int32Array;
  readonly under: Int32Array;
  readonly kind: Uint8Array;
  /** On a shared tile, what each of its two nets does there. */
  private readonly ownKind: Uint8Array;
  private readonly underKind: Uint8Array;
  private readonly wide: Uint8Array;
  private readonly kept: Int32Array;
  private readonly history: Float32Array;
  private readonly cost: Float64Array;
  private readonly from: Int32Array;
  private readonly seen: Int32Array;
  private readonly done: Int32Array;
  private round = 0;
  private readonly avoid = new Set<number>();
  pushes = 0;
  /** What a crossing counts, in tiles. */
  crossing = 5;
  /** What a corner counts. */
  turn = 2;
  /**
   * What sharing a tile with another pipe counts, in tiles. Zero means it is not allowed. An
   * intersection then carries both, side by side or around a corner. The second one needs quantum piping.
   */
  sharing = 0;
  /** What a small pipe through a large one counts. */
  through = 3;
  /** Whether small pipes may run through large ones, with a passthrough. */
  passing = true;
  private readonly typeOf = new Map<number, ProductType>();
  /** For pipes that stay: which piece lies on a tile. Large pipes only cross within one piece. */
  private pieces: Int32Array | null = null;
  /** Tiles that are meant for a straight pipe of one network. Zero for all others. */
  private lanes: Int32Array | null = null;
  /** Net of the stem on each tile, which stays when the net is taken out. */
  private stems: Int32Array | null = null;
  /** Tiles in front of a machine end where a second net passes to another end of that machine: which net, and which way it runs. */
  private readonly dives = new Map<number, { net: number; side: Dir }>();
  /** Nets that are straight pipes between two ends and never change. */
  private readonly bridged = new Set<number>();
  /** Ground that pipes from elsewhere should keep out of, and the nets at home there. */
  private zones: Uint16Array | null = null;
  private readonly homeIn: ReadonlySet<number>[] = [];
  private readonly heap = new Heap();
  readonly trees = new Map<number, Tree>();
  readonly failed = new Map<number, Edge[]>();

  constructor(readonly w: number, readonly h: number) {
    const n = w * h;
    this.blocked = new Uint8Array(n); this.owner = new Int32Array(n); this.under = new Int32Array(n); this.kind = new Uint8Array(n);
    this.ownKind = new Uint8Array(n); this.underKind = new Uint8Array(n);
    this.wide = new Uint8Array(n); this.kept = new Int32Array(n); this.history = new Float32Array(n);
    this.cost = new Float64Array(n * 4); this.from = new Int32Array(n * 4); this.seen = new Int32Array(n * 4); this.done = new Int32Array(n * 4);
  }

  /** Marks a tile as part of the straight run of a network. */
  lane(net: number, x: number, y: number) { if (this.inside(x, y, 1)) (this.lanes ??= new Int32Array(this.w * this.h))[y * this.w + x] = net; }
  /** Keeps pipes of other networks out of a rectangle, unless the way around is much longer. */
  zone(x: number, y: number, w: number, h: number, nets: ReadonlySet<number>) {
    this.homeIn.push(nets);
    const zones = (this.zones ??= new Uint16Array(this.w * this.h));
    for (let v = y; v < y + h; v++) for (let u = x; u < x + w; u++) if (this.inside(u, v, 1)) zones[v * this.w + u] = this.homeIn.length;
  }
  /** Puts one tile of a pipe that never moves on the grid. Two of them may cross. */
  private lead(stems: Int32Array, net: Net, x: number, y: number, across: boolean): boolean {
    const i = y * this.w + x;
    if (this.isFree(x, y)) { this.kind[i] = across ? Kind.Across : Kind.Down; this.owner[i] = net.id; this.wide[i] = 1; stems[i] = net.id; return true; }
    if (!this.inside(x, y, 1) || stems[i]! <= 0 || stems[i] === net.id || this.kind[i] !== (across ? Kind.Down : Kind.Across)) return false;
    this.paint(i, net, across ? Kind.Across : Kind.Down);
    stems[i] = -1;
    return true;
  }
  /** Lays the straight pipe between an end and the place where its net begins. Returns false when something is there. */
  stem(net: Net, t: Terminal): boolean {
    const stems = (this.stems ??= new Int32Array(this.w * this.h));
    for (let k = 1; k <= (t.stem ?? 0); k++) {
      const x = t.block!.x + DX[t.side]! * k, y = t.block!.y + DY[t.side]! * k, i = y * this.w + x;
      if (t.dive && k === t.stem) { if (!this.isFree(x, y)) return false; this.dives.set(i, { net: net.id, side: t.side }); continue; }
      if (!this.lead(stems, net, x, y, t.side % 2 === 1)) return false;
    }
    return true;
  }
  /** Lays a whole net as one straight pipe from one end to another. Others may only cross it. Returns false when something is there. */
  bridge(net: Net, from: Terminal, to: Terminal, length: number, dive: boolean): boolean {
    const stems = (this.stems ??= new Int32Array(this.w * this.h)), side = to.side, { x, y } = from.block!, amount = net.edges.reduce((s, e) => s + e.amount, 0);
    for (let k = 0; k < length; k++) {
      const u = x + DX[side]! * k, v = y + DY[side]! * k, i = v * this.w + u;
      if (dive && k === length - 1) { if (!this.isFree(u, v)) return false; this.dives.set(i, { net: net.id, side }); continue; }
      if (!this.lead(stems, net, u, v, side % 2 === 1)) return false;
    }
    const first: TreeNode = { x, y, sides: [null, null, null, null] }, last: TreeNode = length > 1 ? { x: x + DX[side]! * (length - 1), y: y + DY[side]! * (length - 1), sides: [null, null, null, null] } : first;
    const tree: Tree = { nodes: new Map([[y * this.w + x, first], [last.y * this.w + last.x, last]]), segments: new Set(), at: new Map([[from.key, first], [to.key, last]]) };
    first.sides[back(side)] = { terminal: from.key, flow: amount };
    last.sides[side] = { terminal: to.key, flow: -amount };
    if (first !== last) {
      const segment: Segment = { a: first, b: last, dir: side, length: length - 1 };
      first.sides[side] = { segment, flow: -amount }; last.sides[back(side)] = { segment, flow: amount };
      tree.segments.add(segment);
    }
    this.trees.set(net.id, tree); this.bridged.add(net.id);
    return true;
  }
  /** The net that passes to another end of the machine here, if there is one. */
  diveAt(x: number, y: number) { return this.dives.get(y * this.w + x); }
  /** Joins the stems to their nets, once all routes are final. */
  joinStems(nets: Net[]) {
    for (const net of nets) for (const t of net.terminals.values()) {
      const tree = this.trees.get(net.id), node = t.stem ? tree?.at.get(t.key) : undefined;
      if (!tree || !node) continue;
      const { side } = t, length = t.stem!, { flow } = node.sides[side]!, end: TreeNode = { x: node.x + DX[side]! * length, y: node.y + DY[side]! * length, sides: [null, null, null, null] };
      const segment: Segment = { a: node, b: end, dir: side, length };
      end.sides[side] = { terminal: t.key, flow };
      end.sides[back(side)] = { segment, flow: -flow };
      node.sides[side] = { segment, flow };
      tree.segments.add(segment); tree.nodes.set(end.y * this.w + end.x, end); tree.at.set(t.key, end);
    }
  }
  block(x: number, y: number) { if (this.inside(x, y, 1)) this.blocked[y * this.w + x] = 1; }
  isFree(x: number, y: number) { const i = y * this.w + x; return this.inside(x, y, 1) && !this.blocked[i] && !this.kind[i] && !this.kept[i]; }
  private inside(x: number, y: number, size: number) { return x >= 0 && y >= 0 && x + size <= this.w && y + size <= this.h; }

  /** Keeps the place in front of a pipe end for its own net. */
  private keep(net: Net) {
    if (this.bridged.has(net.id)) return;
    for (const t of net.terminals.values()) {
      if (!t.block) continue;
      for (const i of this.tiles(t.block.x, t.block.y, net.width)) if (!this.kept[i] && !this.blocked[i]) { this.kept[i] = net.id; const h = this.homes.get(net.id); if (h) h.push(i); else this.homes.set(net.id, [i]); }
    }
  }

  /** The places that `keep` gave to each net. */
  private readonly homes = new Map<number, number[]>();

  /** Whether a small pipe of this net can pass a tile together with the pipe that is there. */
  private canShare(net: Net, i: number): boolean {
    const owner = this.owner[i]!;
    if (!this.sharing || net.width !== 1 || owner <= 0 || owner === net.id || this.under[i] || this.wide[i] !== 1 || this.stems?.[i]) return false;
    if (this.kind[i] === Kind.Across || this.kind[i] === Kind.Down) return true;
    if (this.kind[i] !== Kind.Node) return false;
    // A lane has two ends, so nothing can branch off there, and marks at the edge stay on a pipe of their own.
    const sides = this.trees.get(owner)?.nodes.get(i)?.sides.filter(Boolean);
    return sides?.length === 2 && sides.every((s) => s!.segment);
  }
  isShared(x: number, y: number) { return this.kind[y * this.w + x] === Kind.Shared; }
  /** The sides on which a net leaves a tile that it passes. */
  sidesAt(net: number, x: number, y: number): number[] {
    const i = y * this.w + x, node = this.trees.get(net)?.nodes.get(i);
    if (node) return [0, 1, 2, 3].filter((s) => node.sides[s]);
    const kind = this.kind[i] === Kind.Shared ? (this.owner[i] === net ? this.ownKind[i] : this.underKind[i]) : this.kind[i];
    return kind === Kind.Across ? [1, 3] : [0, 2];
  }

  private tiles(x: number, y: number, size: number): number[] {
    const out: number[] = [];
    for (let v = y; v < y + size; v++) for (let u = x; u < x + size; u++) if (this.inside(u, v, 1)) out.push(v * this.w + u);
    return out;
  }

  /** Routes all nets. `patience` is how often a net may be moved, on average. Returns false when it gave up early. */
  run(nets: Net[], patience: number): boolean {
    const byId = new Map(nets.map((n) => [n.id, n]));
    nets.forEach((n) => { this.typeOf.set(n.id, n.type); this.keep(n); });
    const size = (n: Net) => { let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity; for (const { block: b } of n.terminals.values()) if (b) { x0 = Math.min(x0, b.x); x1 = Math.max(x1, b.x); y0 = Math.min(y0, b.y); y1 = Math.max(y1, b.y); } return x1 - x0 + y1 - y0; };
    const queue = [...nets].sort((a, b) => b.width - a.width || size(a) - size(b) || a.id - b.id);
    // Pipes that can choose between several ends change places more often until they settle.
    const most = 20 + nets.reduce((s, n) => s + 1 + 3 * [...n.terminals.values()].filter((t) => (t.choices?.length ?? 0) > 1).length, 0) * patience;
    for (let i = 0; i < queue.length; i++) {
      const net = queue[i]!;
      if (this.trees.has(net.id)) continue;
      const pushed = this.route(net, this.pushes < most);
      for (const id of [...pushed].sort((a, b) => a - b)) queue.push(byId.get(id)!);
      if ((this.pushes >= most || this.failed.size > 1) && patience < 2) return false;
    }
    return true;
  }

  /** Routes one net and returns the nets that had to make way. */
  route(net: Net, mayPush: boolean): Set<number> {
    const pushed = new Set<number>(), { edges } = net;
    let failed = this.lay(net, edges, mayPush, pushed);
    if (failed.length && edges.length > 1) {
      // A shared network can block itself, so it is tried from other ends as well.
      let best = { order: edges, count: failed.length };
      const from = (i: number) => [...edges.slice(i), ...edges.slice(0, i).reverse()], stuck = edges.indexOf(failed[0]!);
      for (const order of [[...edges].reverse(), from(stuck), from(edges.length >> 1)]) {
        this.remove(net.id);
        failed = this.lay(net, order, mayPush, pushed);
        if (failed.length < best.count) best = { order, count: failed.length };
        if (!failed.length) break;
      }
      if (failed.length > best.count) { this.remove(net.id); failed = this.lay(net, best.order, mayPush, pushed); }
    }
    if (failed.length) this.failed.set(net.id, failed); else this.failed.delete(net.id);
    return pushed;
  }

  /** Lays all pipes of a net in this order and returns what did not fit. */
  private lay(net: Net, order: Edge[], mayPush: boolean, pushed: Set<number>): Edge[] {
    const tree: Tree = { nodes: new Map(), segments: new Set(), at: new Map() };
    const failed: Edge[] = [];
    this.trees.set(net.id, tree);
    // Each one starts where something is already there.
    const left = [...order];
    /** Whether the place in front of an end can hold a pipe. */
    const isOpen = (b: Point) => this.inside(b.x, b.y, net.width) && this.tiles(b.x, b.y, net.width).every((t) => !this.blocked[t] && !this.kind[t] && (!this.kept[t] || this.kept[t] === net.id));
    const free = (key: string) => { const t = net.terminals.get(key)!; return t.choices ? t.choices.some((c) => isOpen(c.block)) : !!t.block && this.inside(t.block.x, t.block.y, net.width) && this.tiles(t.block.x, t.block.y, net.width).every((i) => !this.blocked[i] && !this.kind[i]); };
    /** The first end of a network stands where it is nearest to the others. */
    const pick = (t: Terminal) => {
      const others = [...net.terminals.values()].filter((o) => o !== t).map((o) => (o.choices ?? (o.block ? [{ block: o.block }] : [])).map((c) => c.block)).filter((l) => l.length);
      let best = Infinity;
      for (const c of t.choices!) {
        if (!isOpen(c.block)) continue;
        const away = c.cost + (others.length ? Math.min(...others.map((l) => Math.min(...l.map((b) => Math.abs(b.x - c.block.x) + Math.abs(b.y - c.block.y))))) : 0);
        if (away < best) { best = away; t.block = c.block; t.side = c.side; }
      }
    };
    const place = (key: string) => { const t = net.terminals.get(key)!; if (t.choices) pick(t); const node = this.node(tree, net, t.block!.x, t.block!.y); node.sides[t.side] = { terminal: key, flow: 0 }; tree.at.set(key, node); };
    while (left.length) {
      let i = left.findIndex((e) => tree.at.has(e.from) || tree.at.has(e.to));
      if (i < 0) {
        // The rest hangs on something that did not fit. It gets pipes of its own.
        i = left.findIndex((e) => free(e.from) || free(e.to));
        if (i < 0) { failed.push(...left); break; }
        const { from, to } = left[i]!, start = free(from) ? from : to;
        place(start);
      }
      const [edge] = left.splice(i, 1) as [Edge];
      if (!this.connect(net, tree, edge, mayPush, pushed)) failed.push(edge);
    }
    return failed;
  }

  private connect(net: Net, tree: Tree, edge: Edge, mayPush: boolean, pushed: Set<number>): boolean {
    const have = tree.at.has(edge.to), root = have ? edge.to : edge.from, other = have ? edge.from : edge.to;
    // Positive when it flows towards the root.
    const amount = have ? edge.amount : -edge.amount;
    if (tree.at.has(other)) return this.send(net, tree, other, root, amount);
    const terminal = net.terminals.get(other)!;
    // What still has to come or go there. Leaving room for it now saves dead ends later.
    const later = Math.sign(amount) * net.edges.reduce((sum, e) => (e !== edge && (e.from === other || e.to === other) ? sum + e.amount : sum), 0);
    const joins = (spare: number) => this.joins(net, tree, root, amount, spare);
    const path = (later ? this.find(net, terminal, joins(later), mayPush) : null) ?? this.find(net, terminal, joins(0), mayPush);
    if (!path) return false;
    for (const id of path.through) { this.remove(id); pushed.add(id); this.pushes++; }
    if (terminal.choices) { terminal.block = path.points[0]!; terminal.side = back(path.first); } else if (!terminal.block) terminal.side = back(path.first);
    this.draw(net, tree, terminal, path.points);
    if (terminal.choices) this.release(net);
    tree.at.set(other, tree.nodes.get(path.points[0]!.y * this.w + path.points[0]!.x)!);
    this.send(net, tree, other, root, amount, true);
    return true;
  }

  private find(net: Net, terminal: Terminal, joins: Map<number, number>, mayPush: boolean): Route | null {
    if (!joins.size) return null;
    let path = this.search(net, terminal, joins, mayPush);
    // A route can run into itself, mostly a wide one that starts in a narrow place.
    for (let i = 0; path && i < 5; i++) {
      const twice = [...this.overlap(path.points, net.width), ...this.crowded(net, path.points)];
      if (!twice.length) break;
      twice.forEach((t) => this.avoid.add(t));
      path = i < 4 ? this.search(net, terminal, joins, mayPush) : null;
    }
    this.avoid.clear();
    return path;
  }

  /** Whether a node can pass `amount` from side `a` to side `b`. */
  private passes(net: Net, node: TreeNode, a: number, b: number, amount: number): boolean {
    let into = 0;
    for (let s = 0; s < 4; s++) { const f = (node.sides[s]?.flow ?? 0) + (s === a ? amount : 0) - (s === b ? amount : 0); if (f > 0) into += f; }
    return into <= CAPACITY[net.width] + EPS;
  }

  /** Every place where a new branch can join so that `amount` more still fits on its way to `root`. The value has a bit for each side that is taken. */
  private joins(net: Net, tree: Tree, root: string, now: number, later: number): Map<number, number> {
    const out = new Map<number, number>(), size = net.width;
    const start = tree.at.get(root)!, visit = (node: TreeNode, exit: number, came: Segment | null, shared: boolean) => {
      // The pipe that only serves `root` never carries more than this one flow.
      shared ||= node.sides.filter(Boolean).length > 2;
      const amount = shared ? now + later : now;
      const taken = node.sides.reduce((m, s, i) => (s ? m | (1 << i) : m), 0);
      const open = [0, 1, 2, 3].filter((s) => !node.sides[s]);
      // Next to a corner there is no room for a wider piece.
      const tight = node.sides.some((s) => s?.segment && s.segment.length < size);
      if (open.length && !tight && this.kind[node.y * this.w + node.x] === Kind.Node && this.passes(net, node, open[0]!, exit, amount)) out.set(node.y * this.w + node.x, taken);
      for (let s = 0; s < 4; s++) {
        const segment = node.sides[s]?.segment;
        if (!segment || segment === came || s === exit || !this.passes(net, node, s, exit, amount)) continue;
        const flow = node.sides[s]!.flow + amount;
        if (Math.abs(flow) > CAPACITY[net.width] + EPS) continue;
        // A branch in the middle passes the flow of the run plus its own.
        const old = node.sides[s]!.flow;
        if (Math.max(Math.abs(old), Math.abs(flow), old * amount < 0 ? Math.abs(old) : 0) <= CAPACITY[net.width] + EPS) {
          const along = (1 << segment.dir) | (1 << back(segment.dir));
          for (let i = size; i <= segment.length - size; i++) {
            const x = segment.a.x + DX[segment.dir]! * i, y = segment.a.y + DY[segment.dir]! * i;
            if (this.tiles(x, y, size).every((t) => this.kind[t] !== Kind.Cross && this.kind[t] !== Kind.Shared) && (size === 1 || !this.nearPass(x, y, segment.dir % 2 === 1))) out.set(y * this.w + x, along);
          }
        }
        const far = segment.a === node ? segment.b : segment.a;
        visit(far, segment.a === node ? back(segment.dir) : segment.dir, segment, shared);
      }
    };
    visit(start, net.terminals.get(root)!.side, null, false);
    return out;
  }

  /** Whether a small pipe runs through a large one so near this block that its passthrough needs the place. */
  private nearPass(x: number, y: number, across: boolean): boolean {
    for (let k = -PASS; k < PASS + 2; k++) { const u = x + (across ? k : 0), v = y + (across ? 0 : k); if (this.inside(u, v, 1) && this.wide[v * this.w + u] === MIXED) return true; }
    return false;
  }
  /** The small pipes that run through a large one near a place, and how far its straight run goes there. `x`, `y` is on its first row or column. */
  private around(x: number, y: number, across: boolean): { list: Through[]; from: number; to: number } | null {
    const { w } = this, first = y * w + x, want = across ? Kind.Across : Kind.Down, step = across ? 1 : w, beside = across ? w : 1, start = across ? x : y, end = across ? w : this.h;
    const large = (i: number) => (across ? this.owner[i]! : this.kind[i] === Kind.Cross ? this.under[i]! : this.owner[i]!), own = large(first), list: Through[] = [];
    const runs = (i: number) => this.wide[i]! >= 2 && large(i) === own && (this.kind[i] === want || (this.kind[i] === Kind.Cross && this.wide[i] === MIXED));
    const ok = (at: number) => { const i = first + (at - start) * step; return at >= 0 && at < end && runs(i) && runs(i + beside); };
    if (!ok(start)) return null;
    const small = (at: number) => { const i = first + (at - start) * step; if (this.wide[i] !== MIXED) return false; const net = across ? this.under[i]! : this.owner[i]!; list.push({ at, net, type: this.typeOf.get(net)! }); return true; };
    small(start);
    let from = start, to = start + 1;
    // Beyond a gap of five tiles nothing gets in the way any more.
    for (let last = start; from - 1 >= last - PASS && ok(from - 1);) { from--; if (small(from)) last = from; }
    for (let last = start; to <= last + PASS && ok(to);) { if (small(to)) last = to; to++; }
    return { list, from, to };
  }
  /** Whether a small pipe that runs in direction `dir` can go through the large pipe that begins at this tile. */
  private passable(net: Net, x: number, y: number, dir: number): boolean {
    if (!this.passing || net.width !== 1) return false;
    const { w } = this, ex = x + DX[dir]!, ey = y + DY[dir]!, want = dir % 2 ? Kind.Down : Kind.Across, i = y * w + x, j = ey * w + ex;
    if (!this.inside(x, y, 1) || !this.inside(ex, ey, 1) || this.kind[i] !== want || this.kind[j] !== want || this.wide[i] !== 2 || this.wide[j] !== 2 || this.owner[i] !== this.owner[j] || this.owner[i] === net.id) return false;
    if (this.avoid.size && (this.avoid.has(i) || this.avoid.has(j))) return false;
    const bx = Math.min(x, ex), by = Math.min(y, ey), across = want === Kind.Across;
    // Of a large pipe that turns right there, only the first row can be the start.
    const near = this.around(bx, by, across);
    return !!near && !!passSlots([...near.list, { at: across ? bx : by, type: net.type, net: net.id }], near.from, near.to);
  }
  /** Places where a route goes through a large pipe again, too close to the first time. */
  private crowded(net: Net, points: Point[]): number[] {
    if (net.width !== 1 || !this.passing) return [];
    const own = new Map<string, Through[]>(), out: number[] = [];
    for (let n = 1; n < points.length; n++) {
      const a = points[n - 1]!, b = points[n]!, down = a.x === b.x, dx = Math.sign(b.x - a.x), dy = Math.sign(b.y - a.y), dir = DX.findIndex((v, i) => v === dx && DY[i] === dy);
      for (let k = 1; k < Math.abs(b.x - a.x) + Math.abs(b.y - a.y); k++) {
        const x = a.x + dx * k, y = a.y + dy * k;
        if (!this.passable(net, x, y, dir)) continue;
        const bx = Math.min(x, x + dx), by = Math.min(y, y + dy), key = `${down ? 'h' : 'v'}${down ? by : bx}`, at = down ? bx : by, list = own.get(key) ?? [], near = this.around(bx, by, down)!;
        if (list.some((t) => Math.abs(t.at - at) <= PASS) && !passSlots([...near.list, ...list, { at, type: net.type, net: net.id }], near.from, near.to)) out.push(y * this.w + x); else own.set(key, [...list, { at, type: net.type, net: net.id }]);
        k++;
      }
    }
    return out;
  }
  /** Every passthrough that the finished routes need. */
  passthroughs(): Pass[] {
    const out: Pass[] = [], done = new Set<number>();
    for (let i = 0; i < this.wide.length; i++) {
      if (this.wide[i] !== MIXED || this.kind[i] !== Kind.Cross || done.has(i)) continue;
      const x = i % this.w, y = (i - x) / this.w;
      // The first of the two tiles tells which way the large pipe runs.
      const across = this.wide[i + this.w] === MIXED && this.under[i + this.w] === this.under[i] && this.owner[i + this.w] === this.owner[i] && !(this.wide[i + 1] === MIXED && this.owner[i + 1] === this.owner[i] && this.under[i + 1] === this.under[i]);
      const near = this.around(x, y, across), slots = near && passSlots(near.list, near.from, near.to);
      if (!near || !slots) continue;
      for (const { at } of near.list) { const k = across ? y * this.w + at : at * this.w + x; done.add(k); done.add(k + (across ? this.w : 1)); }
      for (const s of slots) out.push({ x: across ? s.at : x, y: across ? y : s.at, across, type: s.type, owner: across ? this.owner[i]! : this.under[i]! });
    }
    return out;
  }

  /** Tiles that a route uses more than once. */
  private overlap(points: Point[], size: number): number[] {
    const seen = new Set<number>(), twice: number[] = [];
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1]!, b = points[i]!;
      for (const t of this.between(a, b, size)) {
        if (i > 1 && this.near(t, a, size)) continue;
        if (seen.has(t)) twice.push(t);
        seen.add(t);
      }
    }
    return twice;
  }

  /** Adds flow from one terminal to another along the tree. */
  private send(net: Net, tree: Tree, source: string, root: string, amount: number, force = false): boolean {
    const start = tree.at.get(source)!, goal = tree.at.get(root)!;
    const path: { node: TreeNode; into: number; out: number }[] = [];
    const walk = (node: TreeNode, into: number): boolean => {
      if (node === goal) { path.push({ node, into, out: net.terminals.get(root)!.side }); return true; }
      for (let s = 0; s < 4; s++) {
        const segment = node.sides[s]?.segment;
        if (!segment || s === into) continue;
        const far = segment.a === node ? segment.b : segment.a;
        if (walk(far, segment.a === node ? back(segment.dir) : segment.dir)) { path.push({ node, into, out: s }); return true; }
      }
      return false;
    };
    if (!walk(start, net.terminals.get(source)!.side)) return false;
    if (!force && !path.every((p) => this.passes(net, p.node, p.into, p.out, amount))) return false;
    for (const { node, into, out } of path) { node.sides[into]!.flow += amount; node.sides[out]!.flow -= amount; }
    return true;
  }

  /** The cheapest path from a terminal to one of the joins, as corner points. */
  private search(net: Net, start: Terminal, joins: Map<number, number>, mayPush: boolean): Route | null {
    const { w, h, heap, lanes, stems, zones, homeIn, blocked, kept, kind, history, seen, done, cost: costs, from: origin } = this, size = net.width, round = ++this.round;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const j of joins.keys()) { const x = j % w, y = (j - x) / w; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    const guess = (x: number, y: number) => Math.max(0, x0 - x, x - x1) + Math.max(0, y0 - y, y - y1);
    heap.clear();
    const push = (x: number, y: number, dir: number, cost: number, from: number) => {
      const s = (y * w + x) * 4 + dir;
      if (seen[s] === round && costs[s]! <= cost) return;
      seen[s] = round; costs[s] = cost; origin[s] = from;
      heap.push(cost + 1.6 * guess(x, y), s);
    };
    // A busy network that runs past its own machine ends could block them.
    const busy = net.edges.reduce((sum, e) => sum + e.amount, 0) > CAPACITY[size] ? 8 : 0;
    // The price of standing on a tile, or -1 when that is impossible.
    const price = (i: number): number => {
      if (blocked[i] || (kept[i] && kept[i] !== net.id) || (this.avoid.size && this.avoid.has(i))) return -1;
      if (!kind[i]) return 1 + history[i]! + (kept[i] ? busy : 0) + (lanes?.[i] ? (lanes[i] === net.id ? -0.6 : 3) : 0) + (zones?.[i] && !homeIn[zones[i] - 1]!.has(net.id) ? 8 : 0);
      if (stems?.[i]) return -1;
      if (this.canShare(net, i)) return 1 + this.sharing + this.history[i]!;
      if (this.owner[i] === net.id || this.under[i] === net.id || !mayPush || this.owner[i]! < 0 || this.under[i]! < 0) return -1;
      return PUSH + 10 * this.history[i]!;
    };
    // No route needs to go far beyond where it starts and ends.
    const REACH = 70, starts = start.choices ?? (start.block ? [{ block: start.block, side: start.side, cost: 0 }] : null), sx = starts?.map((c) => c.block.x), sy = starts?.map((c) => c.block.y);
    const left = !sx ? 0 : Math.min(x0, ...sx) - REACH, right = !sx ? w : Math.max(x1, ...sx) + REACH;
    const top = !sy ? 0 : Math.min(y0, ...sy) - REACH, low = !sy ? this.h : Math.max(y1, ...sy) + REACH;
    const area = (x: number, y: number): number => {
      if (x < left || x > right || y < top || y > low || !this.inside(x, y, size)) return -1;
      if (size === 1) return price(y * w + x);
      let sum = 0;
      for (let v = y; v < y + size; v++) for (let u = x; u < x + size; u++) { const p = price(v * w + u); if (p < 0) return -1; sum += p; }
      return sum / (size * size);
    };
    const crossable = (x: number, y: number, dir: number): boolean => {
      if (x < 0 || y < 0 || x + size > w || y + size > h || !kind[y * w + x]) return false;
      const want = dir % 2 ? Kind.Down : Kind.Across, first = this.owner[y * w + x];
      if (!first) return false;
      for (let v = y; v < y + size; v++) for (let u = x; u < x + size; u++) { const i = v * w + u; if (this.kind[i] !== want || this.owner[i] !== first || this.wide[i] !== size || (this.pieces && this.pieces[i] !== this.pieces[y * w + x])) return false; }
      if (size === 2 && this.nearPass(x, y, want === Kind.Across)) return false;
      return true;
    };
    if (starts) {
      let any = false;
      for (const { block: { x, y }, side, cost } of starts) {
        const taken = joins.get(y * w + x);
        if (taken !== undefined) { if (!(taken & (1 << side))) return { points: [{ x, y }], through: new Set(), first: back(side) }; continue; }
        if (area(x, y) < 0) continue;
        push(x, y, back(side), cost, -1);
        any = true;
      }
      if (!any) return null;
    } else {
      // Anywhere along the edge. What comes in prefers the left, what goes out the right.
      const good = start.way === 'in' ? 3 : 1;
      const edge = (x: number, y: number, out: number) => { const p = area(x, y); if (p >= 0 && this.tiles(x, y, size).every((i) => !this.kind[i])) push(x, y, back(out), out === good ? 0 : out === back(good) ? 60 : 25, -1); };
      for (let y = 0; y + size <= this.h; y++) { edge(0, y, 3); edge(this.w - size, y, 1); }
      for (let x = 0; x + size <= this.w; x++) { edge(x, 0, 0); edge(x, this.h - size, 2); }
    }
    while (heap.size) {
      const s = heap.pop();
      if (done[s] === round) continue;
      done[s] = round;
      const dir = s % 4, pos = (s - dir) / 4, x = pos % w, y = (pos - x) / w, cost = costs[s]!;
      const joined = joins.get(pos);
      // Reached by the step below, which already checked the side.
      if (joined !== undefined) return this.trace(net, s);
      for (let d = 0; d < 4; d++) {
        if (d === back(dir)) continue;
        const dx = DX[d]!, dy = DY[d]!, turn = d === dir ? 0 : this.turn, jx = x + dx * size, jy = y + dy * size;
        if (!this.inside(jx, jy, size)) continue;
        // Joins and crossings straight ahead. After a corner of a wide pipe they can be less than a
        // pipe width away, too close for a step of its own.
        let arrived = false, before = 0;
        for (let gap = 0; gap < (turn ? size : 1) && !arrived; gap++) {
          if (gap) { const p = area(x + dx * gap, y + dy * gap); if (p < 0) break; before += p; }
          const at = size + gap, base = cost + turn + before;
          const taken = joins.get((y + dy * at) * w + x + dx * at);
          if (taken !== undefined && this.inside(x + dx * at, y + dy * at, size)) { if (!(taken & (1 << back(d)))) push(x + dx * at, y + dy * at, d, base + size, s); arrived = gap === 0; break; }
          let far = 0, extra = 0;
          for (;;) {
            const cx = x + dx * (at + far), cy = y + dy * (at + far);
            if (crossable(cx, cy, d)) { far += size; extra += this.crossing; } else if (size === 1 && this.passable(net, cx, cy, d)) { far += 2; extra += this.through; } else break;
          }
          if (!far) continue;
          const lx = x + dx * (at + far), ly = y + dy * (at + far), full = base + far + extra;
          const land = area(lx, ly), side = this.inside(lx, ly, size) ? joins.get(ly * w + lx) : undefined;
          if (side !== undefined) { if (!(side & (1 << back(d)))) push(lx, ly, d, full + size, s); } else if (land >= 0) push(lx, ly, d, full + land * size, s);
          break;
        }
        if (arrived) continue;
        if (turn) {
          // A corner fills its whole block, so the next one starts beside it.
          let sum = 0, ok = true;
          for (let i = 1; i <= size && ok; i++) { const p = area(x + dx * i, y + dy * i); if (p < 0) ok = false; else sum += p; }
          if (ok) push(jx, jy, d, cost + turn + sum, s);
        } else {
          const p = area(x + dx, y + dy);
          if (p >= 0) push(x + dx, y + dy, d, cost + p, s);
        }
      }
    }
    return null;
  }

  private trace(net: Net, end: number): Route {
    const all: { x: number; y: number }[] = [];
    let first = 0;
    for (let s = end; s >= 0; s = this.from[s]!) { first = s % 4; const pos = (s - (s % 4)) / 4; all.push({ x: pos % this.w, y: Math.floor(pos / this.w) }); }
    all.reverse();
    const points = all.filter((p, i) => i === 0 || i === all.length - 1 || Math.sign(p.x - all[i - 1]!.x) !== Math.sign(all[i + 1]!.x - p.x) || Math.sign(p.y - all[i - 1]!.y) !== Math.sign(all[i + 1]!.y - p.y));
    const through = new Set<number>(), passed = new Set<number>();
    for (let i = 0; i < points.length - (all.length > 1 ? 1 : 0); i++) {
      const a = points[i]!, b = points[i + 1] ?? a, down = a.x === b.x;
      const dir = DX.findIndex((v, n) => v === Math.sign(b.x - a.x) && DY[n] === Math.sign(b.y - a.y));
      if (net.width === 1 && this.passing && a !== b) for (let n = 1, far = Math.abs(b.x - a.x) + Math.abs(b.y - a.y); n + 1 < far; n++) {
        const x = a.x + DX[dir]! * n, y = a.y + DY[dir]! * n;
        if (this.passable(net, x, y, dir)) { passed.add(y * this.w + x); passed.add((y + DY[dir]!) * this.w + x + DX[dir]!); n++; }
      }
      for (const t of this.between(a, b, net.width)) {
        if (passed.has(t)) continue;
        const k = this.kind[t]!;
        if (!k || this.owner[t] === net.id) continue;
        // Straight over a run of another net is a crossing, anything else pushes it away.
        const corner = this.near(t, a, net.width) || this.near(t, b, net.width);
        if (!corner && k === (down ? Kind.Across : Kind.Down) && this.wide[t] === net.width) continue;
        if (this.canShare(net, t)) continue;
        for (const id of [this.owner[t]!, this.under[t]!]) if (id > 0 && id !== net.id) { through.add(id); this.history[t]! += 1; }
      }
    }
    return { points, through, first: first as Dir };
  }
  private near(tile: number, p: Point, size: number) { const x = tile % this.w, y = (tile - x) / this.w; return x >= p.x && x < p.x + size && y >= p.y && y < p.y + size; }
  private between(a: Point, b: Point, size: number): number[] {
    const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y), out: number[] = [];
    for (let v = y; v < Math.max(a.y, b.y) + size; v++) for (let u = x; u < Math.max(a.x, b.x) + size; u++) out.push(v * this.w + u);
    return out;
  }

  /** The node at a block, splitting the run it lies on. */
  private node(tree: Tree, net: Net, x: number, y: number): TreeNode {
    const key = y * this.w + x, old = tree.nodes.get(key);
    if (old) return old;
    const node: TreeNode = { x, y, sides: [null, null, null, null] };
    tree.nodes.set(key, node);
    for (const s of tree.segments) {
      const along = (x - s.a.x) * DX[s.dir]! + (y - s.a.y) * DY[s.dir]!;
      if (along <= 0 || along >= s.length || s.a.x + DX[s.dir]! * along !== x || s.a.y + DY[s.dir]! * along !== y) continue;
      const first: Segment = { a: s.a, b: node, dir: s.dir, length: along }, second: Segment = { a: node, b: s.b, dir: s.dir, length: s.length - along };
      const flow = s.b.sides[back(s.dir)]!.flow;
      tree.segments.delete(s); tree.segments.add(first); tree.segments.add(second);
      s.a.sides[s.dir] = { segment: first, flow: -flow };
      node.sides[back(s.dir)] = { segment: first, flow };
      node.sides[s.dir] = { segment: second, flow: -flow };
      s.b.sides[back(s.dir)] = { segment: second, flow };
      break;
    }
    for (const i of this.tiles(x, y, net.width)) this.paint(i, net, Kind.Node);
    return node;
  }

  private paint(i: number, net: Net, kind: Kind) {
    if (kind !== Kind.Node && this.kind[i] === (kind === Kind.Across ? Kind.Down : Kind.Across)) {
      const other = this.owner[i]!;
      this.kind[i] = Kind.Cross;
      this.owner[i] = kind === Kind.Across ? net.id : other;
      this.under[i] = kind === Kind.Across ? other : net.id;
      if (this.wide[i] !== net.width) this.wide[i] = MIXED;
      return;
    }
    if (this.kind[i] === Kind.Node && this.owner[i] === net.id) return;
    if (this.kind[i] === Kind.Shared && (this.owner[i] === net.id || this.under[i] === net.id)) { if (kind === Kind.Node) (this.owner[i] === net.id ? this.ownKind : this.underKind)[i] = kind; return; }
    if (this.canShare(net, i)) { this.ownKind[i] = this.kind[i]!; this.underKind[i] = kind; this.kind[i] = Kind.Shared; this.under[i] = net.id; return; }
    this.kind[i] = kind; this.owner[i] = net.id; this.wide[i] = net.width;
  }

  private draw(net: Net, tree: Tree, terminal: Terminal, points: Point[]) {
    let last = this.node(tree, net, points[0]!.x, points[0]!.y);
    last.sides[terminal.side] = { terminal: terminal.key, flow: 0 };
    for (const p of points.slice(1)) {
      const node = this.node(tree, net, p.x, p.y), dx = Math.sign(p.x - last.x), dy = Math.sign(p.y - last.y);
      const dir = DX.findIndex((v, i) => v === dx && DY[i] === dy) as Dir, length = Math.abs(p.x - last.x) + Math.abs(p.y - last.y);
      const segment: Segment = { a: last, b: node, dir, length };
      tree.segments.add(segment);
      last.sides[dir] = { segment, flow: 0 };
      node.sides[back(dir)] = { segment, flow: 0 };
      for (const i of this.between(last, node, net.width)) if (!this.near(i, last, net.width) && !this.near(i, node, net.width)) this.paint(i, net, dir % 2 ? Kind.Across : Kind.Down);
      last = node;
    }
  }

  /** Gives up the places in front of ends that the net meets somewhere else. */
  private release(net: Net) {
    const used = new Set<number>();
    for (const t of net.terminals.values()) if (!t.choices || !this.trees.get(net.id)!.at.has(t.key)) for (const c of t.choices ?? (t.block ? [{ block: t.block }] : [])) for (const i of this.tiles(c.block.x, c.block.y, net.width)) used.add(i);
    for (const i of this.homes.get(net.id) ?? []) if (this.kept[i] === net.id && !used.has(i) && this.owner[i] !== net.id) this.kept[i] = 0;
  }

  /** Takes a net off the grid. */
  remove(id: number) {
    const tree = this.trees.get(id);
    if (!tree) return;
    this.trees.delete(id);
    for (const i of this.homes.get(id) ?? []) if (!this.kept[i]) this.kept[i] = id;
    const [any] = tree.nodes.values(), size = any ? this.wide[any.y * this.w + any.x] || 1 : 1;
    const clear = (i: number) => {
      if (this.stems?.[i] === id || this.stems?.[i] === -1) return;
      if (this.kind[i] === Kind.Cross) {
        if (this.owner[i] === id) { this.owner[i] = this.under[i]!; this.kind[i] = Kind.Down; } else if (this.under[i] === id) this.kind[i] = Kind.Across; else return;
        this.under[i] = 0;
        if (this.wide[i] === MIXED) this.wide[i] = size === 1 ? 2 : 1;
      } else if (this.kind[i] === Kind.Shared) {
        if (this.owner[i] === id) { this.owner[i] = this.under[i]!; this.kind[i] = this.underKind[i]!; } else if (this.under[i] === id) this.kind[i] = this.ownKind[i]!; else return;
        this.under[i] = 0;
      } else if (this.owner[i] === id) { this.owner[i] = 0; this.kind[i] = Kind.Free; }
    };
    for (const s of tree.segments) for (const i of this.between(s.a, s.b, size)) clear(i);
    for (const n of tree.nodes.values()) for (const i of this.tiles(n.x, n.y, 2)) if (this.owner[i] === id || this.under[i] === id) clear(i);
  }

  /** What the pipes of a net count: their length, corners, and tiles shared with others. */
  private weigh(net: Net): number {
    const tree = this.trees.get(net.id)!;
    let sum = 0;
    for (const s of tree.segments) {
      sum += s.length;
      for (let i = 1; i < s.length; i++) { const k = this.kind[(s.a.y + DY[s.dir]! * i) * this.w + s.a.x + DX[s.dir]! * i]; sum += k === Kind.Cross ? this.crossing : k === Kind.Shared ? this.sharing : 0; }
    }
    for (const n of tree.nodes.values()) {
      const sides = [0, 1, 2, 3].filter((s) => n.sides[s]);
      if (sides.length > 2 || (sides.length === 2 && sides[1]! - sides[0]! !== 2)) sum += this.turn;
      if (this.kind[n.y * this.w + n.x] === Kind.Shared) sum += this.sharing;
    }
    for (const t of net.terminals.values()) if (t.choices) sum += t.choices.find((c) => c.block.x === t.block?.x && c.block.y === t.block.y && c.side === t.side)?.cost ?? 0;
    return sum;
  }

  /**
   * Lays each net once more, now that all others are there, and keeps the simpler of its two routes.
   * The first routes were laid while places were still fought over, so many of them take detours.
   */
  tidy(nets: Net[], passes: number) {
    const grid = [this.owner, this.under, this.kind, this.ownKind, this.underKind, this.wide, this.kept], saved = grid.map((g) => g.slice());
    this.history.fill(0);
    for (let pass = 0; pass < passes; pass++) {
      let gained = false;
      const order = nets.filter((n) => this.trees.has(n.id) && !this.bridged.has(n.id) && !this.failed.has(n.id)).map((n) => ({ n, was: this.weigh(n) })).sort((a, b) => b.was - a.was || a.n.id - b.n.id);
      for (const { n } of order) {
        const was = this.weigh(n), tree = this.trees.get(n.id)!, ends = [...n.terminals.values()].map((t) => ({ t, block: t.block, side: t.side }));
        this.remove(n.id);
        for (const { t } of ends) if (!t.ref) delete t.block;
        // The other way round starts from the other end, which often finds a straighter one.
        let best = Infinity, kept: Edge[] | null = null;
        for (const edges of pass % 2 || n.edges.length > 1 ? [n.edges, [...n.edges].reverse()] : [n.edges]) {
          if (this.trees.has(n.id)) this.remove(n.id);
          const now = this.lay(n, edges, false, new Set()).length ? Infinity : this.weigh(n);
          if (now < best) { best = now; kept = edges; }
        }
        if (best < was - EPS) { this.remove(n.id); this.lay(n, kept!, false, new Set()); gained = true; grid.forEach((g, i) => saved[i]!.set(g as never)); continue; }
        grid.forEach((g, i) => g.set(saved[i]! as never));
        this.trees.set(n.id, tree);
        for (const { t, block, side } of ends) { if (block) t.block = block; else delete t.block; t.side = side; }
      }
      if (!gained) break;
    }
  }

  /** Whether an intersection stands here, for a crossing or a shared tile. */
  isCrossing(x: number, y: number) { const i = y * this.w + x, k = this.kind[i]; return k === Kind.Cross || k === Kind.Shared || this.dives.has(i); }
  /** Marks a pipe that stays where it is. Others may cross its straight parts. */
  fix(id: number, x: number, y: number, across: boolean | null, size: number, piece = id) {
    const i = y * this.w + x;
    if (!this.inside(x, y, 1)) return;
    if (across === null) { this.blocked[i] = 1; return; }
    this.kind[i] = across ? Kind.Across : Kind.Down; this.owner[i] = -id; this.wide[i] = size;
    if (size > 1) (this.pieces ??= new Int32Array(this.w * this.h))[i] = piece;
  }
}
