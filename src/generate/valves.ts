import type { PartDef, PlacedPart, ProductType, Rotation } from '../engine/types';
import type { Cluster, NetEnd, Netlist, NetPlan } from './netlist';
import type { Lane, Turned } from './rows';

type Catalog = ReadonlyMap<string, PartDef>;
/** Valves that the optimizer placed. Those that the user placed keep their own ids and are never removed. */
export const isEven = (id: string) => /^even\d+$/.test(id);
const PART: Record<ProductType, string> = { Item: 'pipe_item_3_valve_control', Fluid: 'pipe_fluid_3_valve_control' };

/** Takes the valves of an earlier run out again, so that each product has one shared pipe as before. */
export function removeValves(list: Netlist): Netlist {
  const gone = new Set(list.clusters.flatMap((c) => (!c.fixed && c.parts.length === 1 && isEven(c.parts[0]!.id) ? [c.parts[0]!.id] : [])));
  if (!gone.size) return list;
  const into = new Map<string, NetPlan>(), out: NetPlan[] = [], home = new Map<NetPlan, NetPlan>();
  const root = (n: NetPlan): NetPlan => { let r = n; while (home.has(r)) r = home.get(r)!; return r; };
  for (const n of list.nets) {
    const net = { ...n, ends: [...n.ends] };
    out.push(net);
    for (const e of n.ends) if (e.ref && gone.has(e.ref.part)) {
      const other = into.get(e.ref.part) && root(into.get(e.ref.part)!), own = root(net);
      if (other && other !== own) { other.ends.push(...own.ends); other.known &&= own.known; home.set(own, other); }
      into.set(e.ref.part, root(net));
    }
  }
  const nets = out.filter((n) => !home.has(n)).map((n) => ({ ...n, ends: n.ends.filter((e) => !e.ref || !gone.has(e.ref.part)) }));
  return { ...list, clusters: list.clusters.filter((c) => !gone.has(c.parts[0]!.id)), nets };
}

export interface Divided {
  nets: NetPlan[];
  /** The valve in front of each end that has one. */
  valves: ReadonlyMap<string, PlacedPart>;
}

/**
 * Puts a valve in front of each machine on a shared pipe. Each valve sends its machine exactly what
 * it needs and leads the rest on to the next one. The last machine gets what is left, without a valve.
 * `order` lists the machines as they stand along the pipe.
 */
export function divide(nets: NetPlan[], order: ReadonlyMap<string, number>, catalog: Catalog, taken: ReadonlySet<string>): Divided {
  const valves = new Map<string, PlacedPart>(), out: NetPlan[] = [];
  let count = 0;
  for (const n of nets) {
    const def = catalog.get(PART[n.type]), limit = def?.lanes?.side ?? 0, takers = n.ends.filter((e) => e.way === 'out' && e.ref), givers = new Set(n.ends.flatMap((e) => (e.way === 'in' && e.ref ? [e.ref.part] : [])));
    const total = n.ends.reduce((s, e) => s + (e.way === 'out' ? e.amount : 0), 0);
    if (!def || !n.known || n.width > 1 || takers.length < 2 || total > def.lanes!.main! + 1e-6 || takers.some((e) => e.amount <= 1e-6 || e.amount > limit + 1e-6 || givers.has(e.ref!.part))) { out.push(n); continue; }
    takers.sort((a, b) => order.get(a.ref!.part)! - order.get(b.ref!.part)! || (a.key < b.key ? -1 : 1));
    let feed = n.ends.filter((e) => e.way === 'in'), left = total;
    for (const e of takers.slice(0, -1)) {
      while (taken.has(`even${++count}`));
      const id = `even${count}`, end = (port: string, way: NetEnd['way'], amount: number): NetEnd => ({ key: `${id}|${port}`, ref: { part: id, port }, way, name: def.name, amount });
      valves.set(e.key, { id, partId: def.id, x: 0, y: 0, rotation: 0 });
      out.push({ ...n, ends: [...feed, end('in', 'out', left)] }, { ...n, ends: [end('side_a', 'in', e.amount), e] });
      left -= e.amount;
      feed = [end('out', 'in', left)];
    }
    out.push({ ...n, ends: [...feed, takers.at(-1)!, ...n.ends.filter((e) => e.way === 'out' && !e.ref)] });
  }
  return { nets: out, valves };
}

