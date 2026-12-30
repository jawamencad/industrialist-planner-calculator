import { move, partShape, placedEnds } from '../engine/geometry';
import type { Connection, Outside, PartDef, PlacedPart, Point, PortRef, ProductType, Rotation, Side } from '../engine/types';
import { back, DX, DY, type Net, type Pass, type Router, type TreeNode } from './router';

type Catalog = ReadonlyMap<string, PartDef>;
export const SIDES: Side[] = ['top', 'right', 'bottom', 'left'];
const styleOf = (net: { width: number; type: ProductType }) => (net.width === 2 ? 'large_4' : net.type === 'Item' ? 'item_3' : 'fluid_3');

export const passName = (type: ProductType) => `pipe_large_4_${type === 'Item' ? 'item' : 'fluid'}_passthrough`;

/** Straight pipes for a length, longest first. */
export function cut(length: number): number[] {
  const out: number[] = [];
  for (const l of [4, 2, 1]) while (length >= l) { out.push(l); length -= l; }
  return out;
}
const PIECE: Record<number, string> = { 1: 'short', 2: 'medium', 4: 'long' };

/** The name and turn of a square pipe piece with ends on these sides. */
function square(sides: number[]): { piece: string; rotation: Rotation } {
  if (sides.length === 4) return { piece: 'section', rotation: 0 };
  // Unturned, a turn has ends on the right and bottom, and a junction on the left, right and bottom.
  if (sides.length === 3) return { piece: 'junction', rotation: ([0, 1, 2, 3].find((s) => !sides.includes(s))! % 4) as Rotation };
  const first = sides.find((s) => sides.includes((s + 1) % 4))!;
  return { piece: 'turn', rotation: ((first + 3) % 4) as Rotation };
}

/** Makes room in pipes that were already there: for a crossing, and for passthroughs. */
export interface Opener { cross: (x: number, y: number, other: ProductType) => PlacedPart; pass: (list: Pass[]) => PlacedPart[] }
export interface Built { parts: PlacedPart[]; connections: Connection[]; outside: Outside[] }

/** Whether tier 1 pipes can carry a net. Their intersections are too large to fit in. */
function isSlow(router: Router, net: Net): boolean {
  const { nodes, segments } = router.trees.get(net.id)!;
  // An end without a known amount could carry anything.
  if (net.edges.some((e) => !(e.amount > 0))) return false;
  for (const n of nodes.values()) if (n.sides.reduce((s, x) => s + Math.max(0, x?.flow ?? 0), 0) > 6) return false;
  for (const s of segments) for (let i = 0; i <= s.length; i++) if (router.isCrossing(s.a.x + DX[s.dir]! * i, s.a.y + DY[s.dir]! * i)) return false;
  return true;
}

