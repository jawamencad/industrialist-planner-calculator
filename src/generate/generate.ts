import { partShape } from '../engine/geometry';
import type { Layout, LayoutSettings, PartDef, PlacedPart, PortRef, Report } from '../engine/types';
import { buildPipes, SIDES, tilesOf } from './pipes';
import { place, type Group, type Placement } from './place';
import { buildFarm, farmSpacing, unfold, type Assembled, type Farm } from './farm';
import { buildTurbine } from './turbine';
import { chooseEnds, type Plan, type PlanEnd, type PlanStep } from './plan';
import { demandsOf, NO_ROOM, powerUp, type Demand } from './power';
import { CAPACITY, Router, type Dir, type Net, type Terminal } from './router';

type Catalog = ReadonlyMap<string, PartDef>;
export interface Options {
  settings: LayoutSettings;
}

/** One pipe end of one machine, and which part of the total flow it carries. */
interface Unit { group: string; index: number; port: string; from: number; to: number }
interface Side { units: Unit[]; width: 1 | 2; at: number }
interface Draft { group: string; index: number; port: string }
interface Link { a: Draft; b: Draft; amount: number; width: 1 | 2; end: PlanEnd; name: string }

const CONVERTER = 'pipe_large_4_converter';
const EPS = 1e-6;
const names = (n: number, machine: string) => (n > 1 ? `${n}x ${machine}` : machine);

const units = (group: string, count: number, ports: string[], total: number): Unit[] => {
  const each = total / (count * ports.length);
  return Array.from({ length: count * ports.length }, (_, i) => ({ group, index: Math.floor(i / ports.length), port: ports[i % ports.length]!, from: i * each, to: (i + 1) * each }));
};

