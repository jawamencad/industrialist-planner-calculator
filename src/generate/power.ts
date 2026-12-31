import { distance, findPort, partShape, placedNodes } from '../engine/geometry';
import type { Outside, PartDef, PlacedPart, Point, PortRef, Report, Wire } from '../engine/types';

type Catalog = ReadonlyMap<string, PartDef>;
export interface Demand { at: PortRef; centre: Point; amount: number; type: 'MV' | 'HV'; way: 'in' | 'out'; name: string; /** The most that a wire to it may be long, when that is less than the pole allows. */ reach?: number }
interface Node { pole: PlacedPart; port: string; color: string; centre: Point; load: number; capacity: number; range: number; way: 'in' | 'out'; users: Demand[]; /** What machines take from the power made here, before it leaves. */ own: number }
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

export const NO_ROOM = 'there is no free place';
const BATTERY = 'battery_hv_mk2';
/** Turns HV into MV. From the wiki: up to 240 MMF/s, and 15% is lost when it gets no water or oil. */
export const TRANSFORMER = 'm_hv_transformer';
const MOST = 240e6, KEPT = 0.85;
/** An unused battery in reach, or a new one as close as it fits. */
function batteryFor(d: Demand, def: PartDef, unused: Set<PlacedPart>, taken: Taken, size: { width: number; height: number }, id: (prefix: string) => string): { part: PlacedPart; fresh: boolean } | null {
  const range = def.pole!.range! - SPARE, away = (p: PlacedPart) => distance(placedNodes(p, def)[0]!.centre, d.centre);
  const old = [...unused].filter((p) => p.partId === def.id && away(p) <= range).sort((a, b) => away(a) - away(b))[0];
  if (old) { unused.delete(old); return { part: old, fresh: false }; }
  const { tiles } = partShape(def, 0), r = Math.floor(range), x0 = Math.round(d.centre.x - def.size.x / 2), y0 = Math.round(d.centre.y - def.size.y / 2);
  let best: PlacedPart | null = null, least = range;
  for (let y = Math.max(0, y0 - r); y <= Math.min(size.height - def.size.y, y0 + r); y++) for (let x = Math.max(0, x0 - r); x <= Math.min(size.width - def.size.x, x0 + r); x++) {
    const p: PlacedPart = { id: '', partId: def.id, x, y, rotation: 0 }, far = away(p);
    if (far < least && tiles.every((t) => !taken.has(`${t.x + x},${t.y + y}`))) { best = p; least = far; }
  }
  if (!best) return null;
  for (const t of tiles) taken.add(`${t.x + best.x},${t.y + best.y}`);
  return { part: { ...best, id: id('q') }, fresh: true };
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
  const unused = new Set(standing);
  // A turbine makes more HV than one node of a pole takes. As in the game, an HV Battery MK2 stands between them.
  const store = catalog.get(BATTERY), most = Math.max(0, ...order.filter((t) => (findPort(t, 'node_1') as { power_type: string }).power_type === 'HV').map((t) => t.pole!.nodeCapacity));
  if (store?.pole && most) for (const d of [...lines]) {
    if (d.type !== 'HV' || d.way !== 'out' || d.amount <= most) continue;
    const many = Math.ceil(d.amount / store.pole.nodeCapacity - 1e-9), found = Array.from({ length: many }, () => batteryFor(d, store, unused, taken, size, id));
    if (found.some((b) => !b)) { lines.splice(lines.indexOf(d), 1); fail(d, `${NO_ROOM} for an ${store.name} in reach.`); continue; }
    const more: Demand[] = [];
    for (const b of found) {
      const { part, fresh } = b!, node = { part: part.id, port: 'node_1' }, share = d.amount / many, n = Math.ceil(share / most - 1e-9);
      if (fresh) parts.push(part);
      wires.push({ id: id('w'), from: d.at, to: node, power: share });
      for (let i = 0; i < n; i++) more.push({ at: node, centre: placedNodes(part, store)[0]!.centre, amount: share / n, type: 'HV', way: 'out', name: store.name, reach: store.pole.range! - SPARE });
    }
    lines.splice(lines.indexOf(d), 1, ...more);
  }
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
  /** Machines run on the power that is made here, where one node can give them all they need. */
  const feed = () => {
    for (const d of [...waiting].sort((a, b) => b.amount - a.amount)) {
      if (d.way !== 'in') continue;
      const near = nodes.filter((n) => n.way === 'out' && n.load - n.own >= d.amount * (1 - 1e-9) && (findPort(catalog.get(n.pole.partId)!, n.port) as { power_type: string }).power_type === d.type).map((n) => ({ n, away: distance(n.centre, d.centre) })).filter((x) => x.away <= x.n.range - SPARE).sort((a, b) => a.away - b.away)[0];
      if (!near) continue;
      near.n.own += d.amount;
      wires.push({ id: id('w'), from: { part: near.n.pole.id, port: near.n.port }, to: d.at, power: d.amount });
      waiting = waiting.filter((x) => x !== d);
    }
  };
  // What makes power comes first, so that the rest can use it.
  for (const way of ['out', 'in'] as const) for (const def of order) {
    if (way === 'in' && def === order[0]) feed();
    const list = waiting.filter((d) => d.way === way && d.amount <= def.pole!.nodeCapacity && ofType(d).includes(def));
    if (!list.length) continue;
    waiting = waiting.filter((d) => !list.includes(d));
    const { nodeCapacity: capacity } = def.pole!, range = def.pole!.range! - SPARE;
    const shape = partShape(def, 0), middle = { x: def.size.x / 2, y: def.size.y / 2 };
    const free = (x: number, y: number) => x >= 0 && y >= 0 && x + def.size.x <= size.width && y + def.size.y <= size.height && shape.tiles.every((t) => !taken.has(`${t.x + x},${t.y + y}`));
    const open = new Set(list);
    /** Fills the nodes of a pole with what is in reach, nearest first. */
    const fill = (centre: Point, first: Demand | null) => {
      const near = [...open].map((d) => ({ d, away: distance(d.centre, centre) })).filter((n) => n.away <= Math.min(range, n.d.reach ?? range)).sort((a, b) => Number(b.d === first) - Number(a.d === first) || a.away - b.away);
      const loads = shape.nodes.map(() => 0), who: Demand[][] = shape.nodes.map(() => []);
      let wire = 0;
      for (const { d, away } of near) { const i = loads.findIndex((l) => l + d.amount <= capacity * (1 + 1e-9)); if (i >= 0) { loads[i]! += d.amount; who[i]!.push(d); wire += away; } }
      return { loads, who, count: who.reduce((s, w) => s + w.length, 0), wire };
    };
    const use = (pole: PlacedPart, { loads, who }: ReturnType<typeof fill>) => shape.nodes.forEach((n, i) => {
      if (!who[i]!.length) return;
      nodes.push({ pole, port: n.port.id, color: n.port.color!, centre: { x: n.centre.x + pole.x, y: n.centre.y + pole.y }, load: loads[i]!, capacity, range: def.pole!.range!, way, users: who[i]!, own: 0 });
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
          if (distance(centre, first.centre) > Math.min(range, first.reach ?? range) || !free(x, y)) continue;
          const at = fill(centre, first), score = at.count * 1000 - at.wire;
          if (!spots[0] || score > spots[0].score) spots[0] = { x, y, at, score };
        }
        if (spots.length) break;
      }
      const best = spots[0];
      if (!best) {
        open.delete(first);
        if (ofType(first).some((t) => order.indexOf(t) > order.indexOf(def) && t.pole!.nodeCapacity >= first.amount)) waiting.push(first); else fail(first, `${NO_ROOM} for a ${def.name} in reach.`);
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
  const typeOf = (n: Node) => (findPort(catalog.get(n.pole.partId)!, n.port) as { power_type: 'MV' | 'HV' }).power_type;
  // Transformers turn the HV that is made here into the MV that machines need.
  const trees = new Map<number, number[]>(), change = catalog.get(TRANSFORMER);
  // One that a transformer makes HV from is not fed with HV again.
  const turns = (d: Demand) => d.name === change?.name;
  nodes.forEach((n, i) => { if (n.way === 'in' && typeOf(n) === 'MV' && !n.users.some(turns)) { const r = root(i), l = trees.get(r); if (l) l.push(i); else trees.set(r, [i]); } });
  const left = new Map([...trees].map(([r, l]) => [r, { l, amount: l.reduce((s, i) => s + nodes[i]!.load - nodes[i]!.own, 0) }])), fed = new Map<number, PortRef>();
  const spare = () => nodes.filter((n) => n.way === 'out' && typeOf(n) === 'HV' && n.load - n.own > 1);
  const mvNode = change?.ports.find((p) => p.type === 'power' && p.power_type === 'MV'), hvNode = change?.ports.find((p) => p.type === 'power' && p.power_type === 'HV');
  if (change && mvNode && hvNode && left.size && spare().length) {
    const mv = (p: PlacedPart) => placedNodes(p, change).find((x) => x.port.id === mvNode.id)!.centre, hv = (p: PlacedPart) => placedNodes(p, change).find((x) => x.port.id === hvNode.id)!.centre;
    /** What a transformer at this place could serve. */
    const serve = (p: PlacedPart) => {
      const at = mv(p), top = hv(p), who: { r: number; i: number; amount: number }[] = [];
      let far = 0;
      for (const [r, { l, amount }] of left) {
        let best = -1, least = Infinity;
        for (const i of l) { const d = distance(nodes[i]!.centre, at); if (d <= nodes[i]!.range - SPARE && d < least) { best = i; least = d; } }
        if (best >= 0) { who.push({ r, i: best, amount }); far += least; }
      }
      const need = who.reduce((s, w) => s + w.amount, 0) / KEPT;
      const source = who.length && need <= MOST ? spare().filter((n) => n.load - n.own >= need && distance(n.centre, top) <= n.range - SPARE).sort((a, b) => distance(a.centre, top) - distance(b.centre, top))[0] : undefined;
      return source ? { who, need, source, score: who.length * 1000 - far - 0.2 * distance(source.centre, top) } : null;
    };
    while (left.size) {
      type Spot = { part: PlacedPart; fresh: boolean; at: NonNullable<ReturnType<typeof serve>> };
      let best: Spot | null = null;
      const look = (part: PlacedPart, fresh: boolean) => { const at = serve(part); if (at && (!best || at.score > best.at.score)) best = { part, fresh, at }; };
      for (const p of unused) if (p.partId === TRANSFORMER) look(p, false);
      if (!best) {
        const { tiles } = partShape(change, 0);
        for (const step of [4, 1]) {
          for (let y = 0; y + change.size.y <= size.height; y += step) for (let x = 0; x + change.size.x <= size.width; x += step) if (!taken.has(`${x},${y}`) && tiles.every((t) => !taken.has(`${t.x + x},${t.y + y}`))) look({ id: '', partId: TRANSFORMER, x, y, rotation: 0 }, true);
          if (best) break;
        }
        if (best) for (const t of tiles) taken.add(`${t.x + (best as Spot).part.x},${t.y + (best as Spot).part.y}`);
      }
      if (!best) break;
      const { part, fresh, at: { who, need, source } } = best as Spot, own: PlacedPart = fresh ? { ...part, id: id('q'), unused: change.ports.filter((p) => p.type === 'product').map((p) => p.id) } : part;
      if (fresh) parts.push(own); else unused.delete(part);
      source.own += need;
      wires.push({ id: id('w'), from: { part: source.pole.id, port: source.port }, to: { part: own.id, port: hvNode.id }, power: need });
      for (const { r, i } of who) { left.delete(r); heads.set(r, i); fed.set(i, { part: own.id, port: mvNode.id }); }
    }
  }
  for (const head of heads.values()) {
    const n = nodes[head]!, type = typeOf(n);
    const walk = (i: number, from: number): number => {
      let load = nodes[i]!.load - nodes[i]!.own;
      for (const j of next[i]!) {
        if (j === from) continue;
        const below = walk(j, i), a = { part: nodes[i]!.pole.id, port: nodes[i]!.port }, b = { part: nodes[j]!.pole.id, port: nodes[j]!.port };
        wires.push({ id: id('w'), from: n.way === 'in' ? a : b, to: n.way === 'in' ? b : a, power: below });
        load += below;
      }
      return load;
    };
    const amount = walk(head, -1), from = fed.get(head);
    if (from) wires.push({ id: id('w'), from, to: { part: n.pole.id, port: n.port }, power: amount });
    else if (amount > 1e-6) outside.push({ id: id('o'), at: { part: n.pole.id, port: n.port }, way: n.way, name: `${type} power`, amount, power: type });
  }
  return { parts, wires, outside, report: [...failed.values()] };
}
