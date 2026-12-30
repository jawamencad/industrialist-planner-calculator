import { boundsOf } from '../engine/edit';
import { partShape } from '../engine/geometry';
import type { LayoutSettings, PartDef, PlacedPart, Rotation } from '../engine/types';
import { groupOf } from './score';
import { shapesOf, softTouch, type Cluster, type NetEnd, type Netlist, type NetPlan } from './netlist';
import { CAPACITY } from './router';
import { factors, joinRoots, splitEvenly, type Split } from './split';
import { divide, standDivided, standFacing } from './valves';

type Catalog = ReadonlyMap<string, PartDef>;
/** A straight run of tiles that is meant for the network of one end. */
export interface Lane { key: string; x: number; y: number; length: number; across: boolean }
/** How a block of rows wants its pipes, seen from its top-left corner before it is turned. */
export interface Rows { lanes: Lane[]; /** Pipes that need room on each side, clockwise from the top. */ sides: number[]; /** Ends whose pipe first runs straight across this many shared pipes. */ stems: ReadonlyMap<string, number>; /** Ends that are fed from the tile in front of another end of the same machine. */ hops?: ReadonlyMap<string, Hop>; /** Valve ends that lead straight to their machine: how many tiles. */ bridges?: ReadonlyMap<string, number> }
export interface Hop { /** The end in front of which the pipe arrives. */ via: string; /** Whether that end has a pipe there too. */ dive: boolean }

/** How shared pipes are divided: not at all, with junctions where that is even and valves elsewhere, or with valves only. */
export type Even = false | 'junctions' | 'valves';
/** From how many equal machines of a step on they stand in rows. */
const FEW = 3;
const NONE: ReadonlyMap<string, PlacedPart> = new Map();
/** How many ways to stand a block are kept, and how much more ground than the smallest one they may take. */
const WAYS = 5, WASTE = 1.4;

/** One network for each product between the same steps, as far as one pipe can carry it. */
export function shareNets(list: Netlist): NetPlan[] {
  const step = new Map(list.clusters.flatMap((c) => c.parts.map((p) => [p.id, p.step ?? p.id] as const)));
  const steps = (n: NetPlan, way: NetEnd['way']) => [...new Set(n.ends.flatMap((e) => (e.ref && e.way === way ? [step.get(e.ref.part) ?? e.ref.part] : [])))].sort();
  const out: NetPlan[] = [], bins = new Map<string, { net: NetPlan; load: number }[]>();
  for (const n of list.nets) {
    const from = steps(n, 'in'), to = steps(n, 'out');
    // A loop from a machine to itself is shortest on its own. Mixed sources could mix temperatures.
    if (!n.known || !n.product || from.some((s) => to.includes(s))) { out.push(n); continue; }
    const load = n.ends.reduce((s, e) => s + (e.way === 'in' ? e.amount : 0), 0), key = JSON.stringify([n.product, n.width, n.type === 'Fluid' ? from : from.slice(0, 1), n.type === 'Fluid' ? to : to.slice(0, 1)]);
    const l = bins.get(key) ?? [], bin = l.find((b) => b.load + load <= CAPACITY[n.width] + 1e-6);
    bins.set(key, l);
    if (bin) { bin.net.ends.push(...n.ends); bin.load += load; } else { const net = { ...n, ends: [...n.ends] }; out.push(net); l.push({ net, load }); }
  }
  return out;
}

export interface Turned { w: number; h: number; dx: number; dy: number; rotation: Rotation; /** Ends in use on each side: how far along it, and which port. */ at: { port: string; pos: number }[][] }

/**
 * Stands equal machines of a step in rows. Null when there is nothing to stand in rows. With `even`, each
 * machine on a shared pipe gets a valve. Then it is null when there is nothing to divide. With `roomy`,
 * a tile stays free in front of the ends, so that quantum piping can use other ends.
 */
