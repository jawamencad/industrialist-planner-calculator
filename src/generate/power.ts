import { distance, findPort, partShape, placedNodes } from '../engine/geometry';
import type { Outside, PartDef, PlacedPart, Point, PortRef, Report, Wire } from '../engine/types';

type Catalog = ReadonlyMap<string, PartDef>;
export interface Demand { at: PortRef; centre: Point; amount: number; type: 'MV' | 'HV'; way: 'in' | 'out'; name: string }
interface Node { pole: PlacedPart; port: string; color: string; centre: Point; load: number; capacity: number; range: number; way: 'in' | 'out'; users: Demand[] }
/** Tiles that are taken, as `x,y`. */
export type Taken = Set<string>;

/** Poles the generator uses, best first. The others only stand where an HMVT does not fit. The LV Pole is left out, as harder modes do not have it. */
const USED = ['pole_hmvt', 'pole_mv_advanced', 'pole_mv', 'pole_hv'];
/** Node positions on some machines are estimates, so wires stay a little shorter than allowed. */
const SPARE = 1;
const words = (n: number) => { const u = ['MF/s', 'kMF/s', 'MMF/s']; let i = 0; while (n >= 1000 && i < 2) { n /= 1000; i++; } return `${Number(n.toFixed(1))} ${u[i]}`; };

/** The power nodes of a machine that have to be wired, with their share of its power. */
export function demandsOf(part: PlacedPart, def: PartDef, mv: number, hv: number): { demands: Demand[]; missing: string | null } {
  const demands: Demand[] = [];
  let missing: string | null = null;
  for (const [type, amount] of [['MV', mv], ['HV', hv]] as const) {
    const nodes = placedNodes(part, def).filter((n) => n.port.power_type === type), ins = nodes.filter((n) => n.port.direction !== 'output'), outs = nodes.filter((n) => n.port.direction !== 'input');
    const list = amount < 0 ? outs : ins, way = amount < 0 ? 'out' : 'in';
    if (amount && !list.length) missing = type;
    for (const n of list) demands.push({ at: { part: part.id, port: n.port.id }, centre: n.centre, amount: Math.abs(amount) / list.length, type, way, name: def.name });
  }
  return { demands, missing };
}

