import { forksOf, moveForks } from '../engine/fork';
import { distance, endDistance, endsTouch, findPort, partShape, placedEnds, placedNodes } from '../engine/geometry';
import { RULES } from '../engine/rules';
import type { Connection, Layout, Outside, PartDef, PlacedPart, Point, PortRef, ProductType, Report, Wire } from '../engine/types';
import { frontOf } from './generate';
import { buildPipes, openLarge, openPipe, SIDES, tilesOf } from './pipes';
import { powerUp, type Demand } from './power';
import { lockedParts } from './netlist';
import { Router, type Dir, type Net, type Pass, type Terminal } from './router';

type Catalog = ReadonlyMap<string, PartDef>;
/** Pieces that only lead a pipe on. Converters and valves stay where they are. */
const PIECE = /_(short|medium|long|turn|junction|section|intersection|passthrough)$/;
const MARGIN = 12;
const refKey = (r: PortRef) => `${r.part}/${r.port}`;

/** Far less than anything really carries. */
const TRACE = 1e-4;

export interface Repair { layout: Layout; rerouted: number; rewired: number; report: Report[] }

/**
 * Repairs pipes and wires after parts were moved. Only networks that lead to a moved part, or that a
 * moved part now stands on, are laid again. Everything else stays exactly as it is.
 */
export function repair(before: Layout, after: Layout, picked: ReadonlySet<string>, catalog: Catalog, id: (prefix: string) => string): Repair {
  const { layout: moved, ids } = moveForks(before, after, picked, catalog);
  const same: Repair = { layout: moved, rerouted: 0, rewired: 0, report: [] };
  const def = (p: PlacedPart) => catalog.get(p.partId);
  const isPiece = (p: PlacedPart) => def(p)?.kind === 'pipe' && PIECE.test(p.partId);
  // Moving only pipes is drawing by hand, and nothing should undo that.
  if (!moved.parts.some((p) => ids.has(p.id) && def(p) && !isPiece(p))) return same;
  const pipes = rerouteAfter(before, moved, ids, catalog, isPiece, id);
  const power = rewireAfter(pipes.layout, ids, catalog, id);
  return { layout: power.layout, rerouted: pipes.count, rewired: power.count, report: [...pipes.report, ...power.report] };
}

/** Lays the pipes again that led to ends of these machines as they were in `was`, and that miss them now. */
export function reconnect(layout: Layout, ids: ReadonlySet<string>, catalog: Catalog, was: Catalog, id: (prefix: string) => string): { layout: Layout; count: number } {
  return rerouteAfter(layout, layout, ids, catalog, (p) => catalog.get(p.partId)?.kind === 'pipe' && PIECE.test(p.partId), id, was);
}

/** Takes out the pipes that begin where these connections begin, and puts the connections in their place. */
export function relink(layout: Layout, links: Connection[], catalog: Catalog, id: (prefix: string) => string): Layout {
  const { layout: next } = rerouteAfter(layout, layout, new Set(), catalog, (p) => catalog.get(p.partId)?.kind === 'pipe' && PIECE.test(p.partId), id, undefined, new Set(links.map((c) => refKey(c.from))));
  return next === layout ? layout : { ...next, connections: [...next.connections, ...links] };
}

/** One pipe that runs through a piece: from machine or valve to machine or valve. An intersection has two. */
export interface PipeRun { /** Piece and lane, for `editPipe`. */ lane: string; product: string | null; parts: string[] }

export function pipesAt(layout: Layout, catalog: Catalog, part: string): PipeRun[] {
  const parts = new Map(layout.parts.map((p) => [p.id, p])), own = parts.get(part), def = own && catalog.get(own.partId);
  if (!def || def.kind !== 'pipe' || !PIECE.test(def.id)) return [];
  const laneOf = (r: PortRef): string | null => {
    const p = parts.get(r.part), d = p && catalog.get(p.partId), port = d && findPort(d, r.port);
    return !d || d.kind !== 'pipe' || !PIECE.test(d.id) ? null : `${r.part}|${d.joinedLanes || port?.type !== 'product' ? '' : (port.lane ?? '')}`;
  };
  const next = new Map<string, Connection[]>();
  for (const c of layout.connections) for (const k of new Set([laneOf(c.from), laneOf(c.to)])) if (k) { const l = next.get(k); if (l) l.push(c); else next.set(k, [c]); }
  return [...new Set(def.ports.map((p) => laneOf({ part, port: p.id })!))].map((lane) => {
    const seen = new Set([lane]);
    let product: string | null = null;
    for (const k of seen) for (const c of next.get(k) ?? []) { product ??= c.productId ?? null; for (const n of [laneOf(c.from), laneOf(c.to)]) if (n) seen.add(n); }
    return { lane, product, parts: [...new Set([...seen].map((k) => k.slice(0, k.lastIndexOf('|'))))] };
  });
}

