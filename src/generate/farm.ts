import { distance, middleOf, partShape, rotatedSize } from '../engine/geometry';
import type { PartDef, PlacedPart, ProductPort, Rotation, PortRef } from '../engine/types';

type Catalog = ReadonlyMap<string, PartDef>;
/** The settings of the calculator's Tree Farm. */
export interface FarmSpec { controller: string; tree: string; trees: number; harvesters: number; sprinklers: number; outputs: number }
/** Several parts that are laid out as if they were one machine. `ends` says which part has each end. */
export interface Assembled { def: PartDef; parts: PlacedPart[]; ends: Map<string, { part: string; port: string }>; /** Connections between its own parts. Those for the same end of the machine share its flow. */ joints?: { port: string; from: PortRef; to: PortRef }[] }
/** A farm as if it were one machine. `parts` are its real parts, and `ends` says which part has each end. */
export interface Farm extends Assembled { water: string; logs: { port: string; share: number }[] }

export function farmSpec(settings: Record<string, unknown>): FarmSpec {
  // The defaults of the calculator's recipe.
  const n = (key: string, or: number) => { const v = Number(settings[key] ?? or); return Number.isFinite(v) && v >= 1 ? Math.ceil(v - 1e-9) : or; }, id = (key: string, or: string) => (typeof settings[key] === 'string' ? (settings[key] as string) : or);
  return { controller: id('controller_id', 'm_tree_farm_controller'), tree: id('tree_id', 'm_tree'), trees: n('tree_count', 600), harvesters: n('harvester_count', 20), sprinklers: n('sprinkler_count', 24), outputs: n('outputs_count', 8) };
}

/** Farm parts stand on a grid of 4 x 4 tiles, the size of a tree. */
const CELL = 4;
const DX = [0, 1, 0, -1], DY = [-1, 0, 1, 0];
const random = (seed: number) => { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };

/**
 * The cells of a farm: a rectangle that is nearly square, with its corners cut as far as needed to
 * keep everything in reach of the controller, which stands in the middle.
 */
const edge = (cells: number) => Math.max(0, Math.abs(cells) - 0.5);
function ground(need: number, reach: number): { w: number; h: number; inside: Uint8Array } {
  let best: { w: number; h: number; inside: Uint8Array; far: number } | null = null;
  for (let w = Math.ceil(Math.sqrt(need)); w * w < need * 2; w++) for (const h of [w - 1, w]) {
    if (w * h < need || h < 1) continue;
    const away = (i: number) => Math.hypot((i % w) - (w - 1) / 2, Math.floor(i / w) - (h - 1) / 2), order = Array.from({ length: w * h }, (_, i) => i).sort((a, b) => away(a) - away(b) || a - b).slice(0, need);
    const inside = new Uint8Array(w * h), cx = Math.floor((w - 1) / 2), cy = Math.floor((h - 1) / 2), far = Math.max(...order.map((i) => Math.hypot(edge((i % w) - cx), edge(Math.floor(i / w) - cy)))) * CELL;
    for (const i of order) inside[i] = 1;
    if (!best || far < best.far - 1e-9) best = { w, h, inside, far };
    if (far <= reach) return best!;
  }
  return best!;
}

interface Item { x: number; y: number }