/** Turns the line into groups of machines and links between single pipe ends. */
function prepare(plan: Plan, catalog: Catalog, farms: Map<string, Farm>, built: Map<string, Assembled>) {
  const report: Report[] = [], reported: { message: string; group: string }[] = [];
  const groups = new Map<string, Group>(), steps = new Map(plan.steps.map((s) => [s.id, s]));
  const sides = new Map<string, Side>(), links: Link[] = [];
  const say = (step: PlanStep, why: string) => reported.push({ message: `${names(step.count, step.machine)}: ${why}.`, group: step.id });
  const layer = layers(plan);
  for (const s of plan.steps) {
    const farm = farms.get(s.id), def = built.get(s.id)?.def ?? catalog.get(s.machineId);
    if (!def || def.dataStatus === 'incomplete') { report.push({ message: `${names(s.count, s.machine)} not placed: ${def ? 'the pipe ends of this machine are not mapped yet' : 'it is built from modules, so place it by hand'}. What it needs and makes is led to the edge.`, parts: [] }); continue; }
    const inputs: string[] = [], outputs: string[] = [];
    if (farm) {
      let from = 0;
      const total = s.outputs[0]!.rate, each = farm.logs.length;
      sides.set(`${s.id}/inputs/0`, { units: units(s.id, s.count, [farm.water], s.inputs[0]!.rate), width: 1, at: 0 });
      sides.set(`${s.id}/outputs/0`, { units: Array.from({ length: s.count * each }, (_, i) => { const l = farm.logs[i % each]!, u = { group: s.id, index: Math.floor(i / each), port: l.port, from, to: from + (total * l.share) / s.count }; from = u.to; return u; }), width: 1, at: 0 });
      groups.set(s.id, { key: s.id, def, count: s.count, layer: layer.get(s.id)!, inputs: [farm.water], outputs: farm.logs.map((l) => l.port), docks: [] });
      continue;
    }
    for (const way of ['inputs', 'outputs'] as const) {
      const lost = s[way].some((e) => e.ends?.length && !e.ends.some((id) => def.ports.some((p) => p.id === id)));
      chooseEnds(s, def, way).forEach(({ ports, why }, i) => {
        if (ports) {
          (way === 'inputs' ? inputs : outputs).push(...ports.map((p) => p.id));
          sides.set(`${s.id}/${way}/${i}`, { units: units(s.id, s.count, ports.map((p) => p.id), s[way][i]!.rate), width: ports[0]!.width >= 2 ? 2 : 1, at: 0 });
        } else if (why) say(s, lost ? `${s[way][i]!.name} uses another part of this machine, so connect it by hand` : why);
      });
    }
    // More HV than one node of a pole takes needs batteries, which are 15 tiles wide.
    const hv = catalog.get('pole_hv')?.pole?.nodeCapacity ?? Infinity;
    groups.set(s.id, { key: s.id, def, count: s.count, layer: layer.get(s.id)!, inputs, outputs, docks: [], ...(s.count > 1 && -s.hv > hv ? { below: 16 } : {}) });
  }

  /** Overlays the next `amount` of two sides, so each unit gets its share from its neighbours in order. */
  const overlay = (a: Side, b: Side, amount: number, end: PlanEnd, name: string) => {
    let done = 0, i = a.units.findIndex((u) => u.to > a.at + EPS), j = b.units.findIndex((u) => u.to > b.at + EPS);
    while (done < amount - EPS && i >= 0 && j >= 0 && i < a.units.length && j < b.units.length) {
      const u = a.units[i]!, v = b.units[j]!, part = Math.min(u.to - a.at, v.to - b.at, amount - done);
      if (part > EPS) links.push({ a: u, b: v, amount: part, width: a.width, end, name });
      a.at += part; b.at += part; done += part;
      if (u.to - a.at <= EPS) i++;
      if (v.to - b.at <= EPS) j++;
    }
  };
  /** A side at the edge of the layout. Each of its places carries at most one pipe. */
  let edges = 0;
  const edge = (amount: number, width: 1 | 2): Side => { const n = Math.max(1, Math.ceil(amount / CAPACITY[width] - 1e-9)), key = `edge${edges++}`; return { units: Array.from({ length: n }, (_, i) => ({ group: key, index: i, port: '-', from: (i * amount) / n, to: ((i + 1) * amount) / n })), width, at: 0 }; };

  let converters = 0;
  const docked = new Map<string, Group>();
  // Large and small pipes cannot cross. So where a large end only deals with small ones, the
  // converter stands right in front of it.
  for (const [key, side] of [...sides]) {
    const [id, way, i] = key.split('/') as [string, 'inputs' | 'outputs', string], each = side.units[0]!.to;
    if (side.width === 1 || each > 2 * CAPACITY[1] + EPS) continue;
    const others = plan.flows.filter((f) => f.rate > EPS && (way === 'inputs' ? f.to === id && f.input === +i : f.from === id && f.output === +i)).flatMap((f) => sides.get(way === 'inputs' ? `${f.from}/outputs/${f.output}` : `${f.to}/inputs/${f.input}`) ?? []);
    if (!others.length || others.some((o) => o.width === 2 && !docked.has([...sides].find(([, v]) => v === o)?.[0] ?? ''))) continue;
    const def = catalog.get(CONVERTER)!, name = `convert${converters++}`, count = side.units.length, end = steps.get(id)![way][+i]!;
    const ports = [...new Set(side.units.map((u) => u.port))], small = each > CAPACITY[1] + EPS ? ['small_a', 'small_b'] : ['small_a'];
    const group: Group = { key: name, def, count, layer: layer.get(id)!, inputs: way === 'inputs' ? small : ['large'], outputs: way === 'inputs' ? ['large'] : small, docks: [] };
    docked.set(key, group);
    ports.forEach((port, nth) => groups.get(id)!.docks.push({ key: name, def, port, nth, of: ports.length }));
    const total = side.units.at(-1)!.to, large: Side = { units: units(name, count, ['large'], total), width: 2, at: 0 };
    if (way === 'inputs') overlay(large, side, total, end, end.name); else overlay(side, large, total, end, end.name);
    sides.set(key, { units: units(name, count, small, total), width: 1, at: 0 });
  }
  for (const f of plan.flows) {
    if (!(f.rate > EPS)) continue;
    const from = steps.get(f.from), to = steps.get(f.to);
    const a = sides.get(`${f.from}/outputs/${f.output}`), b = sides.get(`${f.to}/inputs/${f.input}`);
    const out = from?.outputs[f.output], into = to?.inputs[f.input];
    if (!out || !into) continue;
    if (a && b && a.width === b.width) overlay(a, b, f.rate, out, out.name);
    else if (a && b) {
      const def = catalog.get(CONVERTER)!, key = `convert${converters++}`, count = Math.ceil(f.rate / (2 * CAPACITY[1]) - 1e-9), small: Side = { units: units(key, count, ['small_a', 'small_b'], f.rate), width: 1, at: 0 }, large: Side = { units: units(key, count, ['large'], f.rate), width: 2, at: 0 };
      groups.set(key, { key, def, count, layer: 0, near: a.width === 1 ? { key: f.to, after: false } : { key: f.from, after: true }, inputs: a.width === 1 ? ['small_a', 'small_b'] : ['large'], outputs: a.width === 1 ? ['large'] : ['small_a', 'small_b'], docks: [] });
      overlay(a, a.width === 1 ? small : large, f.rate, out, out.name);
      overlay(a.width === 1 ? large : small, b, f.rate, out, out.name);
    } else if (a) overlay(a, edge(f.rate, a.width), f.rate, out, `${out.name} for ${to!.machine}`);
    else if (b) overlay(edge(f.rate, b.width), b, f.rate, out, `${out.name} from ${from!.machine}`);
  }
  // Whatever is left comes from outside, or goes there. Tiny rests are rounding.
  for (const s of plan.steps) {
    s.inputs.forEach((e, i) => { const side = sides.get(`${s.id}/inputs/${i}`), rest = side ? e.rate - side.at : 0; if (side && rest > 5e-4 * e.rate) overlay(edge(rest, side.width), side, rest, e, e.name); });
    s.outputs.forEach((e, i) => { const side = sides.get(`${s.id}/outputs/${i}`), rest = side ? e.rate - side.at : 0; if (side && (!e.voidable || farms.has(s.id)) && rest > 5e-4 * e.rate) overlay(side, edge(rest, side.width), rest, e, e.name); });
  }
  return { groups: [...groups.values()], docked: [...docked.values()], links, report, reported, steps };
}

