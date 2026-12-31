import {
  distance, edgeDistance, endDistance, endsTouch, findPort, middleOf, move, partShape, placedEnds, placedNodes, type PipeEnd,
} from './geometry';
import { RULES } from './rules';
import type { Connection, Layout, PartDef, PlacedPart, Point, PortRef, ProductPort, Wire } from './types';

export type ProblemCode =
  | 'unknown-part' | 'duplicate-id' | 'off-grid' | 'incomplete-part'
  | 'too-close' | 'spacing-unknown'
  | 'overlap' | 'core-overlap' | 'clip-too-small'
  | 'unknown-port' | 'wrong-direction' | 'wrong-pipe-type' | 'not-touching' | 'output-out-of-range'
  | 'quantum-off' | 'extreme-quantum-off' | 'too-much-flow' | 'mixed-products' | 'invalid-amount'
  | 'wrong-voltage' | 'wrong-color' | 'pole-out-of-range' | 'pole-range-unknown' | 'pole-overloaded'
  | 'unconnected-port' | 'unpowered' | 'farm' | 'two-controllers';

export interface Problem {
  code: ProblemCode;
  /** Warnings point out something missing. Errors break a game rule. */
  severity: 'error' | 'warning';
  message: string;
  parts: string[];
  connection?: string;
  wire?: string;
  tiles?: Point[];
}

export type ConnectionKind = 'normal' | 'simple' | 'extreme';

type Catalog = ReadonlyMap<string, PartDef>;
interface Placed { part: PlacedPart; def: PartDef }

const number = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 2 });
/** Room for rounding differences in calculated flows. */
export const over = (amount: number, limit: number) => amount > limit * (1 + 1e-9);
const tileKey = (p: Point) => `${p.x},${p.y}`;
const typeName = (p: ProductPort) => (p.product_type === 'Item' ? 'item' : p.width >= 2 ? 'large fluid' : 'fluid');

class Checker {
  readonly problems: Problem[] = [];
  readonly placed = new Map<string, Placed>();
  /** Which parts stand on each tile. */
  readonly tiles = new Map<string, { id: string; core: boolean }[]>();

  constructor(readonly layout: Layout, readonly catalog: Catalog) {}

  add(code: ProblemCode, message: string, parts: string[], extra: Partial<Problem> = {}) {
    this.problems.push({ code, severity: 'error', message, parts, ...extra });
  }

  place() {
    for (const part of this.layout.parts) {
      const def = this.catalog.get(part.partId);
      if (!def) { this.add('unknown-part', `"${part.partId}" does not exist in this game version.`, [part.id]); continue; }
      if (this.placed.has(part.id)) { this.add('duplicate-id', `Two parts share the id "${part.id}".`, [part.id]); continue; }
      if (!Number.isInteger(part.x) || !Number.isInteger(part.y) || ![0, 1, 2, 3].includes(part.rotation)) {
        this.add('off-grid', `${def.name} is not on the grid.`, [part.id]);
        continue;
      }
      this.placed.set(part.id, { part, def });
      const shape = partShape(def, part.rotation);
      const core = new Set(shape.core.map(tileKey));
      for (const tile of shape.tiles) {
        const key = tileKey(move(tile, part));
        const entry = { id: part.id, core: core.has(tileKey(tile)) };
        const here = this.tiles.get(key);
        if (here) here.push(entry); else this.tiles.set(key, [entry]);
      }
    }
  }