/** Builds a farm with everything in reach where that is possible. The same settings always give the same farm. */
export function buildFarm(spec: FarmSpec, catalog: Catalog, name: string): Farm | null {
  const part = (id: string) => catalog.get(id), defs = { controller: part(spec.controller), tree: part(spec.tree), harvester: part('m_farm_harvester'), sprinkler: part('m_tree_farm_sprinkler'), output: part('m_tree_farm_output'), tank: part('m_tree_farm_water_tank') };
  if (Object.values(defs).some((d) => !d)) return null;
  const tankCount = Math.ceil(spec.sprinklers / 3), reach = { controller: defs.controller!.reach! / CELL, harvester: defs.harvester!.reach! / CELL, sprinkler: defs.sprinkler!.reach! / CELL };
  // One more cell stays free next to the controller, for the pole that powers it.
  const { w, h, inside } = ground(spec.trees + spec.sprinklers + spec.harvesters * 4 + spec.outputs + 2 + tankCount * 3, defs.controller!.reach!);
  const at = (x: number, y: number) => (x < 0 || y < 0 || x >= w || y >= h ? -1 : y * w + x), taken = new Uint8Array(w * h), free = (x: number, y: number) => { const i = at(x, y); return i >= 0 && inside[i] === 1 && !taken[i]; };
  const cx = Math.floor((w - 1) / 2), cy = Math.floor((h - 1) / 2);
  taken[at(cx, cy)] = taken[at(cx + 1, cy)] = 1;

  /** Whether nothing of the farm lies between this cell and the outside. */
  const open = (x: number, y: number, side: number) => { for (let u = x + DX[side]!, v = y + DY[side]!; at(u, v) >= 0; u += DX[side]!, v += DY[side]!) if (inside[at(u, v)]) return false; return true; };
  const border: { x: number; y: number; side: number; turn: number }[] = [];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (inside[at(x, y)]) for (let side = 0; side < 4; side++) if (open(x, y, side)) border.push({ x, y, side, turn: Math.atan2(y - (h - 1) / 2, x - (w - 1) / 2) });
  // Outputs stand evenly around the farm, so that every harvester has one near and pipes can reach them.
  const outputs: (Item & { side: number })[] = [];
  for (let k = 0; k < spec.outputs; k++) {
    const want = -Math.PI + ((k + 0.5) * 2 * Math.PI) / spec.outputs, off = (b: { turn: number }) => Math.abs(Math.atan2(Math.sin(b.turn - want), Math.cos(b.turn - want)));
    // The outermost rows first, as nothing else can block the way there.
    const rim = (b: { x: number; y: number; side: number }) => [b.y, w - 1 - b.x, h - 1 - b.y, b.x][b.side]!;
    const spot = border.filter((b) => free(b.x, b.y)).sort((a, b) => off(a) + 0.15 * rim(a) - off(b) - 0.15 * rim(b) || a.y - b.y || a.x - b.x || a.side - b.side)[0];
    if (!spot) return null;
    taken[at(spot.x, spot.y)] = 1; outputs.push(spot);
  }
  // Tanks lie along the border, in the corners first, where they are in nobody's way.
  const tanks: { x: number; y: number; side: number }[] = [];
  const long = border.map((b) => ({ ...b, cells: [0, 1, 2].map((k) => ({ x: b.x + (b.side % 2 ? 0 : k), y: b.y + (b.side % 2 ? k : 0) })) })).filter((b) => b.cells.every((c) => at(c.x, c.y) >= 0 && inside[at(c.x, c.y)] && open(c.x, c.y, b.side)))
    .sort((a, b) => Math.hypot(b.cells[1]!.x - (w - 1) / 2, b.cells[1]!.y - (h - 1) / 2) - Math.hypot(a.cells[1]!.x - (w - 1) / 2, a.cells[1]!.y - (h - 1) / 2) || a.y - b.y || a.x - b.x || a.side - b.side);
  const lay = (cells: Item[], side: number) => { cells.forEach((c) => (taken[at(c.x, c.y)] = 1)); tanks.push({ ...cells[0]!, side }); };
  for (const b of long) if (tanks.length < tankCount && b.cells.every((c) => free(c.x, c.y))) lay(b.cells, b.side);
  // Only one tank needs a pipe, so the rest may also stand further in.
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (const side of [0, 1]) { const cells = [0, 1, 2].map((k) => ({ x: x + (side ? 0 : k), y: y + (side ? k : 0) })); if (tanks.length && tanks.length < tankCount && cells.every((c) => free(c.x, c.y))) lay(cells, side); }
  if (tanks.length < tankCount) return null;

  // Harvesters and sprinklers are moved around until they reach every tree.
  const dice = random(spec.trees * 31 + spec.harvesters * 7 + spec.sprinklers), cells = [...inside.keys()].filter((i) => inside[i] && !taken[i]);
  const use = new Uint8Array(w * h);
  const reachOf = (range: number, shift: number) => { const list: Item[] = [], r = Math.ceil(range) + 1; for (let y = -r; y <= r; y++) for (let x = -r; x <= r; x++) if (Math.hypot(edge(x - shift), edge(y - shift)) <= range + 1e-9) list.push({ x, y }); return list; };
  // A harvester covers 2 x 2 cells, so its middle lies half a cell further.
  const ofHarvester = reachOf(reach.harvester, 0.5), ofSprinkler = reachOf(reach.sprinkler, 0);
  const watered = new Int16Array(w * h), reached = new Int16Array(w * h), harvesters: Item[] = [], sprinklers: Item[] = [];
  const mark = (list: Item[], count: Int16Array, o: Item, by: number) => { for (const c of list) { const i = at(o.x + c.x, o.y + c.y); if (i >= 0) count[i]! += by; } };
  const square = (o: Item) => [[0, 0], [1, 0], [0, 1], [1, 1]].map(([x, y]) => at(o.x + x!, o.y + y!));
  const fits = (list: number[]) => list.every((i) => i >= 0 && inside[i] && !taken[i] && !use[i]);
  const put = (kind: 'h' | 's', o: Item, by: 1 | -1) => { for (const i of kind === 'h' ? square(o) : [at(o.x, o.y)]) use[i] = by > 0 ? 1 : 0; mark(kind === 'h' ? ofHarvester : ofSprinkler, kind === 'h' ? reached : watered, o, by); };
  const nearest = (o: Item) => { let best = Infinity, which = 0; outputs.forEach((q, k) => { const d = Math.hypot(q.x - o.x - 0.5, q.y - o.y - 0.5); if (d < best - 1e-9) { best = d; which = k; } }); const q = outputs[which]!; return { away: Math.hypot(edge(q.x - o.x - 0.5), edge(q.y - o.y - 0.5)), which }; };
  const spotFor = (kind: 'h' | 's', want: Item): Item | null => {
    let best: Item | null = null, score = Infinity;
    for (const i of cells) { const o = { x: i % w, y: Math.floor(i / w) }, d = Math.hypot(o.x - want.x, o.y - want.y); if (d < score && fits(kind === 'h' ? square(o) : [i])) { score = d; best = o; } }
    return best;
  };
  const middle = { x: (w - 1) / 2, y: (h - 1) / 2 };
  // First guess: harvesters halfway between the outputs and the middle, sprinklers spread evenly.
  for (let k = 0; k < spec.harvesters; k++) { const a = ((k + 0.5) * 2 * Math.PI) / spec.harvesters, r = 0.55 + (k % 2) * 0.15, o = spotFor('h', { x: middle.x + Math.cos(a) * r * w * 0.5 - 0.5, y: middle.y + Math.sin(a) * r * h * 0.5 - 0.5 }); if (!o) return null; put('h', o, 1); harvesters.push(o); }
  for (let k = 0; k < spec.sprinklers; k++) { const a = k * 2.39996, r = Math.sqrt((k + 0.5) / spec.sprinklers), o = spotFor('s', { x: middle.x + Math.cos(a) * r * w * 0.5, y: middle.y + Math.sin(a) * r * h * 0.5 }); if (!o) return null; put('s', o, 1); sprinklers.push(o); }
  const fair = (1.2 * spec.trees) / spec.harvesters;
  const cost = () => {
    let dry = 0, lost = 0, stuck = 0, uneven = 0;
    for (const i of cells) if (!use[i]) { if (!watered[i]) dry++; if (!reached[i]) lost++; }
    const loads = outputs.map(() => 0);
    for (const o of harvesters) {
      const { away, which } = nearest(o);
      if (away > reach.harvester) stuck += 1 + away - reach.harvester; else loads[which]!++;
      let load = 0;
      for (const c of ofHarvester) { const i = at(o.x + c.x, o.y + c.y); if (i >= 0 && inside[i] && !taken[i] && !use[i]) load += 1 / reached[i]!; }
      uneven += Math.max(0, fair - load) / fair;
    }
    return 4 * dry + 4 * lost + 60 * stuck + 2 * uneven + 3 * loads.filter((l) => !l).length;
  };
  let now = cost();
  const rounds = Math.min(30_000, 400 * (spec.harvesters + spec.sprinklers));
  for (let k = 0; k < rounds && now > 0.5; k++) {
    const kind = dice() < spec.harvesters / (spec.harvesters + spec.sprinklers) ? 'h' as const : 's' as const, list = kind === 'h' ? harvesters : sprinklers, n = Math.floor(dice() * list.length), old = list[n]!;
    const c = cells[Math.floor(dice() * cells.length)]!, step = () => Math.floor(dice() * 5) - 2, next = dice() < 0.25 ? { x: c % w, y: Math.floor(c / w) } : { x: old.x + step(), y: old.y + step() };
    put(kind, old, -1);
    if (!fits(kind === 'h' ? square(next) : [at(next.x, next.y)])) { put(kind, old, 1); continue; }
    put(kind, next, 1); list[n] = next;
    const then = cost(), heat = 3 * (1 - k / rounds) ** 2 + 1e-6;
    if (then <= now || dice() < Math.exp((now - then) / heat)) now = then;
    else { put(kind, next, -1); put(kind, old, 1); list[n] = old; }
  }

  const parts: PlacedPart[] = [], ends: Farm['ends'] = new Map();
  const add = (def: PartDef, x: number, y: number, rotation: Rotation = 0, unused?: string[]): PlacedPart => { const p = { id: `f${parts.length.toString(36)}`, partId: def.id, x, y, rotation, ...(unused ? { unused } : {}) }; parts.push(p); return p; };
  const facing = (def: PartDef, side: number): Rotation => { const e = def.ports.find((p): p is ProductPort => p.type === 'product')!; return ((side - ['top', 'right', 'bottom', 'left'].indexOf(e.side) + 4) % 4) as Rotation; };
  const controller = add(defs.controller!, cx * CELL, cy * CELL);
  const outs = outputs.map((o) => add(defs.output!, o.x * CELL, o.y * CELL, facing(defs.output!, o.side)));
  const wet = tanks.map((t, i) => { const d = defs.tank!, turn = facing(d, t.side), s = rotatedSize(d.size, turn), gap = 3 * CELL - Math.max(s.x, s.y); return add(d, t.x * CELL + (t.side % 2 ? 0 : Math.floor(gap / 2)), t.y * CELL + (t.side % 2 ? Math.floor(gap / 2) : 0), turn, i ? d.ports.map((p) => p.id) : undefined); })[0]!;
  const cutters = harvesters.map((o) => add(defs.harvester!, o.x * CELL, o.y * CELL));
  for (const o of sprinklers) add(defs.sprinkler!, o.x * CELL, o.y * CELL);
  for (const i of cells) if (!use[i]) add(defs.tree!, (i % w) * CELL, Math.floor(i / w) * CELL);

  // Seen from outside, the farm is one machine with an end for water, some for logs, and a power node.
  const size = { x: w * CELL, y: h * CELL }, ports: PartDef['ports'] = [];
  const lead = (p: PlacedPart, id: string) => { const e = partShape(catalog.get(p.partId)!, p.rotation).ends[0]!; ports.push({ ...e.port, id, side: e.side, x: p.x + Math.min(...e.tiles.map((t) => t.x)), y: p.y + Math.min(...e.tiles.map((t) => t.y)) }); ends.set(id, { part: p.id, port: e.port.id }); };
  lead(wet, 'water');
  outs.forEach((o, k) => lead(o, `logs_${k}`));
  for (const n of partShape(defs.controller!, 0).nodes) { ports.push({ ...n.port, id: 'power', x: controller.x + n.centre.x - 0.5, y: controller.y + n.centre.y - 0.5 }); ends.set('power', { part: controller.id, port: n.port.id }); }
  // Each harvester uses the nearest output, so outputs do not all give the same.
  const share = outs.map(() => 0);
  for (const c of cutters) { const m = middleOf(c, defs.harvester!), d = outs.map((o) => distance(middleOf(o, defs.output!), m)); share[d.indexOf(Math.min(...d))]! += 1 / cutters.length; }
  const footprint = parts.map((p) => { const s = rotatedSize(catalog.get(p.partId)!.size, p.rotation); return { x: p.x, y: p.y, width: s.x, height: s.y }; });
  const def: PartDef = { id: `farm:${name}`, name: 'Tree Farm', kind: 'machine', tier: 1, cost: 0, size, ports, dataStatus: 'from-wiki', solidCore: null, footprint };
  return { def, parts, ends, water: 'water', logs: share.map((s, k) => ({ port: `logs_${k}`, share: s })).filter((l) => l.share > 0) };
}