export function standInRows(list: Netlist, catalog: Catalog, settings: LayoutSettings, even: Even = false, roomy = false, swap = false): Netlist | null {
  const nets = shareNets(list), netOf = new Map(nets.flatMap((n, i) => n.ends.flatMap((e) => (e.ref ? [[e.key, i] as const] : [])))), used: ReadonlySet<string> = new Set(netOf.keys());
  const groups = new Map<string, Cluster[]>(), clusters: Cluster[] = [];
  for (const c of list.clusters) {
    const p = c.parts[0]!, def = catalog.get(p.partId)!, ports = def.ports.filter((q) => used.has(`${p.id}|${q.id}`)).map((q) => q.id);
    if (c.fixed || c.parts.length > 1 || groupOf(p, catalog, 'job') === null || !ports.length || nets.some((n) => n.width > 1 && n.ends.some((e) => e.ref?.part === p.id))) { clusters.push(c); continue; }
    const key = JSON.stringify([p.partId, p.step ?? '', ports]), g = groups.get(key);
    if (g) g.push(c); else groups.set(key, [c]);
  }
  let any = false;
  if (!even) {
    for (const g of groups.values()) {
      const block = g.length < FEW ? null : build(g, catalog, settings, netOf, used, NONE, roomy);
      if (block) { clusters.push(block); any = true; } else clusters.push(...g);
    }
    return any ? { ...list, clusters, nets } : null;
  }
  // The pipes pass the machines in the order in which they stand.
  const sorted = [...groups.values()].map((g) => inOrder(g, catalog, netOf, used)), order = new Map([...sorted.flat(), ...clusters].flatMap((c) => c.parts).map((p, i) => [p.id, i]));
  const names = new Set([...list.clusters.flatMap((c) => c.parts), ...list.kept.parts, ...list.poles].map((p) => p.id));
  // Where the numbers allow it, junctions and 4-way pipes split evenly without any valve.
  const spare = new Set<Cluster[]>(), gone = new Set<NetPlan>(), extra: NetPlan[] = [];
  let count = 0;
  const name = () => { while (names.has(`split${++count}`)); return `split${count}`; };
  const shares = new Map<NetPlan, { g: Cluster[]; plan: (aisles?: number) => ReturnType<typeof splitEvenly> }[]>();
  if (even === 'junctions') for (const g of sorted) {
    const p = g[0]!.parts[0]!, def = catalog.get(p.partId)!, ins = def.ports.filter((q) => q.type === 'product' && q.direction === 'input' && used.has(`${p.id}|${q.id}`));
    if (g.length < 2 || ins.length !== 1) continue;
    const machines = g.map((c) => c.parts[0]!), all = [...new Set(machines.map((m) => netOf.get(`${m.id}|${ins[0]!.id}`)!))], net = nets[all[0]!]!;
    if (all.length > 1 || net.ends.some((e) => e.way === 'in' && machines.some((m) => m.id === e.ref?.part))) continue;
    const l = shares.get(net) ?? [], four = turns(p, def, used);
    shares.set(net, l);
    l.push({ g, plan: (aisles) => splitEvenly(machines, four, net, ins[0]!.id, catalog, (m, port) => netOf.get(`${m.id}|${port}`)!, name, aisles) });
  }
  for (const [net, l] of shares) {
    const need = l.map(({ g }) => net.ends.reduce((s, e) => s + (e.way === 'out' && g.some((c) => c.parts[0]!.id === e.ref?.part) ? e.amount : 0), 0)), whole = net.ends.every((e) => e.way === 'in' || l.some(({ g }) => g.some((c) => c.parts[0]!.id === e.ref?.part)));
    // Aisles that all need the same, also those of different machines, hang on one trunk that splits evenly.
    let best: { cost: number; made: Split[] } | null = null;
    if (whole) for (let first = 1; first <= l[0]!.g.length; first++) {
      const counts = need.map((v) => (v / need[0]!) * first), sum = Math.round(counts.reduce((s, c) => s + c, 0));
      if (counts.some((c) => Math.abs(c - Math.round(c)) > 1e-6 || c < 0.5) || !factors(sum)) continue;
      const made = l.map(({ plan }, i) => plan(Math.round(counts[i]!)));
      if (!made.every((m) => m !== null)) continue;
      const cost = made.reduce((s, m) => s + m.cost, 0);
      if (!best || cost < best.cost) best = { cost, made };
    }
    const place = best?.made[0]!.clusters[0]!.parts[0], trunk = place ? joinRoots(net, best!.made.flatMap((m) => m.roots), { x: place.x, y: place.y - 4 }, catalog, name) : null;
    if (best && trunk) {
      gone.add(net);
      extra.push(...best.made.flatMap((m) => m.nets), ...trunk.nets); clusters.push(...best.made.flatMap((m) => m.clusters), ...trunk.clusters);
      for (const { g } of l) spare.add(g);
      continue;
    }
    // Otherwise each group splits evenly behind a valve of its own.
    let rest = net;
    for (const { g, plan } of l) {
      const made = plan(1);
      if (!made) continue;
      const ids = new Set(g.map((c) => c.parts[0]!.id));
      rest = { ...rest, ends: [...rest.ends.filter((e) => e.way === 'in' || !e.ref || !ids.has(e.ref.part)), ...made.roots] };
      order.set(made.roots[0]!.ref!.part, order.get(g[0]!.parts[0]!.id)!);
      extra.push(...made.nets); clusters.push(...made.clusters); spare.add(g);
    }
    if (rest !== net) nets[nets.indexOf(net)] = rest;
  }
  const { nets: divided, valves } = divide(nets.filter((n) => !gone.has(n)), order, catalog, names, swap), placed = new Set<string>();
  if (!valves.size && !spare.size) return null;
  for (const g of sorted) {
    if (spare.has(g)) continue;
    const own = g.some((c) => [...valves.keys()].some((k) => k.startsWith(`${c.parts[0]!.id}|`))), block = g.length < (own ? 2 : FEW) ? null : build(g, catalog, settings, netOf, used, own ? valves : NONE);
    if (!block) { clusters.push(...g); continue; }
    clusters.push(block);
    for (const p of block.parts) placed.add(p.id);
  }
  // Valves of machines that do not stand in a row start next to their machine.
  const at = new Map(clusters.flatMap((c) => c.parts.map((p) => [p.id, p] as const)));
  for (const [key, v] of valves) if (!placed.has(v.id)) { const p = at.get(key.slice(0, key.lastIndexOf('|')))!; clusters.push({ parts: [{ ...v, x: p.x, y: p.y }], fixed: false }); }
  return { ...list, clusters, nets: [...divided, ...extra] };
}

