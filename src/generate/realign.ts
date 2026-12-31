import { MOVED_PORTS } from '../data/confirmed';
import { placedEnds } from '../engine/geometry';
import { reconnect } from './repair';
import type { Connection, Layout, PartDef, PlacedPart, Point, PortRef, Side } from '../engine/types';

const STEP: Record<Side, Point> = { top: { x: 0, y: -1 }, right: { x: 1, y: 0 }, bottom: { x: 0, y: 1 }, left: { x: -1, y: 0 } };
const ACROSS: Record<Side, Side> = { top: 'bottom', right: 'left', bottom: 'top', left: 'right' };
const sideOf = (d: Point): Side => (d.x > 0 ? 'right' : d.x < 0 ? 'left' : d.y > 0 ? 'bottom' : 'top');

/**
 * Some machine ends were a tile off in earlier versions of our data. Where a pipe of an older layout still
 * leads to the old spot, this moves its last piece over and makes the piece next to it shorter or longer.
 * A straight stretch in front of the machine moves as a whole, up to its first corner.
 * Where that is not enough, only that pipe is laid again. What still does not fit is counted in `left`,
 * and the checks show it.
 */
export function realign(layout: Layout, catalog: ReadonlyMap<string, PartDef>, id: (prefix: string) => string, skip: (partId: string) => boolean = () => false): { layout: Layout; moved: number; left: number } {
  let now = layout, moved = 0;
  const was = new Map(catalog), again = new Map<string, { id: string; machine: string; port: string }>();
  for (const m of layout.parts) {
    const def = catalog.get(m.partId);
    if (!def || skip(m.partId)) continue;
    for (const [port, at] of Object.entries(MOVED_PORTS[m.partId] ?? {})) {
      const old = { ...def, ports: def.ports.map((p) => (p.id === port ? { ...p, ...at } : p)) } as PartDef;
      const before = was.get(m.partId)!;
      was.set(m.partId, { ...before, ports: before.ports.map((p) => (p.id === port ? { ...p, ...at } as typeof p : p)) });
      const spot = (d: PartDef) => { const e = placedEnds(m, d).find((q) => q.port.id === port)!, s = STEP[e.side]; return { x: e.tiles[0]!.x + s.x, y: e.tiles[0]!.y + s.y, side: e.side }; };
      const from = spot(old), to = spot(def);
      for (const c of now.connections) {
        const mine = c.from.part === m.id && c.from.port === port ? c.to : c.to.part === m.id && c.to.port === port ? c.from : null, last = mine && now.parts.find((p) => p.id === mine.part);
        if (!last || !catalog.has(last.partId) || !placedEnds(last, catalog.get(last.partId)!).some((e) => e.port.id === mine.port && e.tiles.some((t) => t.x === from.x && t.y === from.y))) continue;
        const next = shift(now, last, from, to, catalog, id) ?? slide(now, last, from, to, catalog, id);
        if (next) { now = next; moved++; } else again.set(c.id, { id: c.id, machine: m.id, port });
      }
    }
  }
  if (!again.size) return { layout: now, moved, left: 0 };
  const fixed = reconnect(now, new Set([...again.values()].map((a) => a.machine)), catalog, was, id).layout, parts = new Map(fixed.parts.map((p) => [p.id, p]));
  const meets = (a: { machine: string; port: string }) => {
    const m = parts.get(a.machine)!, e = placedEnds(m, catalog.get(m.partId)!).find((q) => q.port.id === a.port)!, s = STEP[e.side], x = e.tiles[0]!.x + s.x, y = e.tiles[0]!.y + s.y;
    return fixed.connections.some((c) => { const o = c.from.part === m.id && c.from.port === a.port ? c.to : c.to.part === m.id && c.to.port === a.port ? c.from : null, p = o && parts.get(o.part), d = p && catalog.get(p.partId); return !!d && placedEnds(p, d).some((q) => q.port.id === o.port && q.side === ACROSS[e.side] && q.tiles.some((t) => t.x === x && t.y === y)); });
  };
  const good = [...again.values()].filter(meets).length;
  return good ? { layout: fixed, moved: moved + good, left: again.size - good } : { layout: now, moved, left: again.size };
}

