import type { PartDef, PlacedPart, ProductType, Rotation } from '../engine/types';
import { boundsOf } from '../engine/edit';
import type { Cluster, NetEnd, NetPlan } from './netlist';
import { CAPACITY } from './router';
import type { Lane, Turned } from './rows';

type Catalog = ReadonlyMap<string, PartDef>;
const TYPE: Record<ProductType, string> = { Item: 'pipe_item_3', Fluid: 'pipe_fluid_3' };

/** The ways to split into `n` equal parts with junctions and 4-way pipes, from the machines up. Null when it needs other numbers than 2 and 3. */
export function factors(n: number): number[] | null {
  const out: number[] = [];
  for (const f of [2, 3]) while (n % f === 0) { out.push(f); n /= f; }
  return n === 1 ? out : null;
}

/** A junction or 4-way pipe in an aisle, with the sides it uses: 0 up, 1 right, 2 down, 3 left. */
interface Joint { x: number; row: number; into: number; out: { side: number; to: Joint | Leaf }[] }
/** Two machines, or one, that are fed at column `x`. */
interface Leaf { machine: number }
interface Tree { joints: Joint[]; root: Joint | null; lanes: { x: number; row: number; length: number; to: Joint }[]; depth: number; lines: Map<string, number>; stems: { machine: number; port: string; length: number }[]; shift: number }
interface Face { port: string; pos: number }

const permute = (l: string[]): string[][] => (l.length < 2 ? [l] : l.flatMap((x, i) => permute([...l.slice(0, i), ...l.slice(i + 1)]).map((r) => [x, ...r])));

/**
 * Finds an aisle in which one pipe splits evenly to `count` machines on each side: at each level it
 * divides into two or three. With `closed` it needs a row to come in through, as machines stand on both sides or other aisles
 * follow. It goes on until each branch ends between two machines that face each other, or at one.
 */