/** Machines whose networks belong together stand next to each other. */
function inOrder(group: Cluster[], catalog: Catalog, netOf: ReadonlyMap<string, number>, used: ReadonlySet<string>): Cluster[] {
  const first = group[0]!.parts[0]!, ports = catalog.get(first.partId)!.ports.filter((q) => used.has(`${first.id}|${q.id}`)).map((q) => q.id), netAt = (p: PlacedPart, port: string) => netOf.get(`${p.id}|${port}`)!;
  return [...group].sort((c, d) => { const a = c.parts[0]!, b = d.parts[0]!; for (const q of ports) { const e = netAt(a, q) - netAt(b, q); if (e) return e; } return a.y - b.y || a.x - b.x || (a.id < b.id ? -1 : 1); });
}

/** The machine in its four turns, with the ends in use on each side. */
export const turns = (first: PlacedPart, def: PartDef, used: ReadonlySet<string>): Turned[] => ([0, 1, 2, 3] as const).map((rotation): Turned => {
  const s = partShape(def, rotation), xs = s.tiles.map((t) => t.x), ys = s.tiles.map((t) => t.y), dx = Math.min(...xs), dy = Math.min(...ys), at: Turned['at'] = [[], [], [], []];
  for (const e of s.ends) if (used.has(`${first.id}|${e.port.id}`)) { const side = ['top', 'right', 'bottom', 'left'].indexOf(e.side); at[side]!.push({ port: e.port.id, pos: side % 2 ? e.tiles[0]!.y - dy : e.tiles[0]!.x - dx }); }
  return { w: Math.max(...xs) + 1 - dx, h: Math.max(...ys) + 1 - dy, dx, dy, rotation, at };
});