/** Where a machine end leaves its row, and the valve that feeds it. `pos` is the same for this end of every machine. */
interface Stub { x: number; pos: number; port: string; net: number; key: string; valve?: PlacedPart }
interface Aisle {
  depth: number;
  valves: { part: PlacedPart; x: number; row: number }[];
  lanes: { key: string; x: number; length: number; row: number }[];
  /** How far ends run straight across the pipes before their own. */
  stems: { key: string; length: number }[];
}

const orders = (l: number[]): number[][] => (l.length < 2 ? [l] : l.flatMap((x, i) => orders([...l.slice(0, i), ...l.slice(i + 1)]).map((r) => [x, ...r])));

/** The straight pipes along a row, as sets of networks that follow each other on one line. */
function linesOf(sorted: Stub[]): number[][] {
  const lines: { nets: number[]; ports: Set<string>; end: number }[] = [];
  for (const net of new Set(sorted.map((s) => s.net))) {
    const mine = sorted.filter((s) => s.net === net), from = mine[0]!.x, to = mine.at(-1)!.x, ports = new Set(mine.map((s) => s.port));
    // Two networks can only leave to both sides, so no more of them share a line.
    const line = lines.find((l) => l.end + 3 < from && l.nets.length < 2 && [...ports].some((p) => l.ports.has(p)));
    if (line) { line.nets.push(net); line.end = to; for (const p of ports) line.ports.add(p); } else lines.push({ nets: [net], ports, end: to });
  }
  return lines.map((l) => l.nets);
}

/**
 * Lays out the pipes along one side of a row: one straight pipe for each product, one next to the
 * other. Branches go straight up across the pipes before them. Where a valve would be in the way of
 * the next end, its branch goes up a bit aside and runs along the front of the machine. Every machine
 * gets the same pattern.
 */
function aisle(stubs: Stub[], pitch: number): Aisle | null {
  if (!stubs.length) return { depth: 0, valves: [], lanes: [], stems: [] };
  const sorted = [...stubs].sort((a, b) => a.x - b.x), lines = linesOf(sorted), withValves = stubs.some((s) => s.valve), mod = (v: number) => ((v % pitch) + pitch) % pitch;
  if (withValves && pitch < 4) return null;
  const ports = [...new Map(sorted.map((s) => [s.port, s.pos]))].map(([port, pos]) => { const mine = sorted.filter((s) => s.port === port); return { port, pos, valve: mine.some((s) => s.valve), lines: [...new Set(mine.map((s) => lines.findIndex((l) => l.includes(s.net))))] }; });
  const steps = Array.from({ length: 2 * pitch - 1 }, (_, k) => (k % 2 ? 1 : -1) * Math.ceil(k / 2));
  let best: { rows: number[]; at: Map<string, number>; cost: number } | null = null;
  // More than five products on one side do not occur. If they do, one order has to be enough.
  for (const order of lines.length > 5 ? [lines.map((_, i) => i)] : orders(lines.map((_, i) => i))) {
    const rows = lines.map((_, i) => order.indexOf(i)), at = new Map<string, number>();
    const place = (k: number, cost: number) => {
      if (best && cost >= best.cost) return;
      if (k === ports.length) { best = { rows, at: new Map(at), cost }; return; }
      const p = ports[k]!, deep = p.lines.map((l) => rows[l]!);
      for (const d of p.valve ? steps : [0]) {
        const c = p.pos + d, run = new Set(Array.from({ length: Math.abs(d) + 1 }, (_, i) => mod(Math.min(c, p.pos) + i)));
        const fits = ports.slice(0, k).every((q) => {
          const e = q.pos + at.get(q.port)!, theirs = q.lines.map((l) => rows[l]!), gap = Math.min(mod(c - e), mod(e - c));
          // In front of the machine they need tiles of their own.
          for (let i = Math.min(e, q.pos); i <= Math.max(e, q.pos); i++) if (run.has(mod(i))) return false;
          // A valve is three tiles long, with a tile for its pipe on each side. Pipes further out pass beyond that.
          if (p.valve && gap < 3 && Math.max(...theirs) >= Math.min(...deep)) return false;
          if (q.valve && gap < 3 && Math.max(...deep) >= Math.min(...theirs)) return false;
          return !(p.valve && q.valve && gap < 4 && theirs.some((r) => deep.includes(r)));
        });
        if (!fits) continue;
        at.set(p.port, d);
        place(k + 1, cost + Math.abs(d));
        at.delete(p.port);
      }
    };
    place(0, 0);
  }
  if (!best) return null;
  const { rows, at } = best as { rows: number[]; at: Map<string, number> }, first = withValves ? 1 : 0, out: Aisle = { depth: lines.length + first, valves: [], lanes: [], stems: [] };
  for (const [i, nets] of lines.entries()) {
    const row = rows[i]! + first;
    for (const net of nets) {
      const mine = sorted.filter((s) => s.net === net).map((s) => ({ ...s, up: s.x + at.get(s.port)! }));
      for (const s of mine) {
        if (s.valve) { out.valves.push({ part: s.valve, x: s.up - 1, row }); out.stems.push({ key: `${s.valve.id}|side_a`, length: row - 1 }); }
        else if (!withValves) out.stems.push({ key: s.key, length: row });
        if (s.up !== s.x) out.lanes.push({ key: s.key, x: Math.min(s.x, s.up), length: Math.abs(s.x - s.up) + 1, row: 0 });
      }
      if (!mine.some((s) => s.valve)) { const a = Math.min(...mine.map((s) => s.up)), b = Math.max(...mine.map((s) => s.up)); out.lanes.push({ key: mine[0]!.key, x: a, length: b - a + 1, row }); }
    }
  }
  return out;
}