/** Moves a turn or junction by one tile, along the pipe that it is part of. Null when there is no simple way. */
function shift(l: Layout, last: PlacedPart, from: Point & { side: Side }, to: Point, catalog: ReadonlyMap<string, PartDef>, id: (prefix: string) => string): Layout | null {
  const kind = /^(.+)_(turn|junction|section)$/.exec(last.partId)?.[1], d = { x: to.x - from.x, y: to.y - from.y }, on = sideOf(d), def = catalog.get(last.partId);
  if (!kind || !def || Math.abs(d.x) + Math.abs(d.y) !== 1 || l.outside?.some((o) => o.at.part === last.id)) return null;
  const mine = l.connections.filter((c) => c.from.part === last.id || c.to.part === last.id), near = (c: Connection): PortRef => (c.from.part === last.id ? c.from : c.to), far = (c: Connection): PortRef => (c.from.part === last.id ? c.to : c.from);
  const at = (s: Side) => { const e = placedEnds(last, def).find((q) => q.side === s); return e && mine.find((c) => near(c).port === e.port.id); };
  // A pipe that leads straight away from the machine would need more than one piece to change.
  if (at(from.side)) return null;
  const ahead = at(on), behind = at(ACROSS[on]), standing = l.parts.filter((p) => { const f = catalog.get(p.partId); if (!f) return false; const w = p.rotation % 2 ? f.size.y : f.size.x, h = p.rotation % 2 ? f.size.x : f.size.y; return to.x >= p.x && to.x < p.x + w && to.y >= p.y && to.y < p.y + h; });
  let parts = l.parts.map((p) => (p === last ? { ...p, x: to.x, y: to.y } : p)), connections = l.connections;
  const replace = (c: Connection, was: PortRef, is: PortRef) => { connections = connections.map((q) => (q.id === c.id ? { ...q, from: q.from.part === was.part && q.from.port === was.port ? is : q.from, to: q.to.part === was.part && q.to.port === was.port ? is : q.to } : q)); };
  const endAt = (p: PlacedPart, s: Side) => placedEnds(p, catalog.get(p.partId)!).find((e) => e.side === s)!.port.id;
  /** Puts pieces from one end of a connection to the other, in the direction `s`. `c` ends at the first of them. */
  const chain = (c: Connection, end: PortRef, first: Point, lengths: ('short' | 'medium')[], s: Side) => {
    let link = c, x = first.x, y = first.y;
    for (const n of lengths) {
      const size = n === 'short' ? 1 : 2, piece: PlacedPart = { id: id('pipe'), partId: `${kind}_${n}`, x: x - (s === 'left' ? size - 1 : 0), y: y - (s === 'top' ? size - 1 : 0), rotation: s === 'left' || s === 'right' ? 0 : 1 };
      parts = [...parts, piece];
      const a: PortRef = { part: piece.id, port: endAt(piece, ACROSS[s]) }, b: PortRef = { part: piece.id, port: endAt(piece, s) };
      // The connection now stops at the new piece, and another one goes on from there.
      const live = connections.find((q) => q.id === link.id)!, forth = live.to.part === end.part && live.to.port === end.port, more: Connection = { ...live, id: id('c'), from: forth ? b : end, to: forth ? end : b };
      replace(link, end, a);
      connections = [...connections, more];
      link = more; x += STEP[s].x * size; y += STEP[s].y * size;
    }
  };
  // Two turns that only led around to the old spot become one straight piece.
  const second = standing[0];
  if (ahead && !behind && standing.length === 1 && second && second.partId === `${kind}_turn` && second.id === far(ahead).part && !l.outside?.some((o) => o.at.part === second.id)) {
    const away = placedEnds(second, catalog.get(second.partId)!).find((e) => e.side === from.side), rest = away && l.connections.find((c) => c.id !== ahead.id && [c.from, c.to].some((r) => r.part === second.id && r.port === away.port.id)), own = at(ACROSS[from.side]);
    if (!away || !rest || !own) return null;
    const straight: PlacedPart = { id: second.id, partId: `${kind}_short`, x: to.x, y: to.y, rotation: d.x ? 1 : 0 };
    parts = l.parts.filter((p) => p !== last).map((p) => (p === second ? straight : p));
    connections = connections.filter((c) => c.id !== ahead.id);
    replace(own, near(own), { part: second.id, port: endAt(straight, ACROSS[from.side]) });
    replace(rest, { part: second.id, port: away.port.id }, { part: second.id, port: endAt(straight, from.side) });
    return { ...l, parts, connections };
  }
  if (ahead) {
    // The straight piece in front gets a tile shorter.
    const next = far(ahead), p = standing[0], f = p && catalog.get(p.partId), length = f?.size.x ?? 0;
    if (standing.length !== 1 || !p || p.id !== next.part || !new RegExp(`^${kind}_(short|medium|long)$`).test(p.partId) || (p.rotation % 2 === 0) !== (d.x !== 0) || l.outside?.some((o) => o.at.part === p.id)) return null;
    const beyond = l.connections.find((c) => c.id !== ahead.id && (c.from.part === p.id || c.to.part === p.id));
    if (!beyond) return null;
    const goal = beyond.from.part === p.id ? beyond.to : beyond.from;
    parts = parts.filter((q) => q.id !== p.id);
    connections = connections.filter((c) => c.id !== beyond.id);
    replace(ahead, next, goal);
    chain(connections.find((c) => c.id === ahead.id)!, goal, { x: to.x + d.x, y: to.y + d.y }, length === 4 ? ['medium', 'short'] : length === 2 ? ['short'] : [], on);
  } else if (standing.length) return null;
  if (behind) chain(behind, far(behind), from, ['short'], ACROSS[on]);
  return { ...l, parts, connections };
}