/**
 * Lays one pipe again, or takes it out. Pipes that cross it stay as they are. Pieces that are not connected
 * to anything only give way when there is no other way, and `loose` counts them.
 */
export function editPipe(layout: Layout, catalog: Catalog, lane: string, way: 'again' | 'remove', id: (prefix: string) => string): { layout: Layout; report: Report[]; loose: number } {
  const edit = (from: Layout) => rerouteAfter(from, from, new Set(), catalog, (p) => catalog.get(p.partId)?.kind === 'pipe' && PIECE.test(p.partId), id, undefined, undefined, { lane, drop: way === 'remove' });
  // A pipe that cannot be laid is better left where it was.
  const { layout: next, report } = edit(layout);
  if (!report.length) return { layout: next, report, loose: 0 };
  const fixed = lockedParts(layout, catalog), used = new Set([...layout.connections.flatMap((c) => [c.from.part, c.to.part]), ...(layout.outside ?? []).map((o) => o.at.part), lane.slice(0, lane.lastIndexOf('|'))]);
  const spots = new Map<string, PlacedPart>(), tiles = (p: PlacedPart) => tilesOf(p, catalog.get(p.partId)!);
  for (const p of layout.parts) if (!used.has(p.id) && !fixed.has(p.id) && catalog.get(p.partId)?.kind === 'pipe' && PIECE.test(p.partId)) for (const t of tiles(p)) spots.set(`${t.x},${t.y}`, p);
  if (!spots.size) return { layout, report, loose: 0 };
  const loose = new Set(spots.values()), free = edit({ ...layout, parts: layout.parts.filter((p) => !loose.has(p)) });
  if (free.report.length) return { layout, report, loose: 0 };
  // Whatever hangs together with a piece in the way goes with it. The rest comes back.
  const old = new Set(layout.parts), gone = new Set<PlacedPart>();
  for (const p of free.layout.parts) if (!old.has(p) && catalog.has(p.partId)) for (const t of tiles(p)) { const hit = spots.get(`${t.x},${t.y}`); if (hit) gone.add(hit); }
  for (const p of gone) for (const t of tiles(p)) for (const [dx, dy] of [[0, -1], [1, 0], [0, 1], [-1, 0]] as const) { const hit = spots.get(`${t.x + dx},${t.y + dy}`); if (hit) gone.add(hit); }
  return { layout: { ...free.layout, parts: [...free.layout.parts, ...[...loose].filter((p) => !gone.has(p))] }, report: [], loose: gone.size };
}