  overlaps() {
    const pairs = new Map<string, { a: string; b: string; shared: Point[]; solid: Point[] }>();
    for (const [key, here] of this.tiles) {
      if (here.length < 2) continue;
      const [x, y] = key.split(',').map(Number) as [number, number];
      for (let i = 0; i < here.length; i++) for (let j = i + 1; j < here.length; j++) {
        const a = here[i]!, b = here[j]!;
        const id = JSON.stringify([a.id, b.id].sort());
        let pair = pairs.get(id);
        if (!pair) pairs.set(id, (pair = { a: a.id, b: b.id, shared: [], solid: [] }));
        pair.shared.push({ x, y });
        // On a pipe, only the machine has to be soft.
        const under = (p: string, m: string) => RULES.clipOverPipes.value && this.placed.get(p)!.def.kind === 'pipe' && this.placed.get(m)!.def.kind === 'machine';
        if ((a.core && !under(a.id, b.id)) || (b.core && !under(b.id, a.id))) pair.solid.push({ x, y });
      }
    }
    for (const { a, b, shared, solid } of pairs.values()) {
      const da = this.placed.get(a)!.def, db = this.placed.get(b)!.def;
      const names = `${da.name} and ${db.name}`;
      if (!this.layout.settings.clipping) {
        this.add('overlap', `${names} overlap, and clipping is switched off.`, [a, b], { tiles: shared });
        continue;
      }
      const small = [da, db].find((d) => Math.max(d.size.x, d.size.y) < RULES.clipMinSize.value);
      if (solid.length) this.add('core-overlap', `${names} overlap too far. Only their soft edges may share tiles.`, [a, b], { tiles: solid });
      else if (small && !(RULES.clipOverPipes.value && ((da.kind === 'pipe' && db.kind === 'machine') || (db.kind === 'pipe' && da.kind === 'machine')))) this.add('clip-too-small', `${small.name} is too small to clip into another structure.`, [a, b], { tiles: shared });
    }
  }

  /** Drills that the game keeps apart. */
  spacing() {
    const groups = new Map<string, Placed[]>();
    for (const p of this.placed.values()) if (p.def.spacing !== undefined) { const g = groups.get(p.def.id); if (g) g.push(p); else groups.set(p.def.id, [p]); }
    for (const list of groups.values()) {
      const { name, spacing } = list[0]!.def, ids = list.map((p) => p.part.id);
      if (spacing === null) {
        if (list.length > 1) this.add('spacing-unknown', `The game keeps ${name}s apart, but how far is not known yet. Check this in the game.`, ids, { severity: 'warning' });
        continue;
      }
      list.forEach((a, i) => { for (const b of list.slice(i + 1)) {
        const away = distance(middleOf(a.part, a.def), middleOf(b.part, b.def));
        if (away < spacing! - 1e-9) this.add('too-close', `Two ${name}s are ${number(Math.floor(away * 10) / 10)} tiles apart. They need ${spacing} tiles from middle to middle.`, [a.part.id, b.part.id]);
      } });
    }
  }