/** How many steps come before each one. Loops are cut where they close. */
function layers(plan: Plan): Map<string, number> {
  const next = new Map<string, string[]>(plan.steps.map((s) => [s.id, []]));
  const fed = new Set<string>();
  for (const f of plan.flows) if (next.has(f.from) && next.has(f.to) && f.from !== f.to) { next.get(f.from)!.push(f.to); fed.add(f.to); }
  const state = new Map<string, 1 | 2>(), order: string[] = [], forward = new Map<string, string[]>();
  const visit = (id: string) => {
    state.set(id, 1);
    const ways: string[] = [];
    for (const n of next.get(id)!) { if (state.get(n) === 1) continue; ways.push(n); if (!state.has(n)) visit(n); }
    forward.set(id, ways); state.set(id, 2); order.push(id);
  };
  for (const s of [...plan.steps].sort((a, b) => Number(fed.has(a.id)) - Number(fed.has(b.id)))) if (!state.has(s.id)) visit(s.id);
  const layer = new Map(plan.steps.map((s) => [s.id, 0]));
  for (const id of order.reverse()) for (const n of forward.get(id)!) layer.set(n, Math.max(layer.get(n)!, layer.get(id)! + 1));
  // A step with nothing before it stands next to the first one it feeds.
  for (const s of plan.steps) if (!fed.has(s.id) && forward.get(s.id)!.length) layer.set(s.id, Math.min(...forward.get(s.id)!.map((n) => layer.get(n)!)) - 1);
  return layer;
}

/** The free block in front of a pipe end. */
export function frontOf(part: PlacedPart, def: PartDef, port: string): { block: { x: number; y: number }; side: Dir; width: 1 | 2 } {
  const end = partShape(def, part.rotation).ends.find((e) => e.port.id === port)!, width = end.port.width >= 2 ? 2 : 1;
  const x = part.x + Math.min(...end.tiles.map((t) => t.x)), y = part.y + Math.min(...end.tiles.map((t) => t.y));
  const block = { top: { x, y: y - width }, right: { x: x + 1, y }, bottom: { x, y: y + 1 }, left: { x: x - width, y } }[end.side];
  return { block, side: ((SIDES.indexOf(end.side) + 2) % 4) as Dir, width };
}

