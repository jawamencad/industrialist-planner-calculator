import { distance, partShape, rotatedSize } from '../engine/geometry';
import type { PartDef, Point, Rotation } from '../engine/types';

/** Equal machines that stand together. */
export interface Group { key: string; def: PartDef; count: number; layer: number; inputs: string[]; outputs: string[]; docks: Dock[];
  /** Stands right before or after this other group. */
  near?: { key: string; after: boolean };
  /** Tiles that stay free below each one. */
  below?: number;
}
/** A converter in front of each machine, for one of its large ends. `nth` of `of` such ends. */
export interface Dock { key: string; def: PartDef; port: string; nth: number; of: number }
export interface Spot { x: number; y: number; rotation: Rotation }
export interface Placement { spots: Map<string, Spot[]>; width: number; height: number }

/**
 * Where the converters stand around the turned machine. There is a short pipe in between, so ends
 * beside the large one stay free.
 */
function docked({ def, docks, inputs, outputs }: Group, rotation: Rotation): { dock: Dock; spot: Spot; tiles: Point[] }[] {
  const shape = partShape(def, rotation), key = (t: Point) => `${t.x},${t.y}`, taken = new Set(shape.tiles.map(key));
  const step = { top: { x: 0, y: -1 }, right: { x: 1, y: 0 }, bottom: { x: 0, y: 1 }, left: { x: -1, y: 0 } };
  const front = (port: string, depth: number) => { const e = shape.ends.find((x) => x.port.id === port)!, d = step[e.side]; return e.tiles.map((t) => ({ x: t.x + d.x * depth, y: t.y + d.y * depth })); };
  for (const p of [...inputs, ...outputs]) front(p, 1).forEach((t) => taken.add(key(t)));
  return docks.map((dock) => {
    const side = shape.ends.find((e) => e.port.id === dock.port)!.side;
    const turn = ([0, 1, 2, 3] as const).find((r) => partShape(dock.def, r).ends.find((e) => e.port.id === 'large')!.side === { top: 'bottom', right: 'left', bottom: 'top', left: 'right' }[side])!;
    const own = partShape(dock.def, turn), large = own.ends.find((e) => e.port.id === 'large')!.tiles;
    for (let depth = 3; ; depth++) {
      const at = front(dock.port, depth), low = (l: Point[], k: 'x' | 'y') => Math.min(...l.map((t) => t[k]));
      const spot = { x: low(at, 'x') - low(large, 'x'), y: low(at, 'y') - low(large, 'y'), rotation: turn };
      const tiles = own.tiles.map((t) => ({ x: t.x + spot.x, y: t.y + spot.y }));
      if (tiles.some((t) => taken.has(key(t)))) continue;
      for (let d = 1; d < depth; d++) tiles.push(...front(dock.port, d));
      tiles.forEach((t) => taken.add(key(t)));
      return { dock, spot, tiles };
    }
  });
}

/** Tiles used around the turned part, as its parts can stand outside the listed size. */
function extent(g: Group, rotation: Rotation) {
  const docks = docked(g, rotation), tiles = [...partShape(g.def, rotation).tiles, ...docks.flatMap((d) => d.tiles)];
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const t of tiles) { x0 = Math.min(x0, t.x); y0 = Math.min(y0, t.y); x1 = Math.max(x1, t.x + 1); y1 = Math.max(y1, t.y + 1); }
  return { docks, x0, y0, width: x1 - x0, height: y1 - y0 + (g.below ?? 0) };
}