function build(group: Cluster[], catalog: Catalog, settings: LayoutSettings, netOf: ReadonlyMap<string, number>, used: ReadonlySet<string>, valves: ReadonlyMap<string, PlacedPart> = NONE, roomy = false): Cluster | null {
  const first = group[0]!.parts[0]!, def = catalog.get(first.partId)!;
  const turned = turns(first, def, used);
  const netAt = (p: PlacedPart, port: string) => netOf.get(`${p.id}|${port}`)!, machines = inOrder(group, catalog, netOf, used).map((c) => c.parts[0]!);
  const n = machines.length, middle = { x: Math.round(machines.reduce((s, p) => s + p.x, 0) / n), y: Math.round(machines.reduce((s, p) => s + p.y, 0) / n) };

  const ways: { area: number; cost: number; cluster: Cluster }[] = [];
  const add = (c: Cluster) => {
    const b = boundsOf(c.parts, catalog)!;
    // The room for pipes outside the block counts too.
    const [top, right, bottom, left] = c.rows!.sides.map((k) => (k ? k + 1 : 0)) as [number, number, number, number], w = b.width + left + right, h = b.height + top + bottom;
    ways.push({ area: w * h, cost: w * h * (1 + 0.3 * Math.log(w / h) ** 2), cluster: { ...c, parts: c.parts.map((p) => ({ ...p, x: p.x + middle.x - (b.width >> 1), y: p.y + middle.y - (b.height >> 1) })) } });
  };
  for (const t of turned) {
    // Ends look down, or down and up. Those at the sides need a gap to the next machine.
    if (!t.at[2]!.length) continue;
    const both = t.at[0]!.length > 0, beside = t.at[1]!.length + t.at[3]!.length;
    let pitch = t.w + (beside ? beside + 1 : 0), least = t.w;
    if (settings.clipping && !beside) {
      const one = shapesOf({ parts: [{ ...first, x: 0, y: 0, rotation: t.rotation }], fixed: false }, used, catalog)[0]!;
      const open = (p: number) => softTouch(one, 0, 0, one, p, 0, true) && !one.tips.some((e) => e.x >= p) && !one.tips.some((e) => e.x + p < one.w);
      while (pitch > 1 && open(pitch - 1)) pitch--;
      least = pitch;
      // With Extreme, an end may lie under the next machine, as a pipe can reach it from the tile in front of another end.
      if (settings.quantum === 'extreme') while (least > 1 && softTouch(one, 0, 0, one, least - 1, 0, true)) least--;
    }
    for (let rows = 1; rows <= n; rows++) {
      const per = Math.ceil(n / rows);
      if (rows > 1 && Math.ceil(n / (rows - 1)) === per) continue;
      if (valves.size) {
        // Some machines are too narrow for their valves, so they stand a bit apart.
        for (const wider of [0, 1, 2, 3]) { const c = standDivided(machines, t, per, catalog, valves, netAt, wider); if (c) { add(c); break; } }
        const facing = standFacing(machines, t, turned[(t.rotation + 2) % 4]!, def, per, catalog, valves, netAt, settings.quantum !== 'off', least);
        for (const c of facing) add(c);
        continue;
      }
      // The shared pipes lie right in front of the machines where that works.
      const tight = beside || roomy ? null : stand(machines, t, turned[(t.rotation + 2) % 4]!, both, pitch, rows, per, netAt, true), made = tight ?? stand(machines, t, turned[(t.rotation + 2) % 4]!, both, pitch, rows, per, netAt, false);
      if (made) add({ parts: made.parts, fixed: false, rows: made.rows });
    }
  }
  // Long and square blocks both have their place, so the optimizer gets a few to pick from.
  const least = Math.min(...ways.map((w) => w.area)), [main, ...others] = ways.filter((w) => w.area <= least * WASTE).sort((a, b) => a.cost - b.cost).slice(0, WAYS).map((w) => w.cluster);
  return main ? { ...main, others } : null;
}

/**
 * One way to stand them: `rows` rows of `per` machines, every second row turned around so that two
 * rows share the pipes between them. With `tight` there is no free tile between the ends and the
 * shared pipes, so each end leads straight across the pipes before its own.
 */