function branchOut(down: Face[], up: Face[] | null, fed: string, pitch: number, count: number, closed: boolean): Tree | null {
  const levels = factors(count), others = [...new Set(down.map((f) => f.port))].filter((p) => p !== fed), a = down.find((f) => f.port === fed)!.pos, b = up?.find((f) => f.port === fed)?.pos;
  // Three branches in one line end at one machine each, as the middle one leads straight on.
  if (!levels || (up && levels[0] === 3) || others.length > 2) return null;
  const shift = up ? a - b! : 0, wide = count * pitch + pitch, off = pitch;
  let best: { tree: Tree; cost: number } | null = null;
  const names = [...others.map((p) => `line ${p}`), ...levels.map((_, i) => `level ${i}`), ...(closed && levels.length ? ['feed'] : []), ...(levels.length ? [] : ['level 0'])];
  for (const spare of [0, 1]) {
    for (const order of permute([...names, ...(spare ? ['spare'] : [])])) {
      const depth = order.length, row = (n: string) => order.indexOf(n), first = row('level 0');
      // Between a joint and the machine there has to be a pipe.
      if (first < 1 || (up && first === depth - 1)) continue;
      const cells = new Int8Array(depth * (wide + off)), take = (r: number, x: number) => { const i = r * (wide + off) + x + off; if (cells[i]) return false; cells[i] = 1; return true; };
      const joints: Joint[] = [], lanes: Tree['lanes'] = [], stems: Tree['stems'] = [], lines = new Map(others.map((p) => [p, row(`line ${p}`)]));
      let fits = true;
      // Ends that only share a line come first.
      for (let k = 0; k < count; k++) for (const [low, list] of [[false, down], [true, up ?? []]] as const) for (const f of list) {
        if (f.port === fed) continue;
        const r = lines.get(f.port)!, x = k * pitch + f.pos + (low ? shift : 0), length = low ? depth - 1 - r : r;
        for (let s = 0; s <= length; s++) fits &&= take(low ? r + s : r - s, x);
        stems.push({ machine: up ? 2 * k + Number(low) : k, port: f.port, length });
      }
      // The joints between machines, or the ends at single machines.
      type Node = { x: number; joint: Joint | null; machine: number };
      let nodes: Node[] = [];
      for (let k = 0; k < count; k++) {
        const x = k * pitch + a;
        for (let r = 0; r <= (up ? depth - 1 : first); r++) fits &&= take(r, x);
        const joint: Joint | null = up ? { x, row: first, into: -1, out: [{ side: 0, to: { machine: 2 * k } }, { side: 2, to: { machine: 2 * k + 1 } }] } : null;
        if (joint) joints.push(joint); else stems.push({ machine: k, port: fed, length: first });
        nodes.push({ x, joint, machine: k });
      }
      if (!fits) continue;
      for (const [l, f] of levels.entries()) {
        const r = row(`level ${l}`), next = l + 1 < levels.length ? row(`level ${l + 1}`) : closed ? row('feed') : depth, way = next < r ? 0 : 2, parents: Node[] = [];
        for (let g = 0; g < nodes.length && fits; g += f) {
          const group = nodes.slice(g, g + f), from = group[0]!.x, to = group.at(-1)!.x, middle = (from + to) >> 1;
          const spots = f === 3 ? [group[1]!.x] : Array.from({ length: to - from - 3 }, (_, i) => i).map((i) => middle + (i % 2 ? 1 : -1) * Math.ceil(i / 2)).filter((x) => x > from + 1 && x < to - 1);
          let x = -1;
          for (const s of spots) { const i = r * (wide + off) + s + off; if (!cells[i] || (f === 3 && !l)) { x = s; break; } }
          if (x < 0 || (f === 3 && l > 0 && !take(r, x))) { fits = false; break; }
          if (f === 2) take(r, x);
          // Straight to the next level, across whatever runs between.
          for (let s = r + (way ? 1 : -1); s !== next && s >= 0 && s < depth; s += way ? 1 : -1) fits &&= take(s, x);
          const joint: Joint = { x, row: r, into: way, out: [] };
          for (const [i, n] of group.entries()) {
            const side = f === 3 && i === 1 ? back(way) : n.x < x ? 3 : 1;
            // Above the first level, the branches turn towards the joints below. Those tiles are theirs alone.
            if (l > 0 && side % 2) fits &&= take(r, n.x);
            // Where a branch starts and then turns, nothing can cross it. In a straight one between two joints, others can.
            if (side % 2 && !(l === 0 && n.joint)) { const next = x + (side === 1 ? 1 : -1); if (next !== n.x) fits &&= take(r, next); }
            if (l === 0 && n.joint) n.joint.into = back(side);
            // A joint below must be entered from this side.
            if (l > 0 && n.joint!.into !== (r < n.joint!.row ? 0 : 2)) fits = false;
            joint.out.push({ side, to: n.joint ?? { machine: n.machine } });
            if (n.joint) lanes.push({ x: Math.min(x, n.x), row: r, length: Math.abs(x - n.x) + 1, to: n.joint });
          }
          joints.push(joint);
          parents.push({ x, joint, machine: -1 });
        }
        nodes = parents;
      }
      if (!fits) continue;
      const root = nodes[0]!.joint;
      if (closed && levels.length) { const r = row('feed'), x = nodes[0]!.x; if (!take(r, x)) continue; lanes.push({ x: 0, row: r, length: x + 1, to: root! }); }
      if (root && !levels.length) root.into = 3;
      const cost = 10 * depth + stems.reduce((s, x) => s + x.length, 0) * 0.01 + Math.abs(shift) * 0.001;
      if (!best || cost < best.cost) best = { tree: { joints, root, lanes, depth, lines, stems, shift }, cost };
    }
    if (best) return best.tree;
  }
  return null;
}
const back = (side: number) => (side + 2) % 4;

export interface Split { clusters: Cluster[]; nets: NetPlan[]; /** Where each aisle has to be fed. */ roots: NetEnd[] }

