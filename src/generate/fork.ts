import { portTiles } from '../engine/geometry';
import type { PartDef, ProductPort, Side } from '../engine/types';
import type { Assembled } from './farm';

type Catalog = ReadonlyMap<string, PartDef>;
const FORK = 'pipe_fluid_3_intersection';
const STEP: Record<Side, [number, number]> = { top: [0, -1], right: [1, 0], bottom: [0, 1], left: [-1, 0] };
const BACK: Record<Side, Side> = { top: 'bottom', right: 'left', bottom: 'top', left: 'right' };
/** The two pipes that take the place of one end. */
export const branches = (port: string) => [`${port}~a`, `${port}~b`];

/**
 * A machine with an intersection in front of each of these ends, as if it were one machine. One lane goes straight
 * on, the other to a side. Null when a pipe has no room to leave. `busy` are the other ends in use.
 */
export function buildForks(base: PartDef, double: ProductPort[], busy: ProductPort[], catalog: Catalog, name: string): Assembled | null {
  const cross = catalog.get(FORK), key = (x: number, y: number) => `${x},${y}`;
  if (!cross) return null;
  const body = base.footprint ?? [{ x: 0, y: 0, width: base.size.x, height: base.size.y }], solid = [...body, ...(base.extraFootprint ?? [])], taken = new Set<string>();
  for (const r of solid) for (let x = r.x; x < r.x + r.width; x++) for (let y = r.y; y < r.y + r.height; y++) taken.add(key(x, y));
  const front = (p: ProductPort) => portTiles(p).map((t) => ({ x: t.x + STEP[p.side][0], y: t.y + STEP[p.side][1] }));
  for (const p of [...busy, ...double]) for (const t of front(p)) taken.add(key(t.x, t.y));
  const parts: Assembled['parts'] = [{ id: 'm', partId: base.id, x: 0, y: 0, rotation: 0 }], ends: Assembled['ends'] = new Map(), joints: NonNullable<Assembled['joints']> = [];
  const ports: PartDef['ports'] = base.ports.filter((p) => !double.some((d) => d.id === p.id)), tiles = [...body];
  for (const p of ports) ends.set(p.id, { part: 'm', port: p.id });
  const at = (side: Side) => cross.ports.find((q) => q.type === 'product' && q.side === side)!.id;
  double.forEach((p, i) => {
    const t = front(p)[0]!, id = `k${i}`, sides: Side[] = p.side === 'top' || p.side === 'bottom' ? ['left', 'right'] : ['top', 'bottom'];
    const side = sides.find((s) => !taken.has(key(t.x + STEP[s][0], t.y + STEP[s][1])));
    if (!side || taken.has(key(t.x + STEP[p.side][0], t.y + STEP[p.side][1]))) return;
    for (const s of [side, p.side]) taken.add(key(t.x + STEP[s][0], t.y + STEP[s][1]));
    parts.push({ id, partId: FORK, x: t.x, y: t.y, rotation: 0 });
    tiles.push({ x: t.x, y: t.y, width: 1, height: 1 });
    const [a, b] = branches(p.id) as [string, string];
    for (const [end, way] of [[a, p.side], [b, side]] as const) { ports.push({ ...p, id: end, x: t.x, y: t.y, side: way }); ends.set(end, { part: id, port: at(way) }); }
    for (const way of [p.side, side]) {
      const machine = { part: 'm', port: p.id }, fork = { part: id, port: at(BACK[way]) };
      joints.push({ port: p.id, ...(p.direction === 'input' ? { from: fork, to: machine } : { from: machine, to: fork }) });
    }
  });
  if (joints.length < 2 * double.length) return null;
  // The corner moves when an intersection stands above or left of the machine.
  const all = [...tiles, ...(base.extraFootprint ?? [])], x0 = Math.min(0, ...tiles.map((r) => r.x)), y0 = Math.min(0, ...tiles.map((r) => r.y)), shift = <T extends { x: number; y: number }>(p: T): T => ({ ...p, x: p.x - x0, y: p.y - y0 });
  const size = { x: Math.max(base.size.x, ...tiles.map((r) => r.x + r.width)) - x0, y: Math.max(base.size.y, ...tiles.map((r) => r.y + r.height)) - y0 };
  const { twins: _t, extraFootprint: _e, ...rest } = base;
  return { def: { ...rest, id: `forks:${name}`, size, ports: ports.map(shift), solidCore: null, footprint: all.map(shift) }, parts: parts.map(shift), ends, joints };
}