/** Ends that are linked to each other share one network of pipes. */
function netsOf(links: Link[], parts: Map<string, PlacedPart[]>, catalog: Catalog): Net[] {
  const keyOf = (d: Draft) => JSON.stringify([d.group, d.index, d.port]);
  const parent = new Map<string, string>();
  const root = (k: string): string => { const p = parent.get(k) ?? k; if (p === k) return k; const r = root(p); parent.set(k, r); return r; };
  for (const l of links) { const a = root(keyOf(l.a)), b = root(keyOf(l.b)); if (a !== b) parent.set(b, a); }
  const nets = new Map<string, Net>();
  for (const l of links) {
    const r = root(keyOf(l.a));
    let net = nets.get(r);
    if (!net) nets.set(r, (net = { id: nets.size + 1, width: l.width, type: l.end.type, product: l.end.product, terminals: new Map(), edges: [] }));
    for (const [d, way] of [[l.a, 'in'], [l.b, 'out']] as const) {
      const key = keyOf(d);
      if (net.terminals.has(key)) continue;
      const part = parts.get(d.group)?.[d.index];
      const t: Terminal = part ? { key, ...frontOf(part, catalog.get(part.partId)!, d.port), ref: { part: part.id, port: d.port }, way, name: l.name } : { key, side: way === 'in' ? 3 : 1, way, name: l.name };
      net.terminals.set(key, t);
    }
    const a = keyOf(l.a), b = keyOf(l.b), old = net.edges.find((e) => e.from === a && e.to === b);
    if (old) old.amount += l.amount; else net.edges.push({ from: a, to: b, amount: l.amount });
  }
  return [...nets.values()];
}