/** A junction or 4-way pipe with ends on these sides, and its end on each side. */
function piece(net: NetPlan, sides: number[], x: number, y: number, catalog: Catalog, name: () => string) {
  const four = sides.length === 4, def = catalog.get(`${TYPE[net.type]}_${four ? 'section' : 'junction'}`)!, rotation = (four ? 0 : [0, 1, 2, 3].find((s) => !sides.includes(s))!) as Rotation, id = name();
  // Unturned, a junction has its ends on the left, right and bottom, and a 4-way pipe on the left, right, top and bottom.
  const own = four ? [3, 1, 0, 2] : [3, 1, 2];
  return { part: { id, partId: def.id, x, y, rotation } satisfies PlacedPart, end: (side: number, way: NetEnd['way'], amount: number): NetEnd => { const port = 'abcd'[own.indexOf((side - rotation + 4) % 4)]!; return { key: `${id}|${port}`, ref: { part: id, port }, way, name: def.name, amount }; } };
}

/**
 * Feeds equal machines evenly without valves. Every junction and 4-way pipe divides what comes in by the
 * number of its outputs, so a pipe that splits the same way everywhere brings each machine the same.
 * Null when the numbers do not allow it, or the ends of the machine are in the way.
 */
export function splitEvenly(machines: PlacedPart[], turned: Turned[], net: NetPlan, fed: string, catalog: Catalog, netAt: (p: PlacedPart, port: string) => number, name: () => string, only?: number): Split & { cost: number } | null {
  const n = machines.length, own = new Set(machines.map((p) => p.id)), takers = net.ends.filter((e) => e.way === 'out' && e.ref && own.has(e.ref.part)), total = takers.reduce((s, e) => s + e.amount, 0), each = total / n;
  if ((only === undefined && !factors(n)) || takers.length !== n || net.width > 1 || !net.known || total > CAPACITY[1] + 1e-6 || takers.some((e) => Math.abs(e.amount - each) > 1e-6 * each || e.ref?.port !== fed)) return null;
  let best: { cost: number; both: boolean; per: number; pitch: number; tree: Tree; t: Turned; u: Turned } | null = null;
  for (const t of turned) {
    // All ends have to look into the aisle.
    if (t.at[0]!.length || t.at[1]!.length || t.at[3]!.length || !t.at[2]!.length) continue;
    const u = turned[(t.rotation + 2) % 4]!;
    for (const both of [true, false]) for (let per = 1; per * (both ? 2 : 1) <= Math.min(n, 24); per++) {
      const count = n / (per * (both ? 2 : 1));
      if (!Number.isInteger(count) || (only !== undefined ? count !== only : !factors(count)) || (!both && per === 1)) continue;
      for (const wider of [0, 1]) {
        const pitch = t.w + wider, tree = branchOut(t.at[2]!, both ? u.at[0]! : null, fed, pitch, per, both || n > per);
        if (!tree) continue;
        // The pipes that split between the aisles need room as well.
        const aisles = n / (per * (both ? 2 : 1)), w = per * pitch + Math.abs(tree.shift) + 2, h = aisles * (t.h * (both ? 2 : 1) + tree.depth) + 1, cost = w * h * (1 + 0.3 * Math.log(w / h) ** 2) + 30 * (aisles - 1);
        if (!best || cost < best.cost) best = { cost, both, per, pitch, tree, t, u };
        break;
      }
    }
  }
  if (!best) return null;
  const { both, per, pitch, tree, t, u } = best, size = per * (both ? 2 : 1), tall = t.h * (both ? 2 : 1) + tree.depth, parts: PlacedPart[] = [], lanes: Lane[] = [], stems = new Map<string, number>(), bridges = new Map<string, number>();
  const nets: NetPlan[] = [], plan = (from: NetEnd[], to: NetEnd): void => { nets.push({ ...net, ends: [...from, to] }); };
  const taker = new Map(takers.map((e) => [e.ref!.part, e])), roots: NetEnd[] = [], left = Math.min(0, tree.shift);
  for (let g = 0; g * size < n; g++) {
    const mine = machines.slice(g * size, (g + 1) * size), y0 = g * tall, top = y0 + t.h;
    mine.forEach((p, i) => { const low = both && i % 2 === 1, k = both ? i >> 1 : i, s = low ? u : t; parts.push({ ...p, x: k * pitch + (low ? tree.shift : 0) - left - s.dx, y: (low ? top + tree.depth : y0) - s.dy, rotation: s.rotation }); });
    for (const s of tree.stems) stems.set(`${mine[s.machine]!.id}|${s.port}`, s.length);
    for (const [port, row] of tree.lines) {
      const at = new Map<number, { key: string; a: number; b: number }>();
      mine.forEach((p, i) => { const low = both && i % 2 === 1, x = (both ? i >> 1 : i) * pitch + (low ? tree.shift + u.at[0]!.find((e) => e.port === port)!.pos : t.at[2]!.find((e) => e.port === port)!.pos), q = netAt(p, port), l = at.get(q); if (l) { l.a = Math.min(l.a, x); l.b = Math.max(l.b, x); } else at.set(q, { key: `${p.id}|${port}`, a: x, b: x }); });
      for (const l of at.values()) lanes.push({ key: l.key, x: l.a - left, y: top + row, length: l.b - l.a + 1, across: true });
    }
    const made = new Map(tree.joints.map((j) => { const q = piece(net, [j.into, ...j.out.map((o) => o.side)], j.x - left, top + j.row, catalog, name); parts.push(q.part); return [j, q] as const; }));
    const carries = (to: Joint | Leaf): number => ('machine' in to ? each : to.out.reduce((s, o) => s + carries(o.to), 0));
    for (const [j, q] of made) for (const o of j.out) {
      const amount = carries(o.to), from = q.end(o.side, 'in', amount);
      if (!('machine' in o.to)) { plan([from], made.get(o.to)!.end(o.to.into, 'out', amount)); if (o.to.row === j.row) bridges.set(from.key, Math.abs(o.to.x - j.x) - 1); continue; }
      plan([from], taker.get(mine[o.to.machine]!.id)!);
      if (o.side % 2 === 0) bridges.set(from.key, o.side ? tree.depth - 1 - j.row : j.row);
    }
    const root = made.get(tree.root!)!.end(tree.root!.into, 'out', each * size);
    roots.push(root);
    for (const l of tree.lanes) lanes.push({ key: made.get(l.to)!.end(l.to.into, 'out', 0).key, x: l.x - left, y: top + l.row, length: l.length, across: true });
  }
  const first = boundsOf(parts, catalog)!, middle = { x: Math.round(machines.reduce((s, p) => s + p.x, 0) / n), y: Math.round(machines.reduce((s, p) => s + p.y, 0) / n) }, dx = first.x, dy = first.y, h = first.height;
  const below = !both;
  const block: Cluster = {
    parts: parts.map((p) => ({ ...p, x: p.x - dx + middle.x - (first.width >> 1), y: p.y - dy + middle.y - (h >> 1) })), fixed: false,
    rows: { lanes: lanes.map((l) => ({ ...l, x: l.x - dx, y: l.y - dy })), stems, bridges, sides: [0, both ? 1 : tree.lines.size, below ? 1 : 0, 2] },
  };
  return { clusters: [block], nets, roots, cost: best.cost };
}