/** Places poles so that every node is within range, and wires them with as few supply points as possible. */
export function powerUp(demands: Demand[], taken: Taken, size: { width: number; height: number }, catalog: Catalog, id: (prefix: string) => string, standing: PlacedPart[] = []): { parts: PlacedPart[]; wires: Wire[]; outside: Outside[]; report: Report[] } {
  const parts: PlacedPart[] = [], wires: Wire[] = [], outside: Outside[] = [], nodes: Node[] = [];
  const failed = new Map<string, Report>();
  const fail = (d: Demand, why: string) => { const key = d.name + why, old = failed.get(key); if (old) old.parts.push(d.at.part); else failed.set(key, { message: `${d.name} has no power: ${why}`, parts: [d.at.part] }); };
  // What finds no place for one kind gets the next.
  const order = USED.map((p) => catalog.get(p)!).filter((p) => p?.pole), ofType = (d: Demand) => order.filter((t) => (findPort(t, 'node_1') as { power_type: string }).power_type === d.type);
  // Machines that no pole here can serve, in one message for each voltage.
  const tooMuch = new Map<'MV' | 'HV', { most: Map<string, number>; parts: string[] }>();
  // A machine that needs more MV than one line carries gets several lines, from different nodes. Confirmed by the user.
  const lines = demands.flatMap((d) => { const most = d.type === 'MV' ? Math.max(0, ...ofType(d).map((t) => t.pole!.nodeCapacity)) : 0, n = most ? Math.ceil(d.amount / most - 1e-9) : 1; return n > 1 ? Array.from({ length: n }, () => ({ ...d, amount: d.amount / n })) : [d]; });
  let waiting = lines.filter((d) => {
    if (ofType(d).some((t) => t.pole!.nodeCapacity >= d.amount)) return true;
    const e = tooMuch.get(d.type) ?? { most: new Map<string, number>(), parts: [] };
    e.most.set(d.name, Math.max(e.most.get(d.name) ?? 0, d.amount)); e.parts.push(d.at.part);
    tooMuch.set(d.type, e);
    return false;
  });
  for (const [type, { most, parts: who }] of tooMuch) {
    const carry = Math.max(0, ...order.filter((t) => (findPort(t, 'node_1') as { power_type: string }).power_type === type).map((t) => t.pole!.nodeCapacity));
    failed.set(type, { message: `No ${type} power for ${[...most].map(([n, p]) => `${n} (${words(p)})`).join(', ')}. The largest ${type} pole carries ${words(carry)}.`, parts: who });
  }
  const unused = new Set(standing);
  for (const def of order) for (const way of ['in', 'out'] as const) {
    const list = waiting.filter((d) => d.way === way && d.amount <= def.pole!.nodeCapacity && ofType(d).includes(def));
    if (!list.length) continue;
    waiting = waiting.filter((d) => !list.includes(d));
    const { nodeCapacity: capacity } = def.pole!, range = def.pole!.range! - SPARE;
    const shape = partShape(def, 0), middle = { x: def.size.x / 2, y: def.size.y / 2 };
    const free = (x: number, y: number) => x >= 0 && y >= 0 && x + def.size.x <= size.width && y + def.size.y <= size.height && shape.tiles.every((t) => !taken.has(`${t.x + x},${t.y + y}`));
    const open = new Set(list);
    /** Fills the nodes of a pole with what is in reach, nearest first. */
    const fill = (centre: Point, first: Demand | null) => {
      const near = [...open].map((d) => ({ d, away: distance(d.centre, centre) })).filter((n) => n.away <= range).sort((a, b) => Number(b.d === first) - Number(a.d === first) || a.away - b.away);
      const loads = shape.nodes.map(() => 0), who: Demand[][] = shape.nodes.map(() => []);
      let wire = 0;
      for (const { d, away } of near) { const i = loads.findIndex((l) => l + d.amount <= capacity * (1 + 1e-9)); if (i >= 0) { loads[i]! += d.amount; who[i]!.push(d); wire += away; } }
      return { loads, who, count: who.reduce((s, w) => s + w.length, 0), wire };
    };
    const use = (pole: PlacedPart, { loads, who }: ReturnType<typeof fill>) => shape.nodes.forEach((n, i) => {
      if (!who[i]!.length) return;
      nodes.push({ pole, port: n.port.id, color: n.port.color!, centre: { x: n.centre.x + pole.x, y: n.centre.y + pole.y }, load: loads[i]!, capacity, range: def.pole!.range!, way, users: who[i]! });
      for (const d of who[i]!) {
        open.delete(d);
        const node = { part: pole.id, port: n.port.id };
        wires.push({ id: id('w'), from: way === 'in' ? node : d.at, to: way === 'in' ? d.at : node, power: d.amount });
      }
    });
    // Poles that already stand there come first.
    for (const pole of unused) {
      if (pole.partId !== def.id) continue;
      const at = fill(pole.rotation % 2 ? { x: pole.x + middle.y, y: pole.y + middle.x } : { x: pole.x + middle.x, y: pole.y + middle.y }, null);
      if (at.count) { use(pole, at); unused.delete(pole); }
    }
    while (open.size) {
      const first = open.values().next().value!;
      const spots: { x: number; y: number; at: ReturnType<typeof fill>; score: number }[] = [];
      const r = Math.floor(range), cx = Math.round(first.centre.x - middle.x), cy = Math.round(first.centre.y - middle.y);
      // Long ranges have far more places than need trying.
      for (const step of [...(r > 30 ? [Math.ceil(r / 12)] : []), 2, 1]) {
        for (let y = cy - r; y <= cy + r; y += step) for (let x = cx - r; x <= cx + r; x += step) {
          const centre = { x: x + middle.x, y: y + middle.y };
          if (distance(centre, first.centre) > range || !free(x, y)) continue;
          const at = fill(centre, first), score = at.count * 1000 - at.wire;
          if (!spots[0] || score > spots[0].score) spots[0] = { x, y, at, score };
        }
        if (spots.length) break;
      }
      const best = spots[0];
      if (!best) {
        open.delete(first);
        if (ofType(first).some((t) => order.indexOf(t) > order.indexOf(def) && t.pole!.nodeCapacity >= first.amount)) waiting.push(first); else fail(first, `there is no free place for a ${def.name} in reach.`);
        continue;
      }
      const pole: PlacedPart = { id: id('q'), partId: def.id, x: best.x, y: best.y, rotation: 0 };
      parts.push(pole);
      for (const t of shape.tiles) taken.add(`${t.x + best.x},${t.y + best.y}`);
      use(pole, best.at);
    }
  }
  // Join nodes of one colour while one supply can still feed them all.
  const parent = nodes.map((_, i) => i), total = nodes.map((n) => n.load);
  const root = (i: number): number => (parent[i] === i ? i : (parent[i] = root(parent[i]!)));
  const pairs: { a: number; b: number; away: number }[] = [];
  nodes.forEach((a, i) => nodes.forEach((b, j) => {
    if (j <= i || a.pole === b.pole || a.pole.partId !== b.pole.partId || a.color !== b.color || a.way !== b.way) return;
    const away = distance(a.centre, b.centre);
    if (away <= a.range) pairs.push({ a: i, b: j, away });
  }));
  const next = nodes.map((): number[] => []);
  for (const { a, b } of pairs.sort((p, q) => p.away - q.away)) {
    const ra = root(a), rb = root(b);
    if (ra === rb || total[ra]! + total[rb]! > nodes[a]!.capacity * (1 + 1e-9)) continue;
    parent[rb] = ra; total[ra]! += total[rb]!;
    next[a]!.push(b); next[b]!.push(a);
  }
  const heads = new Map<number, number>();
  nodes.forEach((n, i) => { const r = root(i), h = heads.get(r); if (h === undefined || n.centre.x < nodes[h]!.centre.x) heads.set(r, i); });
  for (const head of heads.values()) {
    const n = nodes[head]!, type = (findPort(catalog.get(n.pole.partId)!, n.port) as { power_type: 'MV' | 'HV' }).power_type;
    const walk = (i: number, from: number): number => {
      let load = nodes[i]!.load;
      for (const j of next[i]!) {
        if (j === from) continue;
        const below = walk(j, i), a = { part: nodes[i]!.pole.id, port: nodes[i]!.port }, b = { part: nodes[j]!.pole.id, port: nodes[j]!.port };
        wires.push({ id: id('w'), from: n.way === 'in' ? a : b, to: n.way === 'in' ? b : a, power: below });
        load += below;
      }
      return load;
    };
    outside.push({ id: id('o'), at: { part: n.pole.id, port: n.port }, way: n.way, name: `${type} power`, amount: walk(head, -1), power: type });
  }
  return { parts, wires, outside, report: [...failed.values()] };
}