  /** Whether the parts of tree farms reach each other. */
  farms() {
    const all = [...this.placed.values()].filter((p) => p.def.farm).map((p) => ({ ...p, at: middleOf(p.part, p.def), role: p.def.farm! })), of = (role: PartDef['farm']) => all.filter((p) => p.role === role);
    if (!all.length) return;
    type Item = (typeof all)[number];
    const ids = (l: Item[]) => l.map((p) => p.part.id), warn = (l: Item[], message: string) => { if (l.length) this.add('farm', message, ids(l), { severity: 'warning' }); };
    const reaches = (a: Item, b: Item) => !over(edgeDistance(a.at, b.part, b.def), a.def.reach!), many = (l: Item[], one: string, more = `${one}s`) => `${l.length} ${l.length === 1 ? one : more}`;
    const controllers = of('controller'), sprinklers = of('sprinkler'), harvesters = of('harvester'), outputs = of('output'), trees = of('tree');
    if (!controllers.length) { warn(all, 'These tree farm parts have no Tree Farm Controller.'); return; }
    const both: Item[] = [], far: Item[] = [], farm = new Map(controllers.map((c) => [c, [] as Item[]]));
    let most = 0;
    for (const p of all) {
      const near = controllers.map((c) => ({ c, away: edgeDistance(c.at, p.part, p.def) })).sort((a, b) => a.away - b.away), inside = near.filter((n) => !over(n.away, n.c.def.reach!));
      farm.get(near[0]!.c)!.push(p);
      if (inside.length > 1) both.push(p); else if (!inside.length) { far.push(p); most = Math.max(most, near[0]!.away); }
    }
    if (both.length) this.add('two-controllers', `${many(both, 'tree farm part is', 'tree farm parts are')} in range of two Tree Farm Controllers. Such parts stop working.`, ids(both));
    warn(far, `${many(far, 'part')} of the tree farm ${far.length === 1 ? 'is' : 'are'} up to ${number(Math.ceil(most))} tiles from the controller. It reaches ${controllers[0]!.def.reach} tiles.`);
    const dry = trees.filter((t) => !sprinklers.some((s) => reaches(s, t))), left = trees.filter((t) => !harvesters.some((h) => reaches(h, t))), stuck = harvesters.filter((h) => !outputs.some((o) => reaches(h, o)));
    warn(dry, `${many(dry, 'tree')} ${dry.length === 1 ? 'is' : 'are'} not in range of a Tree Farm Sprinkler, so ${dry.length === 1 ? 'it does' : 'they do'} not grow.`);
    warn(left, `${many(left, 'tree')} ${left.length === 1 ? 'is' : 'are'} not in range of a Farm Harvester, so ${left.length === 1 ? 'it is' : 'they are'} not cut.`);
    warn(stuck, `${many(stuck, 'Farm Harvester has', 'Farm Harvesters have')} no Tree Farm Output in range.`);
    const watered = new Set(this.layout.connections.map((c) => c.to.part));
    for (const parts of farm.values()) {
      const s = parts.filter((p) => p.role === 'sprinkler'), tanks = parts.filter((p) => p.role === 'tank'), need = Math.ceil(s.length / RULES.sprinklersPerTank.value);
      if (tanks.length < need) warn(s, `${many(s, 'sprinkler')} of this tree farm need${s.length === 1 ? 's' : ''} ${need} Tree Farm Water Tank${need === 1 ? '' : 's'}, and there ${tanks.length === 1 ? 'is' : 'are'} ${tanks.length}.`);
      else if (s.length && !tanks.some((t) => watered.has(t.part.id))) warn(tanks, 'No Tree Farm Water Tank of this farm gets water.');
    }
  }

  find(ref: PortRef, type: 'product' | 'power', where: Partial<Problem>) {
    const placed = this.placed.get(ref.part);
    // A part that could not be placed is already reported.
    if (!placed) {
      if (!this.layout.parts.some((p) => p.id === ref.part)) this.add('unknown-part', `A connection uses a part that is not in the layout.`, [ref.part], where);
      return;
    }
    const port = findPort(placed.def, ref.port);
    if (!port || port.type !== type) {
      this.add('unknown-port', `${placed.def.name} has no such ${type === 'power' ? 'power node' : 'pipe end'}.`, [ref.part], where);
      return;
    }
    return placed;
  }

  incomplete(list: Placed[], where: Partial<Problem>) {
    for (const { part, def } of list) {
      // Poles are reported by their range instead.
      if (def.dataStatus === 'incomplete' && def.kind !== 'pole') this.add('incomplete-part', `The connections of ${def.name} are not mapped yet.`, [part.id], where);
    }
  }