/**
 * Rows of machines with their valves. The pipes run along every row in turn, there and back, so the
 * machines are fed in the order of `machines`, whatever the number of rows.
 */
export function standDivided(machines: PlacedPart[], t: Turned, per: number, catalog: Catalog, valves: ReadonlyMap<string, PlacedPart>, netAt: (p: PlacedPart, port: string) => number, wider = 0): Cluster | null {
  const beside = t.at[1]!.length + t.at[3]!.length, pitch = t.w + beside + wider, first = t.at[3]!.length, parts: PlacedPart[] = [], lanes: Lane[] = [], swap = new Map<string, string>(), stems = new Map<string, number>();
  let y = 0, most = 0;
  for (let row = 0; row * per < machines.length; row++) {
    const line = machines.slice(row * per, (row + 1) * per), back = row % 2 === 1, x = (i: number) => (back ? per - 1 - i : i) * pitch;
    const stubs = (side: 0 | 2) => line.flatMap((p, i): Stub[] => {
      const stub = (port: string, at: number): Stub => { const key = `${p.id}|${port}`, valve = valves.get(key); return { x: x(i) + at, pos: at, port, net: netAt(p, port), key, ...(valve ? { valve } : {}) }; };
      return [...t.at[side]!.map((e) => stub(e.port, e.pos)), ...(side === 2 ? [...t.at[1]!.map((e, k) => stub(e.port, t.w + k)), ...t.at[3]!.map((e, k) => stub(e.port, k - first))] : [])];
    });
    const above = aisle(stubs(0), pitch), below = aisle(stubs(2), pitch);
    if (!above || !below) return null;
    const top = y + above.depth, bottom = top + t.h;
    line.forEach((p, i) => parts.push({ ...p, x: x(i) - t.dx, y: top - t.dy, rotation: t.rotation }));
    for (const [a, place, side] of [[above, (r: number) => top - 1 - r, 'bottom'], [below, (r: number) => bottom + r, 'top']] as const) {
      for (const v of a.valves) {
        parts.push({ ...v.part, x: v.x, y: place(v.row), rotation: (back ? 2 : 0) as Rotation });
        // Its side end has to face the machine.
        if ((side === 'top') === back) swap.set(`${v.part.id}|side_a`, 'side_b');
      }
      for (const e of a.stems) stems.set(e.key, e.length);
      for (const l of a.lanes) lanes.push({ key: l.key, x: l.x, y: place(l.row), length: l.length, across: true });
    }
    most = Math.max(most, new Set([...stubs(0), ...stubs(2)].map((s) => s.net)).size);
    y = bottom + below.depth;
  }
  // Everything counts from the corner of the parts.
  const size = (p: PlacedPart) => { const d = catalog.get(p.partId)!; return p.rotation % 2 ? { w: d.size.y, h: d.size.x } : { w: d.size.x, h: d.size.y }; };
  const x0 = Math.min(...parts.map((p) => p.x)), y0 = Math.min(...parts.map((p) => p.y)), y1 = Math.max(...parts.map((p) => p.y + size(p).h));
  const outside = (test: (l: Lane) => boolean) => new Set(lanes.filter(test).map((l) => l.y)).size, room = Math.min(3, most);
  return {
    parts: parts.map((p) => ({ ...p, x: p.x - x0, y: p.y - y0 })), fixed: false, swap,
    rows: { lanes: lanes.map((l) => ({ ...l, x: l.x - x0, y: l.y - y0 })), stems, sides: [outside((l) => l.y < y0), room, outside((l) => l.y >= y1), room] },
  };
}
