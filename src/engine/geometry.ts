import type { PartDef, PlacedPart, Point, Port, PowerPort, ProductPort, Rect, Rotation, Side } from './types';

const SIDES: Side[] = ['top', 'right', 'bottom', 'left'];

export function rotatedSize(size: { x: number; y: number }, rotation: Rotation) {
  return rotation % 2 ? { x: size.y, y: size.x } : { x: size.x, y: size.y };
}

export const rotateSide = (side: Side, rotation: Rotation): Side => SIDES[(SIDES.indexOf(side) + rotation) % 4]!;

/** Turns a point given by its centre. Tile centres sit at `x + 0.5`, `y + 0.5`. */
function rotateCentre(p: Point, size: { x: number; y: number }, rotation: Rotation): Point {
  let { x, y } = p;
  let { x: w, y: h } = size;
  for (let i = 0; i < rotation; i++) {
    [x, y] = [h - y, x];
    [w, h] = [h, w];
  }
  return { x, y };
}

function rotateTile(tile: Point, size: { x: number; y: number }, rotation: Rotation): Point {
  const c = rotateCentre({ x: tile.x + 0.5, y: tile.y + 0.5 }, size, rotation);
  return { x: c.x - 0.5, y: c.y - 0.5 };
}

const rectTiles = (r: Rect): Point[] =>
  Array.from({ length: r.width * r.height }, (_, i) => ({ x: r.x + (i % r.width), y: r.y + Math.floor(i / r.width) }));

export function portTiles(port: ProductPort): Point[] {
  const across = port.side === 'top' || port.side === 'bottom';
  return Array.from({ length: port.width }, (_, i) => ({ x: port.x + (across ? i : 0), y: port.y + (across ? 0 : i) }));
}

export interface PipeEnd {
  port: ProductPort;
  side: Side;
  tiles: Point[];
}

export interface PowerNode {
  port: PowerPort;
  centre: Point;
}

/** A part's tiles and connections after turning, relative to its top-left tile. */
export interface PartShape {
  tiles: Point[];
  core: Point[];
  ends: PipeEnd[];
  nodes: PowerNode[];
}

const shapes = new WeakMap<PartDef, (PartShape | undefined)[]>();

export function partShape(def: PartDef, rotation: Rotation): PartShape {
  let turned = shapes.get(def);
  if (!turned) shapes.set(def, (turned = []));
  return (turned[rotation] ??= buildShape(def, rotation));
}

function buildShape(def: PartDef, rotation: Rotation): PartShape {
  const turn = (tile: Point) => rotateTile(tile, def.size, rotation);
  const base = def.footprint ?? [{ x: 0, y: 0, width: def.size.x, height: def.size.y }];
  const extra = (def.extraFootprint ?? []).flatMap(rectTiles);
  const tiles = [...base.flatMap(rectTiles), ...extra];
  return {
    tiles: tiles.map(turn),
    // Without clipping data the whole part is solid. Anything outside the listed size always is.
    core: (def.solidCore ? [...def.solidCore, ...extra] : tiles).map(turn),
    ends: def.ports.filter((p): p is ProductPort => p.type === 'product').map((port) => ({
      port, side: rotateSide(port.side, rotation), tiles: portTiles(port).map(turn),
    })),
    nodes: def.ports.filter((p): p is PowerPort => p.type === 'power').map((port) => ({
      port, centre: rotateCentre({ x: port.x + 0.5, y: port.y + 0.5 }, def.size, rotation),
    })),
  };
}

export const move = (p: Point, by: Point): Point => ({ x: p.x + by.x, y: p.y + by.y });

export const placedEnds = (part: PlacedPart, def: PartDef): PipeEnd[] =>
  partShape(def, part.rotation).ends.map((e) => ({ ...e, tiles: e.tiles.map((t) => move(t, part)) }));

export const placedNodes = (part: PlacedPart, def: PartDef): PowerNode[] =>
  partShape(def, part.rotation).nodes.map((n) => ({ ...n, centre: move(n.centre, part) }));

export const findPort = (def: PartDef, id: string): Port | undefined => def.ports.find((p) => p.id === id);

/** The middle of a placed part. */
export const middleOf = (part: PlacedPart, def: PartDef): Point => { const s = rotatedSize(def.size, part.rotation); return { x: part.x + s.x / 2, y: part.y + s.y / 2 }; };

export const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

/** Shortest distance between two pipe ends, measured between tile centres. */
export function endDistance(a: PipeEnd, b: PipeEnd): number {
  let best = Infinity;
  for (const p of a.tiles) for (const q of b.tiles) best = Math.min(best, distance(p, q));
  return best;
}

const STEP: Record<Side, Point> = { top: { x: 0, y: -1 }, right: { x: 1, y: 0 }, bottom: { x: 0, y: 1 }, left: { x: -1, y: 0 } };

/** Ends touch when they face each other across a tile edge, or share a tile through clipping. */
export function endsTouch(a: PipeEnd, b: PipeEnd): boolean {
  const facing = rotateSide(a.side, 2) === b.side;
  const step = STEP[a.side];
  return a.tiles.some((p) => b.tiles.some((q) =>
    (p.x === q.x && p.y === q.y) || (facing && p.x + step.x === q.x && p.y + step.y === q.y)));
}

/** From a point to the nearest edge of a part, and 0 inside it. Tree farm ranges are measured this way. */
export function edgeDistance(from: Point, part: PlacedPart, def: PartDef): number {
  const s = rotatedSize(def.size, part.rotation), off = (at: number, low: number, size: number) => Math.max(0, low - at, at - low - size);
  return Math.hypot(off(from.x, part.x, s.x), off(from.y, part.y, s.y));
}