/** Turns routed nets into pipe pieces and the connections between them. */
export function buildPipes(router: Router, nets: Net[], catalog: Catalog, offset: Point, id: (prefix: string) => string, open?: Opener, cheap = false): Built {
  const parts: PlacedPart[] = [], connections: Connection[] = [], outside: Outside[] = [];
  const crossings = new Map<number, PlacedPart>();
  const add = (partId: string, x: number, y: number, rotation: Rotation): PlacedPart => {
    const part = { id: id('p'), partId, x: x + offset.x, y: y + offset.y, rotation };
    parts.push(part);
    return part;
  };
  /** On shared tiles: which end each net uses towards each side. */
  const lanes = new Map<string, Map<number, string>>();
  /** The end of a piece on one side. A crossing has one lane each way, so the side is enough. */
  const endOn = (net: Net, part: PlacedPart, side: number): PortRef => ({
    part: part.id, port: lanes.get(`${part.id}|${net.id}`)?.get(side) ?? partShape(catalog.get(part.partId)!, part.rotation).ends.find((e) => e.side === SIDES[side])!.port.id,
  });
  const typeOf = new Map(nets.map((n) => [n.id, n.type]));
  // Large pipes with something running through them. Each passthrough covers 4 by 2 tiles.
  const passes = new Map<number, PlacedPart>(), wanted = router.passthroughs(), old = wanted.filter((p) => p.owner < 0), opened = old.length && open ? open.pass(old) : [];
  for (const p of wanted) {
    const part = p.owner < 0 ? opened[old.indexOf(p)]! : add(passName(p.type), p.x, p.y, p.across ? 0 : 1);
    for (let i = 0; i < 4; i++) for (let j = 0; j < 2; j++) passes.set((p.y + (p.across ? j : i)) * router.w + p.x + (p.across ? i : j), part);
  }
  /** The end of a passthrough for a small pipe that meets it at this tile. */
  const smallEnd = (part: PlacedPart, side: number, x: number, y: number): PortRef => {
    const on = (e: { tiles: Point[] }) => e.tiles.some((t) => (side % 2 ? t.y + part.y - offset.y === y : t.x + part.x - offset.x === x));
    return { part: part.id, port: partShape(catalog.get(part.partId)!, part.rotation).ends.find((e) => e.port.lane !== 'main' && e.side === SIDES[side] && on(e))!.port.id };
  };
  /** An intersection for two pipes that do not simply cross. As many ends as possible are where the pipes go on. */
  const share = (x: number, y: number): PlacedPart => {
    const key = y * router.w + x, ids = [router.owner[key]!, router.under[key]!], types = ids.map((i) => typeOf.get(i)!), sides = ids.map((i) => router.sidesAt(i, x, y));
    const partId = types[0] !== types[1] ? 'pipe_mixed_3_intersection' : `pipe_${types[0] === 'Item' ? 'item' : 'fluid'}_3_intersection`, def = catalog.get(partId)!;
    let best = { fit: -1, rotation: 0 as Rotation, picks: [] as Map<number, string>[] };
    for (const rotation of [0, 1] as const) for (const swap of [false, true]) {
      // The red lane of a mixed one is for items.
      if (types[0] !== types[1] && swap !== (types[0] !== 'Item')) continue;
      let fit = 0;
      const ends = partShape(def, rotation).ends, picks = ids.map((_, i) => {
        const own = ends.filter((e) => e.port.lane === ((i === 0) !== swap ? 'red' : 'blue')), at = (s: number) => own.find((e) => e.side === SIDES[s]), [p, q] = sides[i] as [number, number];
        const a = at(p) ?? own.find((e) => e !== at(q))!, b = own.find((e) => e !== a)!;
        fit += Number(a === at(p)) + Number(b === at(q));
        return new Map([[p, a.port.id], [q, b.port.id]]);
      });
      if (fit > best.fit) best = { fit, rotation, picks };
    }
    const part = add(partId, x, y, best.rotation);
    ids.forEach((n, i) => lanes.set(`${part.id}|${n}`, best.picks[i]!));
    return part;
  };
  /** An intersection in front of a machine: one pipe serves the end there, the other passes to another end of the machine. */
  const dive = (x: number, y: number): PlacedPart => {
    const { net: other, side } = router.diveAt(x, y)!, own = router.owner[y * router.w + x]!, a = typeOf.get(own)!, b = typeOf.get(other)!, across = side % 2 === 0;
    const part = a === b ? add(`pipe_${a === 'Item' ? 'item' : 'fluid'}_3_intersection`, x, y, 0) : add('pipe_mixed_3_intersection', x, y, (a === 'Item') === across ? 0 : 1);
    // The machine end is joined to the pipe that passes it sideways, on a side where that pipe goes on.
    const along = across ? [1, 3] : [0, 2], on = router.sidesAt(own, x, y), ends = partShape(catalog.get(part.partId)!, part.rotation).ends, at = (s: number) => ends.find((e) => e.side === SIDES[s])!.port.id;
    lanes.set(`${part.id}|${own}`, new Map([[along[0]!, at(along[0]!)], [along[1]!, at(along[1]!)], [side, at(along.find((s) => on.includes(s)) ?? along[0]!)]]));
    return part;
  };
  const crossing = (net: Net, x: number, y: number): PlacedPart => {
    const key = y * router.w + x, old = crossings.get(key);
    if (old) return old;
    // A pipe that was already there has a negative number.
    if (open && (router.owner[key]! < 0 || router.under[key]! < 0)) { const made = open.cross(x, y, net.type); crossings.set(key, made); return made; }
    if (router.diveAt(x, y)) { const part = dive(x, y); crossings.set(key, part); return part; }
    if (router.isShared(x, y)) { const part = share(x, y); crossings.set(key, part); return part; }
    const across = typeOf.get(router.owner[key]!)!, down = typeOf.get(router.under[key]!)!;
    const part = net.width === 2 ? add('pipe_large_4_intersection', x, y, 0)
      : across === down ? add(`pipe_${across === 'Item' ? 'item' : 'fluid'}_3_intersection`, x, y, 0) : add('pipe_mixed_3_intersection', x, y, across === 'Item' ? 0 : 1);
    crossings.set(key, part);
    return part;
  };

  for (const net of nets) {
    const tree = router.trees.get(net.id);
    if (!tree) continue;
    const size = net.width, slow = cheap && size === 1 && isSlow(router, net), style = slow ? `${net.type.toLowerCase()}_1` : styleOf(net), lengths = slow || (cheap && size === 1) ? (n: number) => Array<number>(n).fill(1) : cut;
    const link = (a: PortRef, b: PortRef, flow: number) => connections.push({ id: id('c'), from: flow >= 0 ? a : b, to: flow >= 0 ? b : a, productId: net.product, flow: Math.abs(flow) });
    /** Joins a piece to what lies beyond: a machine end, or nothing at the edge of the layout. */
    const finish = (key: string, piece: PortRef, into: number) => {
      const t = net.terminals.get(key)!;
      if (t.ref) link(t.ref, piece, into);
      else outside.push({ id: id('o'), at: piece, way: into >= 0 ? 'in' : 'out', name: t.name, productId: net.product, amount: Math.abs(into) });
    };
    const taken = (n: TreeNode) => [0, 1, 2, 3].filter((s) => n.sides[s]);
    const isStraight = (n: TreeNode) => { const s = taken(n); return s.length === 2 && s[1]! - s[0]! === 2; };
    const blocks = new Map<TreeNode, PlacedPart>();
    const nodes = [...tree.nodes.values()];
    for (const n of nodes) {
      const sides = taken(n);
      if (sides.length < 2 || isStraight(n)) continue;
      const { piece, rotation } = square(sides), part = router.isShared(n.x, n.y) || (router.diveAt(n.x, n.y) && router.diveAt(n.x, n.y)!.net !== net.id) ? crossing(net, n.x, n.y) : add(`pipe_${style}_${piece}`, n.x, n.y, rotation);
      blocks.set(n, part);
      for (const s of sides) { const { terminal, flow } = n.sides[s]!; if (terminal !== undefined) finish(terminal, endOn(net, part, s), flow); }
    }
    // Straight lines from one square piece or terminal to the next.
    const seen = new Set<unknown>();
    const line = (first: TreeNode, dir: number, head: PortRef | null, headKey: string | null) => {
      const inside = !head;
      let node = first, flow = inside ? first.sides[back(dir)]!.flow : -first.sides[dir]!.flow;
      const step = (t: number): Point => ({ x: first.x + DX[dir]! * t, y: first.y + DY[dir]! * t });
      let length = 0;
      if (inside) seen.add(first);
      for (;;) {
        const side = node.sides[dir]!;
        if (!side.segment) break;
        seen.add(side.segment);
        length += side.segment.length;
        node = side.segment.a === node ? side.segment.b : side.segment.a;
        if (!isStraight(node)) break;
        seen.add(node);
      }
      const tail = isStraight(node) ? null : node;
      // Distances along the line, counted in whole tiles from the start of the first block.
      const begin = inside ? 0 : size, end = length + (tail ? 0 : size);
      const pieces: PlacedPart[] = [], small = new Map<PlacedPart, Point>(), across = dir % 2 === 1;
      /** Top-left tile of the part that covers `from` to `to`. */
      const corner = (from: number, to: number): Point => { const a = step(from), n = to - from; return { x: DX[dir]! < 0 ? a.x + size - n : a.x, y: DY[dir]! < 0 ? a.y + size - n : a.y }; };
      const straight = (from: number, to: number) => { for (const l of lengths(to - from)) { const c = corner(from, from + l); pieces.push(add(`pipe_${style}_${PIECE[l]!}`, c.x, c.y, across ? 0 : 1)); from += l; } };
      let from = begin;
      for (let t = begin; t < end; t++) {
        const c = corner(t, t + 1), pass = passes.get(c.y * router.w + c.x);
        if (pass) {
          straight(from, t);
          // Going through the same one twice needs a piece for each time.
          const piece = size === 1 && small.has(pass) ? { ...pass } : pass;
          pieces.push(piece);
          if (size === 1) small.set(piece, c);
          from = t + (size === 1 ? 2 : 4);
          t = from - 1;
          continue;
        }
        if (!router.isCrossing(c.x, c.y)) continue;
        straight(from, t);
        const block = corner(t, t + size);
        pieces.push(crossing(net, block.x, block.y));
        from = t + size;
        t = from - 1;
      }
      straight(from, end);
      const meet = (p: PlacedPart, side: number): PortRef => { const at = small.get(p); return at ? smallEnd(p, side, at.x, at.y) : endOn(net, p, side); };
      let before = head;
      for (const p of pieces) { if (before) link(before, meet(p, back(dir)), flow); before = meet(p, dir); }
      if (headKey !== null) finish(headKey, meet(pieces[0]!, back(dir)), flow);
      if (tail) link(before!, endOn(net, blocks.get(tail)!, back(dir)), flow);
      else finish(node.sides[dir]!.terminal!, before!, -flow);
      flow = 0;
    };
    for (const n of nodes) {
      const part = blocks.get(n);
      if (part) { for (const s of taken(n)) { const { segment } = n.sides[s]!; if (segment && !seen.has(segment)) line(n, s, endOn(net, part, s), null); } }
    }
    for (const n of nodes) {
      if (!isStraight(n) || seen.has(n)) continue;
      const s = taken(n).find((x) => n.sides[x]!.terminal !== undefined);
      if (s !== undefined) line(n, back(s), null, n.sides[s]!.terminal!);
    }
  }
  return { parts, connections, outside };
}