  connection(c: Connection): boolean {
    const where = { connection: c.id };
    const a = this.find(c.from, 'product', where), b = this.find(c.to, 'product', where);
    if (!a || !b) return false;
    const before = this.problems.length;
    const ids = [...new Set([a.part.id, b.part.id])];
    const endsA = placedEnds(a.part, a.def), endsB = placedEnds(b.part, b.def);
    const from = endsA.find((e) => e.port.id === c.from.port)!, to = endsB.find((e) => e.port.id === c.to.port)!;
    this.incomplete([a, b], where);
    if (from.port.direction === 'input') this.add('wrong-direction', `This end of ${a.def.name} is an input, so nothing comes out of it.`, [a.part.id], where);
    if (to.port.direction === 'output') this.add('wrong-direction', `This end of ${b.def.name} is an output, so nothing can go in.`, [b.part.id], where);
    if (typeName(from.port) !== typeName(to.port)) {
      this.add('wrong-pipe-type', `${a.def.name} has ${typeName(from.port)} here and ${b.def.name} has ${typeName(to.port)}. Only the same type connects.`, ids, where);
    }
    if (a !== b) {
      if (!endsA.some((x) => endsB.some((y) => endsTouch(x, y)))) {
        this.add('not-touching', `${a.def.name} and ${b.def.name} do not touch at any pipe end.`, ids, where);
      }
      const reach = Math.min(...endsB.map((e) => endDistance(from, e)));
      if (over(reach, RULES.outputRange.value)) {
        this.add('output-out-of-range', `The output of ${a.def.name} is ${number(reach)} tiles from the nearest pipe end of ${b.def.name}. The limit is about ${RULES.outputRange.value}.`, ids, where);
      }
    }
    const kind = this.kind(a, from, b, to);
    const { quantum } = this.layout.settings;
    // Ends of one machine always connect, so that is not switched off with quantum piping.
    if (kind !== 'normal' && a !== b && quantum === 'off') {
      this.add('quantum-off', `${a.def.name} to ${b.def.name} needs quantum piping, which is switched off.`, ids, where);
    } else if (kind === 'extreme' && quantum !== 'extreme') {
      this.add('extreme-quantum-off', `${a.def.name} to ${b.def.name} is a long or hidden connection, which needs Extreme quantum piping.`, ids, where);
    }
    return this.problems.length === before;
  }

  kind(a: Placed, from: PipeEnd, b: Placed, to: PipeEnd): ConnectionKind {
    if (a !== b && endsTouch(from, to)) return 'normal';
    const length = endDistance(from, to);
    if (a !== b && length <= RULES.clippedNeighbours.value && this.clipped(a, b)) return 'normal';
    // The two models being joined do not hide each other's ends.
    const hidden = (end: PipeEnd) => end.tiles.some((t) => this.tiles.get(tileKey(t))?.some((e) => e.id !== a.part.id && e.id !== b.part.id));
    return over(length, RULES.simpleQuantumDistance.value) || hidden(from) || hidden(to) ? 'extreme' : 'simple';
  }

  clipped(a: Placed, b: Placed): boolean {
    return partShape(a.def, a.part.rotation).tiles.some((t) => this.tiles.get(tileKey(move(t, a.part)))?.some((e) => e.id === b.part.id));
  }

  flows() {
    interface Load { into: number; out: number; products: Set<string>; connections: string[] }
    const loads = new Map<string, Load & { ref: Placed; lane: string }>();
    const use = (ref: PortRef, c: Connection, way: 'into' | 'out') => {
      const placed = this.placed.get(ref.part);
      const port = placed && findPort(placed.def, ref.port);
      if (!placed || port?.type !== 'product' || !port.lane) return;
      const key = JSON.stringify([ref.part, port.lane]);
      let load = loads.get(key);
      if (!load) loads.set(key, (load = { into: 0, out: 0, products: new Set(), connections: [], ref: placed, lane: port.lane }));
      load[way] += c.flow ?? 0;
      if (c.productId) load.products.add(c.productId);
      load.connections.push(c.id);
    };
    for (const c of this.layout.connections) {
      if (c.flow !== undefined && !(Number.isFinite(c.flow) && c.flow >= 0)) {
        this.add('invalid-amount', 'The flow of this connection is not a valid number.', [c.from.part, c.to.part], { connection: c.id });
        continue;
      }
      use(c.from, c, 'out');
      use(c.to, c, 'into');
    }
    for (const { ref, lane, into, out, products, connections } of loads.values()) {
      const limit = ref.def.lanes?.[lane];
      // What passes through goes in once and out once, so the larger side is the real load.
      const flow = Math.max(into, out);
      if (limit !== undefined && over(flow, limit)) {
        const way = lane === 'straight' ? ' straight on' : lane === 'side' ? ' to the side' : '';
        this.add('too-much-flow', `${ref.def.name} would carry ${number(flow)}/s${way}. Its limit${way && ' there'} is ${number(limit)}/s.`, [ref.part.id], { connection: connections[0]! });
      }
      if (products.size > 1) this.add('mixed-products', `${ref.def.name} would mix ${products.size} products in one lane.`, [ref.part.id], { connection: connections[0]! });
    }
  }

