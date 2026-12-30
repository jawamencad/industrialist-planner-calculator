import type { PartDef, PlacedPart, ProductType, Rotation } from '../engine/types';
import type { Cluster, NetEnd, Netlist, NetPlan } from './netlist';
import type { Hop, Lane, Turned } from './rows';
import { RULES } from '../engine/rules';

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
 * Straight on, a valve carries less than to its side. When the first one would have to send on too
 * much, another valve in front divides the machines into two such rows. With `swap`, none is needed:
 * those valves get their outputs swapped afterwards, so the rest takes the bypass.
 * `order` lists the machines as they stand along the pipe.
 */
export function divide(nets: NetPlan[], order: ReadonlyMap<string, number>, catalog: Catalog, taken: ReadonlySet<string>, swap = false): Divided {
  const valves = new Map<string, PlacedPart>(), out: NetPlan[] = [];
  let count = 0;
  for (const n of nets) {
    const def = catalog.get(PART[n.type]), side = def?.lanes?.side ?? 0, straight = def?.lanes?.straight ?? 0, takers = n.ends.filter((e) => e.way === 'out' && e.ref), givers = new Set(n.ends.flatMap((e) => (e.way === 'in' && e.ref ? [e.ref.part] : [])));
    const total = n.ends.reduce((s, e) => s + (e.way === 'out' ? e.amount : 0), 0);
    if (!def || !n.known || n.width > 1 || takers.length < 2 || total > def.lanes!.main! + 1e-6 || takers.some((e) => e.amount <= 1e-6 || e.amount > side + 1e-6 || givers.has(e.ref!.part))) { out.push(n); continue; }
    takers.sort((a, b) => order.get(a.ref!.part)! - order.get(b.ref!.part)! || (a.key < b.key ? -1 : 1));
    const valve = (key: string) => {
      while (taken.has(`even${++count}`));
      const id = `even${count}`;
      valves.set(key, { id, partId: def.id, x: 0, y: 0, rotation: 0 });
      return (port: string, way: NetEnd['way'], amount: number): NetEnd => ({ key: `${id}|${port}`, ref: { part: id, port }, way, name: def.name, amount });
    };
    const chain = (feed: NetEnd[], own: NetEnd[], left: number, rest: NetEnd[]) => {
      for (const e of own.slice(0, -1)) {
        const end = valve(e.key);
        out.push({ ...n, ends: [...feed, end('in', 'out', left)] }, { ...n, ends: [end('side_a', 'in', e.amount), e] });
        left -= e.amount;
        feed = [end('out', 'in', left)];
      }
      out.push({ ...n, ends: [...feed, ...own.slice(-1), ...rest] });
    };
    const feed = n.ends.filter((e) => e.way === 'in'), rest = n.ends.filter((e) => e.way === 'out' && !e.ref);
    // As many machines as fit go straight on, the others to the side. The first of those did not fit,
    // so what is left after it does.
    let first = 0, sum = 0;
    if (!swap && total - takers[0]!.amount > straight + 1e-6) while (first < takers.length && sum + takers[first]!.amount <= straight + 1e-6) sum += takers[first++]!.amount;
    if (!first) { chain(feed, takers, total, rest); continue; }
    const next = (takers[first] ?? takers[0]!).ref!, end = valve(`${next.part}|front ${next.port}`);
    out.push({ ...n, ends: [...feed, end('in', 'out', total)] });
    chain([end('out', 'in', sum)], takers.slice(0, first), sum, []);
    chain([end('side_a', 'in', total - sum)], takers.slice(first), total - sum, rest);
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

/** How one end of every machine of a row reaches its line: the row of the line, and the column in which its branch runs. */
interface Branch { port: string; row: number; column: number; valve: boolean; /** The end in front of which it arrives, when that is not its own. */ via?: string; dive?: boolean; run?: boolean }
interface Pattern { depth: number; down: Branch[]; up: Branch[]; shift: number }
/** An end of the machine as seen from the aisle. */
interface Face { port: string; pos: number; valve: boolean; input: boolean }

/** Patterns found before, as many blocks ask for the same one. */
const known = new Map<string, Pattern | null>();
function pattern(down: Face[], up: Face[], pitch: number, quantum: boolean): Pattern | null {
  const key = JSON.stringify([down, up, pitch, quantum]);
  let found = known.get(key);
  if (found === undefined) known.set(key, (found = findPattern(down, up, pitch, quantum)));
  return found;
}
/** How many steps the search for a pattern may take for each depth, and how far a branch may step aside. */
const STEPS = 60_000, ASIDE = 4;
/**
 * Finds the narrowest aisle between machines that look down and machines that look up, which share one
 * line for each product. Everything repeats every `pitch` tiles. With quantum piping, a branch may
 * arrive in front of another end of its machine: an intersection there serves both. Without it, a free
 * row in front of the machines lets a branch step aside.
 */
export function findPattern(down: Face[], up: Face[], pitch: number, quantum: boolean): Pattern | null {
  const ports = [...new Set([...down, ...up].map((f) => f.port))], mod = (v: number) => ((v % pitch) + pitch) % pitch;
  if (ports.length > 5) return null;
  for (let spare = 0; spare <= (up.length ? 2 : 1); spare++) for (const above of up.length ? [0, 1] : [spare]) {
    const below = spare - above, depth = ports.length + spare;
    if (below < 0 || below > 1) continue;
    let best: (Pattern & { cost: number }) | null = null, steps = 0;
    for (const order of orders(ports.map((_, i) => i))) {
      const rowOf = new Map(order.map((i, k) => [ports[i]!, k + above])), first = above, last = above + ports.length - 1;
      for (const shift of up.length ? Array.from({ length: 2 * pitch - 1 }, (_, k) => k - pitch + 1) : [0]) {
        // What stands on each tile: a branch or valve of its own (-1), a tile beside a valve (-2), or the joint of a line (its row + 1).
        const cells = new Int8Array(depth * pitch), all = [...down.map((f) => ({ f, low: false })), ...up.map((f) => ({ f, low: true }))];
        // Joints without a valve first, as the others may arrive in front of them.
        all.sort((a, b) => Number(a.f.valve) - Number(b.f.valve));
        const made: { b: Branch; low: boolean }[] = [];
        const put = (k: number, cost: number) => {
          if ((best && cost >= best.cost) || ++steps > STEPS) return;
          if (k === all.length) { best = { depth, down: made.filter((m) => !m.low).map((m) => m.b), up: made.filter((m) => m.low).map((m) => m.b), shift, cost }; return; }
          const { f, low } = all[k]!, row = rowOf.get(f.port)!, own = (low ? shift : 0) + f.pos, near = low ? last : first, edge = low ? depth - 1 : 0, spareHere = low ? below : above;
          const ways: { column: number; via?: string; dive?: boolean; run?: boolean; cost: number }[] = [{ column: own, cost: 0 }];
          if (quantum && f.input) for (const q of (low ? up : down)) if (q !== f && Math.hypot(q.pos - f.pos, 1) <= RULES.simpleQuantumDistance.value) {
            // The end there needs its joint right in front of the machine.
            if (q.valve || spareHere || rowOf.get(q.port) !== near || !made.some((m) => m.low === low && m.b.port === q.port && !m.b.via)) continue;
            ways.push({ column: (low ? shift : 0) + q.pos, via: q.port, dive: true, cost: 1 });
          }
          if (spareHere) for (let d = 1; d <= Math.min(ASIDE, pitch - 1); d++) ways.push({ column: own - d, run: true, cost: d }, { column: own + d, run: true, cost: d });
          for (const w of ways) {
            const c = w.column, span = low ? depth - 1 - row : row;
            // A valve needs a pipe between itself and the machine.
            if (f.valve && span < 1) continue;
            // Along a line, machines above and below take turns, as the valves follow each other in that order.
            if (f.valve) { const other = made.find((m) => m.b.port === f.port && m.low !== low); if (other) { const ahead = low ? c - other.b.column : other.b.column - c; if (ahead < 4 || ahead > pitch - 4) continue; } }
            const marks: [number, number][] = [];
            const mark = (r: number, x: number, v: number, okay: (was: number) => boolean) => { const i = r * pitch + mod(x), was = cells[i]!; if (was !== 0 && !okay(was)) return false; marks.push([i, was]); if (was === 0 || v !== -2) cells[i] = v; return true; };
            let fits = true;
            if (f.valve) { for (let x = c - 1; x <= c + 1 && fits; x++) fits = mark(row, x, -1, () => false); for (const x of [c - 2, c + 2]) fits &&= mark(row, x, -2, (was) => was === -2); } else fits = mark(row, c, row + 1, (was) => was === row + 1);
            for (let s = 1; s <= span && fits; s++) { const r = low ? row + s : row - s; fits = r === edge && w.run ? true : r === edge && w.dive ? mark(r, c, -1, (was) => was === r + 1) : mark(r, c, -1, () => false); }
            if (w.run) for (let x = Math.min(c, own); x <= Math.max(c, own) && fits; x++) fits = mark(edge, x, -1, () => false);
            if (fits) { made.push({ low, b: { port: f.port, row, column: c, valve: f.valve, ...(w.via ? { via: w.via, dive: !!w.dive } : {}), ...(w.run ? { run: true } : {}) } }); put(k + 1, cost + w.cost + 0.1 * span); made.pop(); }
            for (const [i, was] of marks.reverse()) cells[i] = was;
          }
        };
        put(0, 0.01 * Math.abs(shift));
      }
    }
    if (best) return best;
  }
  return null;
}

/**
 * Rows of machines whose ends are all on one side, with the shared pipes and their valves in narrow
 * aisles: with machines on one side of each aisle, and with machines on both sides. The aisles are
 * passed in turn, there and back, and every second one is turned around.
 */
export function standFacing(machines: PlacedPart[], t: Turned, u: Turned, def: PartDef, per: number, catalog: Catalog, valves: ReadonlyMap<string, PlacedPart>, netAt: (p: PlacedPart, port: string) => number, quantum: boolean, least: number): Cluster[] {
  if (t.at[0]!.length || t.at[1]!.length || t.at[3]!.length) return [];
  const has = new Set(machines.flatMap((p) => t.at[2]!.filter((e) => valves.has(`${p.id}|${e.port}`)).map((e) => e.port))), out: Cluster[] = [];
  const input = (port: string) => { const q = def.ports.find((x) => x.id === port); return q?.type === 'product' && q.direction === 'input'; };
  const faces = (x: Turned, side: 0 | 2) => x.at[side]!.map((e): Face => ({ port: e.port, pos: e.pos, valve: has.has(e.port), input: input(e.port) }));
  for (const both of [false, true]) for (let pitch = least; pitch <= t.w + 2; pitch++) {
    const size = both ? 2 * per : per, found = pattern(faces(t, 2), both ? faces(u, 0) : [], pitch, quantum);
    if (!found || (both && machines.length < 3)) continue;
    const made = facing(machines, t, u, size, both, pitch, found, catalog, valves, netAt);
    if (made) out.push(made);
    break;
  }
  return out;
}

function facing(machines: PlacedPart[], t: Turned, u: Turned, size: number, both: boolean, pitch: number, { depth, down, up, shift }: Pattern, catalog: Catalog, valves: ReadonlyMap<string, PlacedPart>, netAt: (p: PlacedPart, port: string) => number): Cluster | null {
  const parts: PlacedPart[] = [], lanes: Lane[] = [], swap = new Map<string, string>(), stems = new Map<string, number>(), hops = new Map<string, Hop>(), bridges = new Map<string, number>();
  const tall = t.h + depth + (both ? u.h : 0), aisles = Math.ceil(machines.length / size);
  let most = 0;
  // All aisles are as wide as a full one, so that they line up when they are turned around.
  const full = Math.ceil(Math.min(size, machines.length) / (both ? 2 : 1)), left = Math.min(0, both ? shift : 0), wide = Math.max((full - 1) * pitch + t.w, both ? (full - 1) * pitch + shift + u.w : 0) - left;
  for (let a = 0; a < aisles; a++) {
    const turned = a % 2 === 1, y0 = a * tall;
    /** Puts a rectangle of the aisle where it belongs, turned around in every second one. */
    const at = (x: number, y: number, w: number, h: number) => (turned ? { x: wide - (x - left) - w, y: y0 + tall - y - h } : { x: x - left, y: y0 + y });
    const lines = new Map<string, Map<number, { key: string; a: number; b: number }>>();
    for (const [i, p] of machines.slice(a * size, (a + 1) * size).entries()) {
      const low = both && i % 2 === 1, k = both ? i >> 1 : i, x = k * pitch + (low ? shift : 0), shape = low ? u : t, box = at(x, low ? t.h + depth : 0, shape.w, shape.h), final = low === turned ? t : u;
      parts.push({ ...p, x: box.x - final.dx, y: box.y - final.dy, rotation: final.rotation });
      for (const b of low ? up : down) {
        const key = `${p.id}|${b.port}`, valve = valves.get(key), c = k * pitch + b.column, span = low ? depth - 1 - b.row : b.row, net = netAt(p, b.port);
        const all = lines.get(b.port) ?? new Map<number, { key: string; a: number; b: number }>(), line = all.get(net);
        lines.set(b.port, all);
        if (line) { line.a = Math.min(line.a, c); line.b = Math.max(line.b, c); } else all.set(net, { key, a: c, b: c });
        // The valves pass things on from left to right, so a second network could not get in between.
        if (all.size > (valves.size && b.valve ? 1 : 2)) return null;
        const own = (low ? shift : 0) + k * pitch + shape.at[low ? 0 : 2]!.find((e) => e.port === b.port)!.pos;
        if (b.run) { const r = at(Math.min(own, c), t.h + (low ? depth - 1 : 0), Math.abs(own - c) + 1, 1); lanes.push({ key, x: r.x, y: r.y, length: Math.abs(own - c) + 1, across: true }); }
        if (b.via) hops.set(key, { via: b.via, dive: !!b.dive });
        if (valve) {
          const v = at(c - 1, t.h + b.row, 3, 1), end = `${valve.id}|side_a`;
          parts.push({ ...valve, x: v.x, y: v.y, rotation: (turned ? 2 : 0) as Rotation });
          if (low) swap.set(end, 'side_b');
          if (b.run) stems.set(end, span - 1); else bridges.set(end, span);
        } else if (!b.run) stems.set(key, span);
      }
    }
    for (const [port, all] of lines) {
      const branch = [...down, ...up].find((b) => b.port === port)!;
      if (branch.valve) continue;
      for (const l of all.values()) { const r = at(l.a, t.h + branch.row, l.b - l.a + 1, 1); lanes.push({ key: l.key, x: r.x, y: r.y, length: l.b - l.a + 1, across: true }); }
    }
    most = Math.max(most, lines.size);
  }
  const boxes = parts.map((p) => ({ p, d: catalog.get(p.partId)! })), x0 = Math.min(...parts.map((p) => p.x)), y0 = Math.min(...parts.map((p) => p.y)), y1 = Math.max(...boxes.map(({ p, d }) => p.y + (p.rotation % 2 ? d.size.x : d.size.y)));
  const outside = (test: (l: Lane) => boolean) => new Set(lanes.filter(test).map((l) => l.y)).size, room = Math.min(3, most);
  return {
    parts: parts.map((p) => ({ ...p, x: p.x - x0, y: p.y - y0 })), fixed: false, swap,
    rows: { lanes: lanes.map((l) => ({ ...l, x: l.x - x0, y: l.y - y0 })), stems, hops, bridges, sides: [outside((l) => l.y < y0), room, outside((l) => l.y >= y1), room] },
  };
}