function stand(machines: PlacedPart[], down: Turned, up: Turned, both: boolean, pitch: number, rows: number, per: number, netAt: (p: PlacedPart, port: string) => number, tight: boolean): { parts: PlacedPart[]; w: number; h: number; rows: Rows } | null {
  const lines = Array.from({ length: rows }, (_, i) => machines.slice(i * per, (i + 1) * per)), parts: PlacedPart[] = [], lanes: Lane[] = [], sides = [0, 0, 0, 0], stems = new Map<string, number>();
  const shapeOf = (row: number) => (row % 2 ? up : down);
  interface Stub { x: number; net: number; key: string }
  const stubs = (row: number, side: 0 | 2, shift: number): Stub[] => (lines[row] ?? []).flatMap((p, i) => shapeOf(row).at[side]!.map((e) => ({ x: shift + i * pitch + e.pos, net: netAt(p, e.port), key: `${p.id}|${e.port}` })));
  /** Gives each network a lane. Those that do not pass each other share one. */
  const assign = (all: Stub[]) => {
    const spans = new Map<number, { a: number; b: number; key: string }>();
    for (const s of all) { const o = spans.get(s.net); if (o) { o.a = Math.min(o.a, s.x); o.b = Math.max(o.b, s.x); } else spans.set(s.net, { a: s.x, b: s.x, key: s.key }); }
    const ends: number[] = [], on: number[] = [], lane = new Map<number, number>();
    for (const [net, s] of [...spans].sort((p, q) => p[1].a - q[1].a)) { // Without free tiles a pipe can only leave at the ends of the row, so there is room for two in line.
      let k = ends.findIndex((e, i) => e + 1 < s.a && (!tight || on[i]! < 2)); if (k < 0) k = ends.length; ends[k] = s.b; on[k] = (on[k] ?? 0) + 1; lane.set(net, k); }
    return { spans, lane, count: ends.length };
  };
  let y = 0, shift = 0, wide = 0;
  for (let row = 0; row < rows; row++) {
    const t = shapeOf(row);
    lines[row]!.forEach((p, i) => parts.push({ ...p, x: shift + i * pitch - t.dx, y: y - t.dy, rotation: t.rotation }));
    wide = Math.max(wide, shift + (lines[row]!.length - 1) * pitch + t.w);
    y += t.h;
    // Between two rows there is an aisle, unless both show their backs there.
    const here = stubs(row, 2, shift), last = row === rows - 1;
    if (!here.length) { shift = 0; continue; }
    let next = 0;
    if (!last) {
      // A pipe from above and one from below must not need the same tiles.
      const fits = (s: number) => {
        const below = stubs(row + 1, 0, s), { lane } = assign([...here, ...below]);
        return here.every((a) => below.every((b) => a.x !== b.x || a.net === b.net || lane.get(a.net)! < lane.get(b.net)!));
      };
      while (next < pitch && !fits(next)) next++;
      if (next === pitch) return null;
    }
    const below = last ? [] : stubs(row + 1, 0, next), { spans, lane, count } = assign([...here, ...below]);
    // A single network may run right in front of the ends.
    const single = count === 1 && spans.size === 1, close = single || tight, top = y + (close ? 0 : 1);
    if (tight) { for (const s of here) stems.set(s.key, lane.get(s.net)!); for (const s of below) stems.set(s.key, count - 1 - lane.get(s.net)!); }
    for (const [net, s] of spans) lanes.push({ key: s.key, x: s.a, y: top + lane.get(net)!, length: s.b - s.a + 1, across: true });
    if (last) sides[2] = count; else y += close ? count : count + 2;
    shift = next;
  }
  if (both) {
    const all = stubs(0, 0, 0), { spans, lane, count } = assign(all), close = tight || (count === 1 && spans.size === 1);
    if (tight) for (const s of all) stems.set(s.key, lane.get(s.net)!);
    for (const [net, s] of spans) lanes.push({ key: s.key, x: s.a, y: -1 - (close ? 0 : 1) - lane.get(net)!, length: s.b - s.a + 1, across: true });
    sides[0] = count;
  }
  // The lanes leave at the ends of the rows.
  const inner = lanes.filter((l) => l.y >= 0 && l.y < y).length;
  sides[1] = sides[3] = inner ? 1 : 0;
  return { parts, w: wide, h: y, rows: { lanes, sides, stems } };
}

/** The same lanes after the block was turned clockwise. `h` is its height before that. */
export const turnRows = ({ lanes, sides, ...rest }: Rows, h: number): Rows => ({
  ...rest,
  sides: [sides[3]!, sides[0]!, sides[1]!, sides[2]!],
  lanes: lanes.map((l) => (l.across ? { ...l, x: h - 1 - l.y, y: l.x, across: false } : { ...l, x: h - l.y - l.length, y: l.x, across: true })),
});