  wire(w: Wire) {
    const where = { wire: w.id };
    const a = this.find(w.from, 'power', where), b = this.find(w.to, 'power', where);
    if (!a || !b) return;
    const ids = [...new Set([a.part.id, b.part.id])];
    const from = placedNodes(a.part, a.def).find((n) => n.port.id === w.from.port)!;
    const to = placedNodes(b.part, b.def).find((n) => n.port.id === w.to.port)!;
    this.incomplete([a, b], where);
    if (w.power !== undefined && !(Number.isFinite(w.power) && w.power >= 0)) this.add('invalid-amount', 'The power of this wire is not a valid number.', ids, where);
    if (from.port.direction === 'input') this.add('wrong-direction', `This node of ${a.def.name} only takes power in.`, [a.part.id], where);
    if (to.port.direction === 'output') this.add('wrong-direction', `This node of ${b.def.name} only gives power out.`, [b.part.id], where);
    if (from.port.power_type !== to.port.power_type) {
      this.add('wrong-voltage', `${a.def.name} is ${from.port.power_type} and ${b.def.name} is ${to.port.power_type}. They cannot be wired together.`, ids, where);
    }
    const poles = [a.def, b.def].filter((d) => d.pole);
    if (poles.length === 2 && !poles.some((d) => d.pole!.anyColor) && from.port.color !== to.port.color) {
      this.add('wrong-color', `Poles only connect nodes of the same colour.`, ids, where);
    }
    const unknown = poles.find((d) => d.pole!.range === null);
    if (unknown) {
      this.add('pole-range-unknown', `The range of the ${unknown.name} is not known yet, so this wire cannot be checked.`, ids, where);
    } else if (poles.length) {
      const range = Math.min(...poles.map((d) => d.pole!.range!));
      const length = distance(from.centre, to.centre);
      if (over(length, range)) this.add('pole-out-of-range', `This wire is ${number(length)} tiles long. The limit is ${number(range)}.`, ids, where);
    } else {
      this.add('pole-range-unknown', 'The range of a wire between two machines without a pole is not known.', ids, { ...where, severity: 'warning' });
    }
  }

  poleLoads() {
    const loads = new Map<string, { ref: Placed; into: number; out: number }>();
    const use = (ref: PortRef, power: number, way: 'into' | 'out') => {
      const placed = this.placed.get(ref.part);
      if (!placed?.def.pole) return;
      const key = JSON.stringify([ref.part, ref.port]);
      let load = loads.get(key);
      if (!load) loads.set(key, (load = { ref: placed, into: 0, out: 0 }));
      load[way] += power;
    };
    for (const w of this.layout.wires) {
      const power = Number.isFinite(w.power) ? w.power! : 0;
      use(w.from, power, 'out');
      use(w.to, power, 'into');
    }
    for (const { ref, into, out } of loads.values()) {
      const power = Math.max(into, out), limit = ref.def.pole!.nodeCapacity;
      if (over(power, limit)) this.add('pole-overloaded', `A node of the ${ref.def.name} would carry ${number(power)} MF/s. Its limit is ${number(limit)} MF/s.`, [ref.part.id]);
    }
  }

