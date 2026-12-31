import { boundsOf, partBox, type Box } from './edit';
import { partShape, rotatedSize } from './geometry';
import { RULES } from './rules';
import type { Layout, PartDef, PlacedPart, Rotation } from './types';

type Catalog = ReadonlyMap<string, PartDef>;

/**
 * Structures that may stick out past the edge of the map, with the reason. Only large ones that work on their own and have
 * everything that needs a pipe or a wire close to one edge. `first` marks those that are chosen unless the user says otherwise.
 */
export const BORDER_PARTS: Record<string, { first: boolean; why: string; /** Tiles that stay inside, when not the usual number. */ inside?: number }> = {
  m_cooling_tower: { first: true, why: 'Both pipes are at one corner, and it needs no power.' },
  m_festive_cooling_tower: { first: true, why: 'Both pipes are at one corner, and it needs no power.' },
  m_exhaust_stack: { first: true, why: 'All pipes are on one side, and it needs no power.' },
  m_underground_waste_facility: { first: true, why: 'All pipes and its power are on one side.' },
  pole_hv: { first: true, why: 'Its middle, where the wires are taken to meet, stays inside.', inside: RULES.borderInsidePole.value },
  m_coal_power_plant: { first: false, why: 'All pipes and its power are at one end, but its data node ends up outside.' },
  m_festive_coal_power_plant: { first: false, why: 'All pipes and its power are at one end, but its data node ends up outside.' },
};
/** Where structures may stick out: past one side, or past two sides that meet in a corner. */
export interface BorderChoice { sides: 'side' | 'corner'; parts: string[] }

interface Span { from: number; to: number; /** The edge of the machine that this part begins at. */ low: boolean }
/** The part of a machine that has to stay inside, across and down: every pipe end and power node, and never less than the rule says. */
export function insideOf(def: PartDef, rotation: Rotation): { x: Span; y: Span } {
  // A node exactly in the middle belongs to the top left half of the part before it is turned, so that the same half stays inside when the layout turns.
  const half = { x: rotation === 1 || rotation === 2 ? 0 : -1e-6, y: rotation > 1 ? 0 : -1e-6 };
  const shape = partShape(def, rotation), size = rotatedSize(def.size, rotation), tiles = [...shape.ends.flatMap((e) => e.tiles), ...shape.nodes.filter((n) => n.port.power_type === 'MV' || n.port.power_type === 'HV').map((n) => ({ x: Math.floor(n.centre.x + half.x), y: Math.floor(n.centre.y + half.y) }))];
  const span = (at: number[], long: number): Span => {
    const least = Math.min(long, BORDER_PARTS[def.id]?.inside ?? RULES.borderInside.value);
    if (!at.length) return { from: 0, to: long, low: true };
    const a = Math.max(0, Math.min(...at)), b = Math.min(long, Math.max(...at) + 1), low = a <= long - b;
    return low ? { from: 0, to: Math.max(b, least), low } : { from: Math.min(a, long - least), to: long, low };
  };
  return { x: span(tiles.map((t) => t.x), size.x), y: span(tiles.map((t) => t.y), size.y) };
}

/** The ground that a part takes up inside the border. */
export function insideBox(part: PlacedPart, catalog: Catalog): Box {
  const box = partBox(part, catalog), def = part.out && catalog.get(part.partId);
  if (!def) return box;
  const { x, y } = insideOf(def, part.rotation);
  return {
    ...(part.out!.includes('x') ? { x: part.x + x.from, width: x.to - x.from } : { x: box.x, width: box.width }),
    ...(part.out!.includes('y') ? { y: part.y + y.from, height: y.to - y.from } : { y: box.y, height: box.height }),
  };
}

/** The smallest rectangle around a layout, without what sticks out past the border. */
export function innerBox(parts: PlacedPart[], catalog: Catalog): Box | null {
  if (!parts.some((p) => p.out)) return boundsOf(parts, catalog);
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of parts) { const b = insideBox(p, catalog); x0 = Math.min(x0, b.x); y0 = Math.min(y0, b.y); x1 = Math.max(x1, b.x + b.width); y1 = Math.max(y1, b.y + b.height); }
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

export const within = (b: Box, a: Box) => b.x >= a.x && b.y >= a.y && b.x + b.width <= a.x + a.width && b.y + b.height <= a.y + a.height;
const without = ({ out: _, ...p }: PlacedPart): PlacedPart => p;

/** Takes the mark off what does not reach past the border. */
export function trimOut(parts: PlacedPart[], catalog: Catalog): PlacedPart[] {
  const box = innerBox(parts, catalog);
  return box && parts.some((p) => p.out) ? parts.map((p) => (p.out && within(partBox(p, catalog), box) ? without(p) : p)) : parts;
}

/** How a machine turned this way may stick out. The optimizer always uses the right side, and the bottom for a corner. */
export function outFor(partId: string, rotation: Rotation, catalog: Catalog, choice: BorderChoice | null): PlacedPart['out'] {
  const def = catalog.get(partId);
  if (!choice || !def || !BORDER_PARTS[partId] || !choice.parts.includes(partId)) return undefined;
  const { x, y } = insideOf(def, rotation), size = rotatedSize(def.size, rotation);
  const right = x.low && x.to < size.x, down = choice.sides === 'corner' && y.low && y.to < size.y;
  return right ? (down ? 'xy' : 'x') : down ? 'y' : undefined;
}

/** The layout that a choice begins with: what sticks out in a way that the choice does not allow counts in full again. */
export function forBorder(layout: Layout, catalog: Catalog, choice: BorderChoice | null): Layout {
  if (!layout.parts.some((p) => p.out)) return layout;
  return { ...layout, parts: layout.parts.map((p) => {
    if (!p.out || p.locked) return p;
    const may = outFor(p.partId, p.rotation, catalog, choice);
    return may && [...p.out].every((c) => may.includes(c)) ? p : without(p);
  }) };
}

/** Lets machines stick out where they stand, or takes that back. */
export function setOut(layout: Layout, ids: ReadonlySet<string>, on: boolean): Layout {
  return { ...layout, parts: layout.parts.map((p) => (!ids.has(p.id) || !BORDER_PARTS[p.partId] || !!p.out === on ? p : on ? { ...p, out: 'xy' as const } : without(p))) };
}