/** The real parts of something that was placed as one machine. */
export function unfold(farm: Assembled, placed: PlacedPart, catalog: Catalog): PlacedPart[] {
  return farm.parts.map((p) => {
    let { x, y } = p, s = rotatedSize(catalog.get(p.partId)!.size, p.rotation), high = farm.def.size.y, wide = farm.def.size.x;
    for (let i = 0; i < placed.rotation; i++) { [x, y] = [high - y - s.y, x]; s = { x: s.y, y: s.x }; [wide, high] = [high, wide]; }
    const idle = [...farm.ends].flatMap(([id, e]) => (e.part === p.id && placed.unused?.includes(id) ? [e.port] : [])), unused = [...(p.unused ?? []), ...idle];
    return { id: `${placed.id}_${p.id}`, partId: p.partId, x: x + placed.x, y: y + placed.y, rotation: ((p.rotation + placed.rotation) % 4) as Rotation, ...(placed.step ? { step: placed.step } : {}), ...(unused.length ? { unused } : {}) };
  });
}

/** How far apart the controllers of two farms have to be, so that no part is in range of both. */
export function farmSpacing(parts: PlacedPart[], catalog: Catalog): number {
  const c = parts.find((p) => catalog.get(p.partId)!.farm === 'controller');
  if (!c) return 0;
  const def = catalog.get(c.partId)!, m = middleOf(c, def);
  // The other controller has to stay out of reach even of the nearest edge.
  return def.reach! + 0.5 + Math.max(...parts.filter((p) => catalog.get(p.partId)!.farm).map((p) => { const s = rotatedSize(catalog.get(p.partId)!.size, p.rotation); return Math.hypot(Math.max(m.x - p.x, p.x + s.x - m.x), Math.max(m.y - p.y, p.y + s.y - m.y)); }));
}