  missing() {
    const used = new Set<string>();
    const key = (r: PortRef) => JSON.stringify([r.part, r.port]);
    for (const c of [...this.layout.connections, ...this.layout.wires]) { used.add(key(c.from)); used.add(key(c.to)); }
    for (const { part, def } of this.placed.values()) {
      if (def.kind !== 'machine') continue;
      const isUsed = (port: string) => used.has(key({ part: part.id, port }));
      const products = def.ports.filter((p) => p.type === 'product');
      if (def.dataStatus === 'incomplete' && !def.ports.some((p) => isUsed(p.id))) this.incomplete([{ part, def }], { severity: 'warning' });
      // Only one tank of a tree farm needs water, which `farms` checks.
      const open = def.farm === 'tank' ? [] : products.filter((p) => !isUsed(p.id) && !part.unused?.includes(p.id) && !products.some((o) => (o.alternativeTo === p.id || p.alternativeTo === o.id) && isUsed(o.id)));
      // Two pipe sizes for the same input count once.
      const count = open.filter((p) => !p.alternativeTo || !open.some((o) => o.id === p.alternativeTo)).length;
      if (count) this.add('unconnected-port', `${def.name} has ${count} pipe end${count > 1 ? 's' : ''} not connected.`, [part.id], { severity: 'warning' });
      const needs = def.ports.filter((p) => p.type === 'power' && p.direction === 'input' && (p.power_type === 'MV' || p.power_type === 'HV'));
      if (needs.some((p) => !isUsed(p.id))) this.add('unpowered', `${def.name} is not connected to power.`, [part.id], { severity: 'warning' });
    }
  }

  run() {
    this.place();
    this.overlaps();
    this.spacing();
    this.farms();
    for (const c of this.layout.connections) this.connection(c);
    this.flows();
    for (const w of this.layout.wires) this.wire(w);
    this.poleLoads();
    this.missing();
    return this.problems;
  }
}

/** Checks a whole layout against the game rules in `rules.ts`. */
export const checkLayout = (layout: Layout, catalog: Catalog): Problem[] => new Checker(layout, catalog).run();

export interface Analysis {
  problems: Problem[];
  /** How each connection has to be made in game. Left out when one of its ends does not exist. */
  kinds: Map<string, ConnectionKind>;
  models: number;
}

/** Everything the planner shows about a layout. */
export function analyse(layout: Layout, catalog: Catalog): Analysis {
  const checker = new Checker(layout, catalog);
  const problems = checker.run();
  const kinds = new Map<string, ConnectionKind>();
  for (const c of layout.connections) {
    const a = checker.placed.get(c.from.part), b = checker.placed.get(c.to.part);
    const from = a && placedEnds(a.part, a.def).find((e) => e.port.id === c.from.port);
    const to = b && placedEnds(b.part, b.def).find((e) => e.port.id === c.to.port);
    if (a && b && from && to) kinds.set(c.id, checker.kind(a, from, b, to));
  }
  const models = layout.parts.length * RULES.modelsPerPart.value
    + layout.connections.length * RULES.modelsPerConnection.value + layout.wires.length * RULES.modelsPerWire.value;
  return { problems, kinds, models };
}

/** How a connection between these parts would be made, or null when a rule or a toggle forbids it. */
export function testLink(parts: PlacedPart[], link: Connection, catalog: Catalog, settings: Layout['settings']): ConnectionKind | null {
  const checker = new Checker({ parts, connections: [link], wires: [], settings }, catalog);
  checker.place();
  checker.overlaps();
  if (!checker.connection(link)) return null;
  const a = checker.placed.get(link.from.part)!, b = checker.placed.get(link.to.part)!, end = (p: Placed, port: string) => placedEnds(p.part, p.def).find((e) => e.port.id === port)!;
  return checker.problems.length ? null : checker.kind(a, end(a, link.from.port), b, end(b, link.to.port));
}