/** The same splitting between several aisles, with joints that stand on their own. Null unless all of them need the same, and there is a way. */
export function joinRoots(net: NetPlan, roots: readonly NetEnd[], near: { x: number; y: number }, catalog: Catalog, name: () => string): Pick<Split, 'clusters' | 'nets'> | null {
  const levels = factors(roots.length), clusters: Cluster[] = [], nets: NetPlan[] = [];
  if (!levels || roots.some((r) => Math.abs(r.amount - roots[0]!.amount) > 1e-6 * r.amount)) return null;
  let open = [...roots];
  for (const f of levels) {
    const next: NetEnd[] = [];
    for (let i = 0; i < open.length; i += f) {
      const group = open.slice(i, i + f), q = piece(net, f === 2 ? [3, 1, 2] : [3, 1, 0, 2], near.x + i, near.y, catalog, name), out = f === 2 ? [3, 1] : [3, 1, 0];
      group.forEach((e, k) => nets.push({ ...net, ends: [q.end(out[k]!, 'in', e.amount), e] }));
      next.push(q.end(2, 'out', group.reduce((s, e) => s + e.amount, 0)));
      clusters.push({ parts: [q.part], fixed: false });
    }
    open = next;
  }
  nets.push({ ...net, ends: [...net.ends.filter((e) => e.way === 'in'), open[0]!] });
  return { clusters, nets };
}
