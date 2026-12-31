import { findPort, partShape, rotatedSize } from './geometry';
import type { Layout, PartDef, PlacedPart, PortRef, Rotation } from './types';

type Catalog = ReadonlyMap<string, PartDef>;
/** The end of a machine that an intersection stands in front of. */
export interface Fork { at: PortRef }

/**
 * Intersections that start two pipes at one end of a machine: both lanes are joined to the same end. Some small
 * ends carry 240/s, which is two pipes. Such an intersection belongs to its machine and moves with it.
 */
export function forksOf(layout: Pick<Layout, 'parts' | 'connections'>, catalog: Catalog): Map<string, Fork> {
  const parts = new Map(layout.parts.map((p) => [p.id, p])), lanes = new Map<string, Set<string>>(), out = new Map<string, Fork>();
  for (const c of layout.connections) for (const [own, other] of [[c.from, c.to], [c.to, c.from]] as const) {
    const p = parts.get(own.part), m = parts.get(other.part);
    if (!p || !m || !/_intersection$/.test(p.partId) || catalog.get(m.partId)?.kind !== 'machine') continue;
    const port = findPort(catalog.get(p.partId)!, own.port), key = `${own.part}|${other.part}|${other.port}`, l = lanes.get(key) ?? new Set();
    if (port?.type !== 'product') continue;
    lanes.set(key, l.add(port.lane ?? ''));
    if (l.size === 2) out.set(own.part, { at: other });
  }
  return out;
}

/** The layout after a move, with these intersections in front of their ends again. Also says which ones moved along. */
export function moveForks(before: Layout, moved: Layout, ids: ReadonlySet<string>, catalog: Catalog): { layout: Layout; ids: ReadonlySet<string> } {
  const forks = forksOf(moved, catalog), old = new Map(before.parts.map((p) => [p.id, p])), now = new Map(moved.parts.map((p) => [p.id, p])), place = new Map<string, PlacedPart>();
  for (const [id, { at }] of forks) {
    const was = old.get(at.part), is = now.get(at.part), f = old.get(id);
    if (!ids.has(at.part) || !was || !is || !f) continue;
    const def = catalog.get(is.partId)!, turn = ((is.rotation - was.rotation + 4) % 4) as Rotation;
    const tile = (p: PlacedPart) => { const t = partShape(def, p.rotation).ends.find((e) => e.port.id === at.port)!.tiles[0]!; return { x: t.x + p.x, y: t.y + p.y }; };
    let dx = f.x - tile(was).x, dy = f.y - tile(was).y;
    for (let i = 0; i < turn; i++) [dx, dy] = [-dy, dx];
    const { x, y } = tile(is), size = rotatedSize(catalog.get(f.partId)!.size, f.rotation);
    if (size.x === 1 && size.y === 1) place.set(id, { ...now.get(id)!, x: x + dx, y: y + dy, rotation: ((f.rotation + turn) % 4) as Rotation });
  }
  return place.size ? { layout: { ...moved, parts: moved.parts.map((p) => place.get(p.id) ?? p) }, ids: new Set([...ids, ...place.keys()]) } : { layout: moved, ids };
}