/** Builds a whole layout from a line. The same line always gives the same layout. */
export function generate(plan: Plan, known: Catalog, options: Options): Layout {
  // A tree farm is laid out first, and then counts as one large machine.
  const farms = new Map<string, Farm>(), real = new Map<string, { farm: Assembled; parts: PlacedPart[] }>();
  for (const s of plan.steps) { const farm = s.farm && s.inputs.length === 1 && s.outputs.length === 1 && buildFarm(s.farm, known, s.id); if (farm) farms.set(s.id, farm); }
  const apart = Math.ceil(Math.max(0, ...[...farms.values()].map((f) => 2 * farmSpacing(f.parts, known))));
  for (const f of farms.values()) f.def.spacing = apart;
  // So is a steam turbine.
  const built = new Map<string, Assembled>(farms);
  for (const s of plan.steps) { const turbine = s.turbine && buildTurbine(s.turbine, known, s.id); if (turbine) built.set(s.id, turbine); }
  const catalog: Catalog = built.size ? new Map([...known, ...[...built.values()].map((f) => [f.def.id, f.def] as const)]) : known;
  const { groups: free, docked, links, report, reported, steps } = prepare(plan, catalog, farms, built), groups = [...free, ...docked];
  let best: { layout: Pick<Layout, 'parts' | 'connections'> & { outside: NonNullable<Layout['outside']> }; failed: Map<string, { message: string; parts: Set<string> }>; missed: number; machines: Map<string, PlacedPart[]>; at: Placement; power: ReturnType<typeof powerUp> } | null = null;
  /** Wires all machines, and says how many found no room for a pole or battery. */
  const wire = (parts: PlacedPart[], machines: Map<string, PlacedPart[]>, at: Placement) => {
    const taken = new Set<string>(), demands: Demand[] = [];
    let counter = 0;
    for (const p of parts) for (const t of tilesOf(p, catalog.get(p.partId)!)) taken.add(`${t.x},${t.y}`);
    for (const g of groups) { const step = steps.get(g.key); for (const m of machines.get(g.key)!) demands.push(...demandsOf(m, g.def, step?.mv ?? 0, step?.hv ?? 0).demands); }
    return { power: powerUp(demands, taken, at, catalog, (p) => `h${p}${(counter++).toString(36)}`) };
  };
  // Wider channels when not everything fits.
  const rooms = [1, 1.5, 2.2, 3.2, 4.5, 6].slice(links.length < 150 ? 0 : links.length < 400 ? 1 : links.length < 1600 ? 2 : 3);
  for (const room of rooms) {
    let counter = 0;
    const id = (prefix: string) => `g${prefix}${(counter++).toString(36)}`;
    const at = place(free, room), machines = new Map<string, PlacedPart[]>();
    const router = new Router(at.width, at.height);
    for (const g of groups) {
      const step = steps.get(g.key), used = new Set(links.flatMap((l) => [l.a, l.b]).filter((d) => d.group === g.key).map((d) => d.port)), unused = g.def.ports.filter((p) => p.type === 'product' && !used.has(p.id)).map((p) => p.id);
      machines.set(g.key, at.spots.get(g.key)!.map((s) => ({ id: id('m'), partId: g.def.id, ...s, ...(step ? { step: step.id } : {}), ...(unused.length ? { unused } : {}) })));
      for (const m of machines.get(g.key)!) for (const t of tilesOf(m, g.def)) router.block(t.x, t.y);
    }
    const nets = netsOf(links, machines, catalog);
    const finished = router.run(nets, room === rooms.at(-1) ? 2 : 0.5);
    if (!finished) continue;
    const failed = new Map<string, { message: string; parts: Set<string> }>();
    let missed = 0;
    for (const net of nets) for (const e of router.failed.get(net.id) ?? []) {
      const [a, b] = [net.terminals.get(e.from)!, net.terminals.get(e.to)!];
      const nameOf = (t: Terminal, other: string) => { const p = t.ref && [...machines.values()].flat().find((m) => m.id === t.ref!.part); return p ? catalog.get(p.partId)!.name : other; };
      const message = `${nameOf(a, 'Outside')} to ${nameOf(b, 'outside')}: no way was found for the ${a.name} pipe.`, entry = failed.get(message) ?? { message, parts: new Set<string>() };
      for (const t of [a, b]) if (t.ref) entry.parts.add(t.ref.part);
      failed.set(message, entry);
      missed++;
    }
    if (best && missed > best.missed) continue;
    const pipes = buildPipes(router, nets, catalog, { x: 0, y: 0 }, id), wired = wire([...[...machines.values()].flat(), ...pipes.parts], machines, at), crowded = wired.power.report.filter((r) => r.message.includes(NO_ROOM)).length;
    if (best && missed === best.missed && crowded >= best.power.report.filter((r) => r.message.includes(NO_ROOM)).length) continue;
    best = { layout: { parts: [...[...machines.values()].flat(), ...pipes.parts], connections: pipes.connections, outside: pipes.outside }, failed, missed, machines, at, ...wired };
    if (!missed && !crowded) break;
  }
  if (!best) return { parts: [], connections: [], wires: [], settings: options.settings, ...(report.length ? { report } : {}) };

  const converters = groups.filter((g) => g.def.id === CONVERTER).flatMap((g) => best!.machines.get(g.key)!.map((m) => m.id));
  if (converters.length) report.push({ message: 'Large Fluid Pipe Conversions need power, but how much is not known. They are wired, and their power is not counted.', parts: converters });
  const { layout, machines, power } = best;
  for (const g of groups) {
    const step = steps.get(g.key), list = machines.get(g.key)!;
    list.forEach((m, i) => {
      const { missing } = demandsOf(m, g.def, step?.mv ?? 0, step?.hv ?? 0);
      if (missing && i === 0) report.push({ message: `${g.def.name}: it is not known where its ${missing} power node is. Wire it by hand.`, parts: list.map((x) => x.id) });
    });
  }
  for (const { message, group } of reported) report.push({ message, parts: machines.get(group)!.map((m) => m.id) });
  report.push(...[...best.failed.values()].map((f) => ({ message: f.message, parts: [...f.parts] })), ...power.report);
  // Now the real parts of each farm and turbine take its place.
  for (const [step, farm] of built) for (const m of machines.get(step)!) real.set(m.id, { farm, parts: unfold(farm, m, known) });
  const refOf = (r: PortRef): PortRef => { const f = real.get(r.part), e = f?.farm.ends.get(r.port); return e ? { part: `${r.part}_${e.part}`, port: e.port } : r; };
  const link = <T extends { from: PortRef; to: PortRef }>(l: T): T => ({ ...l, from: refOf(l.from), to: refOf(l.to) });
  if (real.size) for (const r of report) r.parts = r.parts.flatMap((p) => real.get(p)?.parts.map((q) => q.id) ?? [p]);
  const merged = new Map<string, Report>();
  for (const r of report) { const old = merged.get(r.message); if (old) old.parts.push(...r.parts); else merged.set(r.message, { ...r, parts: [...r.parts] }); }
  return {
    parts: [...layout.parts.flatMap((p) => real.get(p.id)?.parts ?? [p]), ...power.parts], connections: layout.connections.map(link), wires: power.wires.map(link), outside: [...layout.outside, ...power.outside],
    settings: options.settings, ...(merged.size ? { report: [...merged.values()] } : {}),
  };
}