/** Moves the straight pieces that lead away from the machine sideways by one tile, together with the corner that they end in. Null when there is no simple way. */
function slide(l: Layout, last: PlacedPart, from: Point & { side: Side }, to: Point, catalog: ReadonlyMap<string, PartDef>, id: (prefix: string) => string): Layout | null {
  const kind = /^(.+)_(short|medium|long)$/.exec(last.partId)?.[1], d = { x: to.x - from.x, y: to.y - from.y }, out = STEP[from.side], run = new Set<PlacedPart>();
  if (!kind || Math.abs(d.x) + Math.abs(d.y) !== 1 || d.x * out.x + d.y * out.y) return null;
  const tiles = (p: PlacedPart) => { const { size } = catalog.get(p.partId)!, w = p.rotation % 2 ? size.y : size.x, h = p.rotation % 2 ? size.x : size.y; return Array.from({ length: w * h }, (_, i) => ({ x: p.x + (i % w), y: p.y + Math.floor(i / w) })); };
  let piece = last, x = from.x, y = from.y;
  while (new RegExp(`^${kind}_(short|medium|long)$`).test(piece.partId)) {
    const all = tiles(piece), ends = placedEnds(piece, catalog.get(piece.partId)!), far = ends.find((e) => e.side === from.side);
    if (run.has(piece) || !far || !all.some((t) => t.x === x && t.y === y) || l.outside?.some((o) => o.at.part === piece.id)) return null;
    run.add(piece);
    const c = l.connections.filter((q) => [q.from, q.to].some((r) => r.part === piece.id && r.port === far.port.id));
    if (c.length !== 1) return null;
    const goal = c[0]!.from.part === piece.id ? c[0]!.to : c[0]!.from, next = l.parts.find((p) => p.id === goal.part);
    if (!next || !catalog.has(next.partId)) return null;
    x += out.x * all.length; y += out.y * all.length; piece = next;
  }
  if (!placedEnds(piece, catalog.get(piece.partId)!).some((e) => e.side === ACROSS[from.side] && e.tiles.some((t) => t.x === x && t.y === y))) return null;
  const goals = new Set([...run].flatMap((p) => tiles(p).map((t) => `${t.x + d.x},${t.y + d.y}`)));
  if (l.parts.some((p) => !run.has(p) && catalog.has(p.partId) && tiles(p).some((t) => goals.has(`${t.x},${t.y}`)))) return null;
  return shift({ ...l, parts: l.parts.map((p) => (run.has(p) ? { ...p, x: p.x + d.x, y: p.y + d.y } : p)) }, piece, { x, y, side: from.side }, { x: x + d.x, y: y + d.y }, catalog, id);
}