/**
 * Makes room for a crossing in a straight pipe that is already there. The pipe is cut into shorter
 * ones around an intersection. Returns the intersection.
 */
export function openPipe(parts: PlacedPart[], connections: Connection[], target: PlacedPart, at: Point, other: ProductType, catalog: Catalog, id: (prefix: string) => string, outside: Outside[] = []): PlacedPart {
  const def = catalog.get(target.partId)!, size = def.size.y, across = target.rotation % 2 === 0, length = def.size.x;
  const type = (def.ports[0] as { product_type: ProductType }).product_type, offset = across ? at.x - target.x : at.y - target.y;
  const pipe = target.partId.slice(0, target.partId.lastIndexOf('_'));
  const pieces: PlacedPart[] = [];
  const straight = (from: number, to: number) => { for (const l of cut(to - from)) { pieces.push({ id: id('p'), partId: `${pipe}_${PIECE[l]!}`, x: target.x + (across ? from : 0), y: target.y + (across ? 0 : from), rotation: across ? 0 : 1 }); from += l; } };
  straight(0, offset);
  const h = across ? type : other, v = across ? other : type;
  const middle: PlacedPart = { id: id('p'), partId: size === 2 ? 'pipe_large_4_intersection' : h === v ? `pipe_${h === 'Item' ? 'item' : 'fluid'}_3_intersection` : 'pipe_mixed_3_intersection', x: at.x, y: at.y, rotation: h === 'Fluid' && v === 'Item' ? 1 : 0 };
  pieces.push(middle);
  straight(offset + size, length);
  const ends = (p: PlacedPart) => { const all = placedEnds(p, catalog.get(p.partId)!), find = (s: Side): PortRef => ({ part: p.id, port: all.find((e) => e.side === s)!.port.id }); return across ? [find('left'), find('right')] : [find('top'), find('bottom')]; };
  const old = ends(target), first = ends(pieces[0]!)[0]!, last = ends(pieces.at(-1)!)[1]!;
  const same = (r: PortRef, o: PortRef | undefined) => r.part === o?.part && r.port === o.port;
  let forward = true, sample: Connection | undefined;
  for (const c of connections) for (const k of ['from', 'to'] as const) {
    const i = same(c[k], old[0]) ? 0 : same(c[k], old[1]) ? 1 : -1;
    if (i < 0) continue;
    sample ??= c;
    if (sample === c) forward = (i === 0) === (k === 'to');
    c[k] = i ? last : first;
  }
  for (const [i, o] of outside.entries()) { const n = same(o.at, old[0]) ? 0 : same(o.at, old[1]) ? 1 : -1; if (n >= 0) outside[i] = { ...o, at: n ? last : first }; }
  for (let i = 1; i < pieces.length; i++) {
    const a = ends(pieces[i - 1]!)[1]!, b = ends(pieces[i]!)[0]!;
    connections.push({ id: id('c'), from: forward ? a : b, to: forward ? b : a, ...(sample?.productId ? { productId: sample.productId } : {}), ...(sample?.flow === undefined ? {} : { flow: sample.flow }) });
  }
  parts.splice(parts.indexOf(target), 1, ...pieces);
  return middle;
}