function rerouteAfter(before: Layout, moved: Layout, ids: ReadonlySet<string>, catalog: Catalog, isPipe: (p: PlacedPart) => boolean, id: (prefix: string) => string, was?: Catalog, without?: ReadonlySet<string>, pick?: { lane: string; drop: boolean }): { layout: Layout; count: number; report: Report[] } {
  const parts = new Map(moved.parts.map((p) => [p.id, p])), old = new Map(before.parts.map((p) => [p.id, p])), forks = forksOf(moved, catalog), isPiece = (p: PlacedPart) => !forks.has(p.id) && isPipe(p);
  const defOf = (p: PlacedPart) => catalog.get(p.partId)!;
  const endOf = (map: Map<string, PlacedPart>, r: PortRef) => { const p = map.get(r.part), d = p && (map === old && was ? was : catalog).get(p.partId); return p && d && placedEnds(p, d).find((e) => e.port.id === r.port); };
  const meets = (map: Map<string, PlacedPart>, c: Connection) => {
    const a = endOf(map, c.from), b = endOf(map, c.to);
    if (!a || !b) return false;
    const [dx, dy] = [[0, -1], [1, 0], [0, 1], [-1, 0]][SIDES.indexOf(a.side)]!;
    return b.side === SIDES[(SIDES.indexOf(a.side) + 2) % 4] && a.tiles.some((t) => b.tiles.some((u) => u.x === t.x + dx! && u.y === t.y + dy!));
  };
  // A network is what one lane of pipe pieces reaches through other pieces.
  const parent = new Map<string, string>();
  const root = (k: string): string => { const p = parent.get(k); if (p === undefined || p === k) return k; const r = root(p); parent.set(k, r); return r; };
  const laneOf = (r: PortRef): string | null => {
    const p = parts.get(r.part);
    if (!p || !catalog.has(p.partId) || !isPiece(p)) return null;
    const port = findPort(defOf(p), r.port);
    return `${p.id}|${defOf(p).joinedLanes ? '' : port?.type === 'product' ? (port.lane ?? '') : ''}`;
  };
  const join = (a: string, b: string) => { const x = root(a), y = root(b); parent.set(x, x); if (x !== y) parent.set(y, x); };
  for (const c of moved.connections) { const a = laneOf(c.from), b = laneOf(c.to); if (a) join(a, b ?? a); if (b) join(b, a ?? b); }

  /** Whether a link between ends that do not meet is still possible, as with quantum piping. */
  const reaches = (map: Map<string, PlacedPart>, c: Connection) => {
    const a = map.get(c.from.part), b = map.get(c.to.part), end = endOf(map, c.from);
    if (!a || !b || !end || a === b) return true;
    const from = placedEnds(a, defOf(a)), to = placedEnds(b, defOf(b));
    return from.some((x) => to.some((y) => endsTouch(x, y))) && Math.min(...to.map((y) => endDistance(end, y))) <= RULES.outputRange.value;
  };
  // Networks that no longer fit.
  const broken = new Set<string>(), direct: Connection[] = [];
  for (const c of moved.connections) {
    if (!ids.has(c.from.part) && !ids.has(c.to.part)) continue;
    if (meets(old, c) ? meets(parts, c) : !reaches(old, c) || reaches(parts, c)) continue;
    const a = laneOf(c.from), b = laneOf(c.to);
    if (a) broken.add(root(a)); else if (b) broken.add(root(b)); else direct.push(c);
    if (a && b) broken.add(root(b));
  }
  if (without) for (const c of moved.connections) { const b = laneOf(c.to); if (b && without.has(refKey(c.from))) broken.add(root(b)); }
  if (pick) { join(pick.lane, pick.lane); broken.add(root(pick.lane)); }
  const under = new Set<string>();
  // What lies under a machine that did not move was meant to be there.
  if (!was) for (const p of moved.parts) if (ids.has(p.id) && catalog.has(p.partId)) for (const t of tilesOf(p, defOf(p))) under.add(`${t.x},${t.y}`);
  const lanes = new Map<string, string[]>();
  for (const k of parent.keys()) { const p = k.slice(0, k.lastIndexOf('|')), list = lanes.get(p); if (list) list.push(k); else lanes.set(p, [k]); }
  for (const p of moved.parts) if (!ids.has(p.id) && catalog.has(p.partId) && isPiece(p) && tilesOf(p, defOf(p)).some((t) => under.has(`${t.x},${t.y}`))) for (const k of lanes.get(p.id) ?? []) broken.add(root(k));
  const report: Report[] = [], fixed = lockedParts(moved, catalog);
  for (const net of [...broken]) {
    const stuck = [...lanes].filter(([p, own]) => fixed.has(p) && own.some((k) => root(k) === net)).map(([p]) => p);
    if (stuck.length) { broken.delete(net); report.push({ message: 'Some pipes are locked, so they were not laid again.', parts: stuck }); }
  }
  if (!broken.size && !direct.length) return { layout: moved, count: 0, report };

  // What each of them connects.
  interface End { terminal: Terminal; type: ProductType; width: 1 | 2; amount: number; known: boolean; product: string }
  const ends = new Map<string, End[]>();
  const put = (net: string, e: End) => { const list = ends.get(net); if (list) list.push(e); else ends.set(net, [e]); };
  const nameOf = (r: PortRef) => catalog.get(parts.get(r.part)!.partId)!.name;
  /** Inputs that lie on the same tile as another one, which one pipe feeds together. */
  const shared = new Map<string, { ref: PortRef; amount: number }[]>();
  const terminalAt = (net: string, r: PortRef, way: 'in' | 'out', c: Connection) => {
    const part = parts.get(r.part), d = part && catalog.get(part.partId), port = d && findPort(d, r.port);
    if (!part || port?.type !== 'product') return;
    const { block, side, width } = frontOf(part, d!, r.port);
    const twin = way === 'out' ? ends.get(net)?.find((e) => e.terminal.way === 'out' && e.terminal.ref && e.terminal.key !== refKey(r) && e.terminal.side === side && e.terminal.block?.x === block.x && e.terminal.block.y === block.y) : undefined;
    if (twin) {
      const list = shared.get(twin.terminal.key) ?? [{ ref: twin.terminal.ref!, amount: twin.amount }];
      shared.set(twin.terminal.key, [...list, { ref: r, amount: c.flow ?? 0 }]);
      twin.amount += c.flow ?? 0; twin.known &&= c.flow !== undefined;
      return;
    }
    put(net, { terminal: { key: refKey(r), block, side, ref: r, way, name: nameOf(r) }, type: port.product_type, width, amount: c.flow ?? 0, known: c.flow !== undefined, product: c.productId ?? '' });
  };
  const gone = new Set<string>(direct.map((c) => c.id));
  for (const c of moved.connections) {
    const a = laneOf(c.from), b = laneOf(c.to), net = a ? root(a) : b ? root(b) : null;
    if (!net || !broken.has(net)) continue;
    gone.add(c.id);
    if (without || pick?.drop) continue;
    if (!a) terminalAt(net, c.from, 'in', c);
    if (!b) terminalAt(net, c.to, 'out', c);
  }
  for (const c of direct) { terminalAt(c.id, c.from, 'in', c); terminalAt(c.id, c.to, 'out', c); }
  const outside: Outside[] = [];
  const marks = new Map<string, Outside>();
  for (const o of moved.outside ?? []) {
    const lane = laneOf(o.at), net = lane && root(lane);
    if (!net || !broken.has(net)) { outside.push(o); continue; }
    if (pick?.drop) continue;
    const e = endOf(parts, o.at)!, x = Math.min(...e.tiles.map((t) => t.x)), y = Math.min(...e.tiles.map((t) => t.y)), side = SIDES.indexOf(e.side) as Dir, width = e.port.width >= 2 ? 2 : 1;
    // It stays where it is, unless something stands there now.
    const block = { x: side === 1 ? x + 1 - width : x, y: side === 2 ? y + 1 - width : y };
    const free = !Array.from({ length: width * width }, (_, i) => `${block.x + (i % width)},${block.y + Math.floor(i / width)}`).some((t) => under.has(t));
    marks.set(o.id, o);
    put(net, { terminal: { key: o.id, ...(free ? { block } : {}), side, way: o.way, name: o.name }, type: e.port.product_type, width, amount: o.amount, known: true, product: o.productId ?? '' });
  }

  // Take the old pieces out. Where two networks crossed, the other one goes straight on.
  const kept: PlacedPart[] = [], connections = moved.connections.filter((c) => !gone.has(c.id)).map((c) => ({ ...c }));
  for (const p of moved.parts) {
    const own = lanes.get(p.id) ?? [], lost = own.filter((k) => broken.has(root(k)));
    if (!lost.length) { kept.push(p); continue; }
    const other = own.find((k) => !broken.has(root(k)));
    if (!other) continue;
    if (/_passthrough$/.test(p.partId)) {
      const shape = placedEnds(p, defOf(p)), stays = (lane: string) => own.some((k) => k.endsWith(`|${lane}`) && !broken.has(root(k)));
      const turn = (piece: string, lanes: string[], at: Point, name: string, rotation: PlacedPart['rotation']) => {
        const next: PlacedPart = { id: name, partId: piece, ...at, rotation }, on = new Map(placedEnds(next, catalog.get(piece)!).map((x) => [x.side, x.port.id])), was = new Map(shape.filter((x) => lanes.includes(x.port.lane ?? '')).map((x) => [x.port.id, x.side]));
        const swap = (r: PortRef): PortRef => (r.part === p.id && was.has(r.port) ? { part: name, port: on.get(was.get(r.port)!)! } : r);
        for (const c of connections) { c.from = swap(c.from); c.to = swap(c.to); }
        for (const [i, o] of outside.entries()) outside[i] = { ...o, at: swap(o.at) };
        kept.push(next);
      };
      if (stays('main')) {
        // Without anything that runs through it, a plain pipe does.
        if (stays('small_1') || stays('small_2')) kept.push(p); else turn('pipe_large_4_long', ['main'], { x: p.x, y: p.y }, p.id, p.rotation);
      } else for (const lane of ['small_1', 'small_2']) if (stays(lane)) {
        const ends = shape.filter((x) => x.port.lane === lane), tiles = ends.flatMap((x) => x.tiles), style = ends[0]!.port.product_type === 'Item' ? 'item' : 'fluid';
        turn(`pipe_${style}_3_medium`, [lane], { x: Math.min(...tiles.map((t) => t.x)), y: Math.min(...tiles.map((t) => t.y)) }, id('p'), p.rotation % 2 ? 0 : 1);
      }
      continue;
    }
    const lane = other.slice(other.lastIndexOf('|') + 1), e = placedEnds(p, defOf(p)).find((x) => (x.port.lane ?? '') === lane)!, large = e.port.width >= 2;
    // Where the other pipe turns or shares the tile, the intersection stays.
    const sides = placedEnds(p, defOf(p)).filter((x) => (x.port.lane ?? '') === lane), at = connections.filter((c) => [c.from, c.to].some((r) => r.part === p.id));
    if (at.some((c) => !meets(parts, c)) || at.filter((c) => [c.from, c.to].some((r) => r.part === p.id && sides.some((x) => x.port.id === r.port))).length > 2) { kept.push(p); continue; }
    const straight: PlacedPart = { id: p.id, partId: large ? 'pipe_large_4_medium' : `pipe_${e.port.product_type === 'Item' ? 'item' : 'fluid'}_3_short`, x: p.x, y: p.y, rotation: e.side === 'left' || e.side === 'right' ? 0 : 1 };
    const portOn = new Map(placedEnds(straight, catalog.get(straight.partId)!).map((x) => [x.side, x.port.id])), was = new Map(placedEnds(p, defOf(p)).map((x) => [x.port.id, x.side]));
    const swap = (r: PortRef): PortRef => (r.part === p.id ? { part: p.id, port: portOn.get(was.get(r.port)!)! } : r);
    for (const c of connections) { c.from = swap(c.from); c.to = swap(c.to); }
    for (const [i, o] of outside.entries()) if (o.at.part === p.id) outside[i] = { ...o, at: swap(o.at) };
    kept.push(straight);
  }

  // The grid, with everything that stays.
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const tiles = new Map(kept.filter((p) => catalog.has(p.partId)).map((p) => [p, tilesOf(p, defOf(p))]));
  for (const list of tiles.values()) for (const t of list) { x0 = Math.min(x0, t.x); y0 = Math.min(y0, t.y); x1 = Math.max(x1, t.x); y1 = Math.max(y1, t.y); }
  const offset: Point = { x: x0 - MARGIN, y: y0 - MARGIN }, router = new Router(x1 - x0 + 1 + 2 * MARGIN, y1 - y0 + 1 + 2 * MARGIN);
  let standing = 0;
  // Straight large pipes that lie in one line are one pipe, as a passthrough can stand anywhere on it.
  const line = new Map<string, number>(), straights = new Map([...tiles.keys()].filter((p) => !fixed.has(p.id) && /^pipe_large_4_(short|medium|long)$/.test(p.partId)).map((p) => [p.id, p]));
  if (straights.size) {
    const next = new Map<string, string[]>(), join = (a: string, b: string) => { const l = next.get(a); if (l) l.push(b); else next.set(a, [b]); };
    for (const c of connections) { const a = straights.get(c.from.part), b = straights.get(c.to.part); if (a && b && a.rotation % 2 === b.rotation % 2 && meets(new Map([[a.id, a], [b.id, b]]), c)) { join(a.id, b.id); join(b.id, a.id); } }
    for (const start of straights.keys()) { if (line.has(start)) continue; const n = ++standing, open = [start]; line.set(start, n); for (const k of open) for (const o of next.get(k) ?? []) if (!line.has(o)) { line.set(o, n); open.push(o); } }
  }
  let piece = 0;
  for (const [p, list] of tiles) {
    // Only tier 3 and large pipes have intersections that fit in.
    const straight = !fixed.has(p.id) && /_(3|4)_(short|medium|long)$/.test(p.partId);
    const n = straight ? (line.get(p.id) ?? ++standing) : 0;
    piece++;
    for (const t of list) if (straight) router.fix(n, t.x - offset.x, t.y - offset.y, p.rotation % 2 === 0, p.partId.includes('large') ? 2 : 1, piece); else router.block(t.x - offset.x, t.y - offset.y);
  }

  for (const a of moved.areas ?? []) for (let y = Math.max(a.y, offset.y); y < Math.min(a.y + a.height, offset.y + router.h); y++) for (let x = Math.max(a.x, offset.x); x < Math.min(a.x + a.width, offset.x + router.w); x++) router.block(x - offset.x, y - offset.y);

  const nets: Net[] = [], products = new Map<number, { product: string; known: boolean }>();
  for (const list of ends.values()) {
    const first = list[0]!, net: Net = { id: nets.length + 1, width: first.width, type: first.type, product: first.product, terminals: new Map(), edges: [] };
    for (const e of list) { const { block } = e.terminal; net.terminals.set(e.terminal.key, { ...e.terminal, ...(block ? { block: { x: block.x - offset.x, y: block.y - offset.y } } : {}) }); }
    const place = (e: End) => e.terminal.block ?? { x: Infinity, y: Infinity }, sort = (a: End, b: End) => place(a).y - place(b).y || place(a).x - place(b).x;
    const from = list.filter((e) => e.terminal.way === 'in').sort(sort), to = list.filter((e) => e.terminal.way === 'out').sort(sort);
    if (!from.length || !to.length) continue;
    if (list.every((e) => e.known)) {
      const left = to.map((e) => e.amount);
      let j = 0;
      for (const e of from) for (let rest = e.amount; rest > 1e-6 && j < to.length;) {
        const amount = Math.min(rest, left[j]!);
        if (amount > 1e-6) net.edges.push({ from: e.terminal.key, to: to[j]!.terminal.key, amount });
        rest -= amount; left[j]! -= amount;
        if (left[j]! <= 1e-6) j++;
      }
    }
    // Without amounts, everything is simply joined. A trace of flow still tells which way each pipe goes.
    const trace = list.every((e) => e.known) ? 0 : TRACE;
    for (const e of to) if (!net.edges.some((x) => x.to === e.terminal.key)) net.edges.push({ from: from[0]!.terminal.key, to: e.terminal.key, amount: trace });
    for (const e of from) if (!net.edges.some((x) => x.from === e.terminal.key)) net.edges.push({ from: e.terminal.key, to: to[0]!.terminal.key, amount: trace });
    nets.push(net);
    products.set(net.id, { product: first.product, known: list.every((e) => e.known) });
  }
  router.run(nets, 2);
  const pass = (list: Pass[]) => openLarge(kept, connections, list, offset, catalog, id, outside);
  const cross = (x: number, y: number, other: ProductType): PlacedPart => {
    const at = { x: x + offset.x, y: y + offset.y }, target = kept.find((p) => isPiece(p) && tilesOf(p, defOf(p)).some((t) => t.x === at.x && t.y === at.y))!;
    return openPipe(kept, connections, target, at, other, catalog, id, outside);
  };
  const built = buildPipes(router, nets, catalog, offset, id, { cross, pass });
  for (const o of built.outside) {
    if (o.amount < 100 * TRACE) o.amount = 0;
    // The mark keeps its name and place in the list.
    const mark = [...marks.values()].find((m) => m.name === o.name && m.way === o.way && Math.abs(m.amount - o.amount) < 1e-3);
    if (mark) marks.delete(mark.id);
    outside.push({ ...(mark ?? o), at: o.at });
  }
  const plain = new Set(nets.filter((n) => !products.get(n.id)!.known).map((n) => n.product));
  const split = built.connections.flatMap((c) => shared.get(refKey(c.to))?.map((e, i) => ({ ...c, id: i ? id('k') : c.id, to: e.ref, flow: e.amount })) ?? [c]);
  const fresh = split.map(({ productId, flow, ...c }) => ({ ...c, ...(productId ? { productId } : {}), ...(flow !== undefined && !(flow < 100 * TRACE && plain.has(productId ?? '')) ? { flow } : {}) }));
  for (const n of nets) for (const e of router.failed.get(n.id) ?? []) {
    const a = n.terminals.get(e.from)!, b = n.terminals.get(e.to)!;
    report.push({ message: `${a.ref ? a.name : 'Outside'} to ${b.ref ? b.name : 'outside'}: no way was found for the new pipe.`, parts: [a, b].flatMap((t) => (t.ref ? [t.ref.part] : [])) });
  }
  return { layout: { ...moved, parts: [...kept, ...built.parts], connections: [...connections, ...fresh], ...(moved.outside ? { outside } : {}) }, count: nets.length, report };
}