/** The turn that has inputs on the left and outputs on the right. */
function facing(g: Group) {
  let best = { rotation: 0 as Rotation, score: -Infinity };
  for (const rotation of [0, 1, 2, 3] as const) {
    let score = 0;
    for (const e of partShape(g.def, rotation).ends) {
      const good = g.outputs.includes(e.port.id) ? 'right' : g.inputs.includes(e.port.id) ? 'left' : null;
      if (good) score += e.side === good ? 2 : e.side === 'left' || e.side === 'right' ? -2 : 0;
    }
    if (score > best.score) best = { rotation, score };
  }
  const count = { top: 0, right: 0, bottom: 0, left: 0 };
  for (const e of partShape(g.def, best.rotation).ends) if (g.inputs.includes(e.port.id) || g.outputs.includes(e.port.id)) count[e.side] += e.port.width;
  return { rotation: best.rotation, count };
}

/**
 * Stands machines in columns from left to right, in the direction things flow, with channels for
 * pipes in between. A larger `room` gives wider channels.
 */
export function place(groups: Group[], room: number): Placement {
  const order = groups.filter((g) => !g.near).sort((a, b) => a.layer - b.layer);
  for (const g of groups) if (g.near) order.splice(order.findIndex((o) => o.key === g.near!.key) + Number(g.near.after), 0, g);
  const items = order.map((g) => { const f = facing(g); return { g, ...f, box: extent(g, f.rotation) }; });
  const gap = (n: number) => Math.ceil(n * room);
  // Drills that have to stay apart fill far more ground than they cover.
  const area = items.reduce((s, { g, box }) => s + g.count * Math.max((box.width + gap(4)) * (box.height + gap(1)), g.count > 1 ? (g.def.spacing ?? 0) ** 2 * 0.87 : 0), 0);
  const middles = new Map<string, Point[]>();
  const limit = Math.max(Math.ceil(Math.sqrt(area) * 1.1), ...items.map((i) => i.box.height));
  const margin = 3 + gap(2);
  const spots = new Map<string, Spot[]>();
  let x = margin, y = margin, wide = 0, right = 0, below = 0, bottom = margin, count = 0, narrow = Infinity;
  for (const { g, rotation, count: ends, box } of items) {
    const list: Spot[] = [], size = rotatedSize(g.def.size, rotation), kind = g.def.id.replace(/^farm:.*/, 'farm'), others = middles.get(kind) ?? [];
    middles.set(kind, others);
    spots.set(g.key, list);
    const middle = (left: number, top: number) => ({ x: left - box.x0 + size.x / 2, y: top - box.y0 + size.y / 2 });
    /** The first place at or below `top` that is far enough from machines of the same kind. */
    const clear = (left: number, top: number) => { while (g.def.spacing && others.some((o) => distance(o, middle(left, top)) < g.def.spacing!)) top++; return top; };
    for (let i = 0; i < g.count; i++) {
      const between = count ? (i ? Math.max(0, below + ends.top + (below + ends.top ? 1 : 0)) + gap(1) - 1 : below + ends.top + gap(3)) : 0;
      const poor = i === 0 && count > 0 && (box.width > wide * 1.6 || box.width * 1.6 < narrow);
      if (count && (clear(x, y + between) + box.height > margin + limit || poor)) {
        x += wide + 2 + right + ends.left + gap(2);
        y = margin; wide = 0; right = 0; below = 0; count = 0; narrow = Infinity;
        y = clear(x, margin);
        if (y + box.height > margin + limit) { y = margin; while (clear(x, y) > y) x++; }
      } else {
        // A later group can have more ends on its left than the channel was made for.
        y = clear(x, y + between);
      }
      others.push(middle(x, y));
      list.push({ x: x - box.x0, y: y - box.y0, rotation });
      for (const { dock, spot } of box.docks) {
        const all = spots.get(dock.key) ?? [];
        spots.set(dock.key, all);
        all[i * dock.of + dock.nth] = { ...spot, x: spot.x + x - box.x0, y: spot.y + y - box.y0 };
      }
      y += box.height;
      bottom = Math.max(bottom, y);
      wide = Math.max(wide, box.width); narrow = Math.min(narrow, box.width); right = Math.max(right, ends.right); below = ends.bottom;
      count++;
    }
  }
  return { spots, width: x + wide + margin, height: bottom + margin };
}