/**
 * Puts passthroughs into straight large pipes that are already there. The pieces they touch are cut again.
 * Returns the passthroughs in the order of the list.
 */
export function openLarge(parts: PlacedPart[], connections: Connection[], list: Pass[], offset: Point, catalog: Catalog, id: (prefix: string) => string, outside: Outside[] = []): PlacedPart[] {
  return list.map((pass) => {
    const x = pass.x + offset.x, y = pass.y + offset.y, { across } = pass, lengthOf = (p: PlacedPart) => catalog.get(p.partId)!.size.x, at = (p: PlacedPart) => (across ? p.x : p.y), start = across ? x : y;
    const hit = parts.filter((p) => /^pipe_large_4_(short|medium|long)$/.test(p.partId) && (p.rotation % 2 === 0) === across && (across ? p.y === y : p.x === x) && at(p) < start + 4 && at(p) + lengthOf(p) > start).sort((a, b) => at(a) - at(b));
    const first = at(hit[0]!), last = at(hit.at(-1)!) + lengthOf(hit.at(-1)!), pieces: PlacedPart[] = [];
    const add = (partId: string, from: number) => { const p: PlacedPart = { id: id('p'), partId, x: across ? from : x, y: across ? y : from, rotation: across ? 0 : 1 }; pieces.push(p); return p; };
    const straight = (from: number, to: number) => { for (const l of cut(to - from)) { add(`pipe_large_4_${PIECE[l]!}`, from); from += l; } };
    straight(first, start);
    const made = add(passName(pass.type), start);
    straight(start + 4, last);
    const ends = (p: PlacedPart) => { const all = placedEnds(p, catalog.get(p.partId)!), find = (s: Side): PortRef => ({ part: p.id, port: all.find((e) => e.side === s && e.port.width >= 2)!.port.id }); return across ? [find('left'), find('right')] : [find('top'), find('bottom')]; };
    const same = (r: PortRef, o: PortRef) => r.part === o.part && r.port === o.port, gone = new Set(hit.map((p) => p.id));
    // Which way it flows, and what: read from any connection of the old pieces.
    const lows = hit.map((p) => ends(p)[0]!), old = connections.filter((c) => gone.has(c.from.part) || gone.has(c.to.part)), sample = old[0];
    const forward = !sample || (gone.has(sample.to.part) ? lows.some((e) => same(e, sample.to)) : !lows.some((e) => same(e, sample.from)));
    for (let i = connections.length - 1; i >= 0; i--) if (gone.has(connections[i]!.from.part) && gone.has(connections[i]!.to.part)) connections.splice(i, 1);
    const head = ends(hit[0]!)[0]!, tail = ends(hit.at(-1)!)[1]!, newHead = ends(pieces[0]!)[0]!, newTail = ends(pieces.at(-1)!)[1]!;
    const swap = (r: PortRef) => (same(r, head) ? newHead : same(r, tail) ? newTail : r);
    for (const c of connections) { c.from = swap(c.from); c.to = swap(c.to); }
    for (const [i, o] of outside.entries()) outside[i] = { ...o, at: swap(o.at) };
    for (let i = 1; i < pieces.length; i++) {
      const a = ends(pieces[i - 1]!)[1]!, b = ends(pieces[i]!)[0]!;
      connections.push({ id: id('c'), from: forward ? a : b, to: forward ? b : a, ...(sample?.productId ? { productId: sample.productId } : {}), ...(sample?.flow === undefined ? {} : { flow: sample.flow }) });
    }
    parts.splice(0, parts.length, ...parts.filter((p) => !gone.has(p.id)), ...pieces);
    return made;
  });
}

export const tilesOf = (part: PlacedPart, def: PartDef) => partShape(def, part.rotation).tiles.map((t) => move(t, part));