/** Gives moved machines and poles new wires where the old ones became too long. */
function rewireAfter(layout: Layout, ids: ReadonlySet<string>, catalog: Catalog, id: (prefix: string) => string): { layout: Layout; count: number; report: Report[] } {
  const parts = new Map(layout.parts.map((p) => [p.id, p])), centre = new Map<string, Point>();
  const node = (r: PortRef): Point | undefined => { const k = refKey(r); let c = centre.get(k); if (!c) { const p = parts.get(r.part), d = p && catalog.get(p.partId); c = p && d && placedNodes(p, d).find((n) => n.port.id === r.port)?.centre; if (c) centre.set(k, c); } return c; };
  const pole = (r: PortRef) => catalog.get(parts.get(r.part)?.partId ?? '')?.pole;
  const reaches = (a: PortRef, b: PortRef) => { const p = node(a), q = node(b), r = [pole(a)?.range, pole(b)?.range].filter((x) => x !== undefined && x !== null); return !!p && !!q && r.length > 0 && distance(p, q) <= Math.min(...r) + 1e-6; };
  let wires = layout.wires.map((w) => ({ ...w })), outside = (layout.outside ?? []).map((o) => ({ ...o }));
  const cut = wires.filter((w) => (ids.has(w.from.part) || ids.has(w.to.part)) && (pole(w.from)?.range || pole(w.to)?.range) && !reaches(w.from, w.to));
  if (!cut.length) return { layout, count: 0, report: [] };
  wires = wires.filter((w) => !cut.includes(w));
  /** Adds to everything between a node and where its power comes in or goes out. Tests first, when `limit` is set. */
  const along = (start: PortRef, amount: number, way: 'in' | 'out', limit: boolean): boolean => {
    const seen = new Set<string>();
    for (let at: PortRef | undefined = start; at && !seen.has(refKey(at));) {
      const here = refKey(at);
      seen.add(here);
      if (limit) {
        const load = wires.reduce((s, w) => (refKey(way === 'in' ? w.from : w.to) === here ? s + (w.power ?? 0) : s), 0);
        if (load + amount > (pole(at)?.nodeCapacity ?? 0)) return false;
      }
      const up: Wire | undefined = wires.find((w) => refKey(way === 'in' ? w.to : w.from) === here && pole(way === 'in' ? w.from : w.to));
      const mark = outside.find((o) => o.power && refKey(o.at) === here);
      if (!limit) { if (up?.power !== undefined) up.power += amount; if (!up && mark) mark.amount = Math.max(0, mark.amount + amount); }
      at = up && (way === 'in' ? up.from : up.to);
    }
    return true;
  };
  const demands: Demand[] = [], taken = new Set<string>();
  for (const w of cut) {
    const a = pole(w.from), b = pole(w.to), amount = w.power ?? 0;
    if (a && b) {
      // The part of the network behind this wire gets a supply point of its own.
      const way = layout.outside?.some((o) => o.power && o.way === 'out' && refKey(o.at) === refKey(w.to)) || (!wires.some((x) => refKey(x.to) === refKey(w.from) && pole(x.from)) && wires.some((x) => refKey(x.to) === refKey(w.from) && !pole(x.from))) ? 'out' : 'in';
      const rest = way === 'in' ? w.to : w.from, main = way === 'in' ? w.from : w.to, port = findPort(catalog.get(parts.get(rest.part)!.partId)!, rest.port);
      along(main, -amount, way, false);
      const type = port?.type === 'power' && port.power_type === 'HV' ? 'HV' : 'MV';
      if (layout.outside) outside.push({ id: id('o'), at: rest, way, name: `${type} power`, amount, power: type });
      continue;
    }
    const way = a ? 'in' : 'out', user = a ? w.to : w.from, from = a ? w.from : w.to;
    along(from, -amount, way, false);
    const part = parts.get(user.part), d = part && catalog.get(part.partId), port = d && findPort(d, user.port), at = node(user);
    if (!d || !at || port?.type !== 'power') continue;
    demands.push({ at: user, centre: at, amount, type: port.power_type === 'HV' ? 'HV' : 'MV', way, name: d.name });
  }
  // Nearest pole that already serves the same purpose and still has room.
  const nodes = new Map<string, { ref: PortRef; way: 'in' | 'out' }>();
  for (const w of wires) { if (pole(w.from)) nodes.set(refKey(w.from), { ref: w.from, way: pole(w.to) ? (nodes.get(refKey(w.from))?.way ?? 'in') : 'in' }); if (pole(w.to) && !pole(w.from)) nodes.set(refKey(w.to), { ref: w.to, way: 'out' }); }
  const open: Demand[] = [];
  for (const d of demands) {
    const near = [...nodes.values()].filter((n) => {
      const port = findPort(catalog.get(parts.get(n.ref.part)!.partId)!, n.ref.port);
      return n.way === d.way && port?.type === 'power' && port.power_type === d.type && reaches(n.ref, d.at);
    }).sort((p, q) => distance(node(p.ref)!, d.centre) - distance(node(q.ref)!, d.centre)).find((n) => along(n.ref, d.amount, d.way, true));
    if (!near) { open.push(d); continue; }
    along(near.ref, d.amount, d.way, false);
    wires.push({ id: id('w'), from: d.way === 'in' ? near.ref : d.at, to: d.way === 'in' ? d.at : near.ref, power: d.amount });
  }
  // Poles nobody uses any more keep standing, as the user may have placed them.
  let extra: PlacedPart[] = [], report: Report[] = [];
  if (open.length) {
    let x0 = Infinity, y0 = Infinity;
    for (const p of layout.parts) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); }
    const dx = x0 - 30, dy = y0 - 30;
    for (const p of layout.parts) { const d = catalog.get(p.partId); if (d) for (const t of partShape(d, p.rotation).tiles) taken.add(`${t.x + p.x - dx},${t.y + p.y - dy}`); }
    for (const a of layout.areas ?? []) for (let y = a.y; y < a.y + a.height; y++) for (let x = a.x; x < a.x + a.width; x++) taken.add(`${x - dx},${y - dy}`);
    const made = powerUp(open.map((d) => ({ ...d, centre: { x: d.centre.x - dx, y: d.centre.y - dy } })), taken, { width: 1e6, height: 1e6 }, catalog, id);
    extra = made.parts.map((p) => ({ ...p, x: p.x + dx, y: p.y + dy }));
    wires.push(...made.wires);
    if (layout.outside) outside.push(...made.outside);
    report = made.report;
  }
  outside = outside.filter((o) => !o.power || o.amount > 1e-6);
  return { layout: { ...layout, parts: [...layout.parts, ...extra], wires, ...(layout.outside ? { outside } : {}) }, count: cut.length, report };
}
