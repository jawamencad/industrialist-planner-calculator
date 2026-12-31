import { Color, GraphicsContext, type Graphics } from 'pixi.js';
import { endPoint } from '../engine/edit';
import { partShape, rotatedSize } from '../engine/geometry';
import { laneKey } from '../engine/paint';
import type { PartDef, Point, Rotation, Side } from '../engine/types';

/** Drawing units per tile. */
export const U = 32;

/** The colours of the grid. Those that the calculator has too come from its theme. */
export const COLORS = {
  background: 0x0a0a0a, grid: 0x1c1c1c, node: 0x1a1a1a, border: 0xd4a637, name: 0xf5d56a, text: 0xe0e0e0, item: 0xd4a637, fluid: 0x60a5fa, warning: 0xffaa00,
  input: 0xf2c230, output: 0xb565e0, both: 0x999999, select: 0xe0e0e0, error: 0xef4444, simple: 0xff9d3c, extreme: 0xff5fc4, locked: 0x9be7c4, flow: 0xf5d56a, lit: 0x4dffd2,
};
const THEME: Partial<Record<keyof typeof COLORS, string>> = {
  background: 'canvas-bg', grid: 'grid-dots', node: 'node-bg', border: 'node-border', name: 'text-primary', text: 'stat-value', item: 'item', fluid: 'fluid', warning: 'warning',
  both: 'text-secondary', select: 'stat-value', error: 'error', flow: 'text-primary',
};
const mix = (a: number, b: number, part: number) => [16, 8, 0].reduce((c, s) => c | (Math.round(((a >> s) & 255) * (1 - part) + ((b >> s) & 255) * part) << s), 0);

/** Takes over the colours of the theme. `read` gives the value of a theme colour. */
export function takeTheme(read: (name: string) => string) {
  for (const [key, name] of Object.entries(THEME) as [keyof typeof COLORS, string][]) {
    // A colour that cannot be read leaves the old one.
    try { COLORS[key] = new Color(read(`--theme-color-${name}`).trim()).toNumber(); } catch { /* Keeps it. */ }
  }
  COLORS.grid = mix(COLORS.background, COLORS.grid, 0.55);
  cache = new WeakMap();
  painted = new WeakMap();
}
export const POWER_COLORS: Record<string, number> = { MV: 0x4dd0e1, HV: 0xff7043, Logic: 0x81c784, Data: 0x9fa8da };
export const NODE_COLORS: Record<string, number> = { red: 0xef5350, blue: 0x5c8dff, green: 0x66bb6a, yellow: 0xffd54f };
const CATEGORY: Record<string, number> = { Power: 0x9a6b3a, Factory: 0x46719c, Extractor: 0x54804c, Modular: 0x77599a, 'Storage Silos': 0x3f8080 };
/** Parts of a tree farm: a colour for each kind, and a name that fits on it. */
const FARM: Record<NonNullable<PartDef['farm']>, [color: number, label: string]> = {
  tree: [0x3f7a3a, 'Tree'], sprinkler: [0x2f7fb5, 'Sprinkler'], tank: [0x2f7fb5, 'Water Tank'], output: [0x9a6b3a, 'Output'], harvester: [0xa39037, 'Harvester'], controller: [0xb5483f, 'Controller'],
};
export const labelOf = (def: PartDef) => (def.farm ? FARM[def.farm][1] : def.name);

const ARROW: Record<Side, Point> = { top: { x: 0, y: -1 }, right: { x: 1, y: 0 }, bottom: { x: 0, y: 1 }, left: { x: -1, y: 0 } };

/** Tiles as horizontal strips, which need far fewer shapes. */
function strips(tiles: Point[]) {
  const rows = new Map<number, number[]>();
  for (const t of tiles) { const row = rows.get(t.y); if (row) row.push(t.x); else rows.set(t.y, [t.x]); }
  const out: { x: number; y: number; width: number }[] = [];
  for (const [y, xs] of rows) {
    xs.sort((a, b) => a - b);
    for (const x of xs) { const last = out.at(-1); if (last && last.y === y && last.x + last.width === x) last.width++; else out.push({ x, y, width: 1 }); }
  }
  return out;
}

let cache = new WeakMap<PartDef, (GraphicsContext | undefined)[]>();
let painted = new WeakMap<PartDef, Map<string, GraphicsContext>>();
/** The drawing of a part, shared by every copy of it. `paint` gives the colors of the lanes of a pipe. */
export function partGraphics(def: PartDef, rotation: Rotation, paint?: Readonly<Record<string, string>>): GraphicsContext {
  if (paint && def.kind === 'pipe') {
    let all = painted.get(def);
    if (!all) painted.set(def, (all = new Map()));
    const key = `${rotation}${JSON.stringify(paint)}`, old = all.get(key), made = old ?? drawPipe(def, rotation, paint);
    if (!old) all.set(key, made);
    return made;
  }
  let list = cache.get(def);
  if (!list) cache.set(def, (list = []));
  return (list[rotation] ??= def.kind === 'pipe' ? drawPipe(def, rotation) : drawMachine(def, rotation));
}

function drawMachine(def: PartDef, rotation: Rotation) {
  const g = new GraphicsContext(), shape = partShape(def, rotation), size = rotatedSize(def.size, rotation);
  const color = def.kind === 'pole' ? 0x59626d : def.kind === 'battery' ? 0x3f7f63 : def.farm ? FARM[def.farm][0] : CATEGORY[def.category ?? ''] ?? 0x5d6671;
  // Dark like the cards of the calculator, with a hint of colour for the kind of machine.
  const fill = mix(COLORS.node, color, 0.3), soft = mix(COLORS.background, fill, 0.55);
  const full = !def.footprint && !def.extraFootprint;
  const areas = full ? [{ x: 0, y: 0, width: size.x, height: size.y }] : strips(shape.tiles).map((s) => ({ ...s, height: 1 }));
  // The part that can be clipped is darker than the solid core.
  for (const a of areas) (full ? g.roundRect(1, 1, size.x * U - 2, size.y * U - 2, 8) : g.rect(a.x * U, a.y * U, a.width * U, a.height * U)).fill({ color: def.solidCore ? soft : fill, alpha: 0.92 });
  if (def.solidCore) for (const s of strips(shape.core)) g.rect(s.x * U, s.y * U, s.width * U, U).fill({ color: fill, alpha: 0.92 });
  if (full) g.roundRect(1.5, 1.5, size.x * U - 3, size.y * U - 3, 8);
  else {
    const has = new Set(shape.tiles.map((t) => `${t.x},${t.y}`));
    for (const { x, y } of shape.tiles) {
      if (!has.has(`${x},${y - 1}`)) g.moveTo(x * U, y * U).lineTo((x + 1) * U, y * U);
      if (!has.has(`${x},${y + 1}`)) g.moveTo(x * U, (y + 1) * U).lineTo((x + 1) * U, (y + 1) * U);
      if (!has.has(`${x - 1},${y}`)) g.moveTo(x * U, y * U).lineTo(x * U, (y + 1) * U);
      if (!has.has(`${x + 1},${y}`)) g.moveTo((x + 1) * U, y * U).lineTo((x + 1) * U, (y + 1) * U);
    }
  }
  g.stroke({ width: 3, color: def.dataStatus === 'incomplete' ? COLORS.warning : COLORS.border, alpha: def.kind === 'machine' ? 1 : 0.7 });
  for (const end of shape.ends) {
    const xs = end.tiles.map((t) => t.x), ys = end.tiles.map((t) => t.y);
    const x = Math.min(...xs) * U + 4, y = Math.min(...ys) * U + 4, w = (Math.max(...xs) - Math.min(...xs) + 1) * U - 8, h = (Math.max(...ys) - Math.min(...ys) + 1) * U - 8;
    const c = COLORS[end.port.direction];
    if (end.port.product_type === 'Fluid') g.roundRect(x, y, w, h, 10); else g.rect(x, y, w, h);
    g.fill({ color: COLORS.background, alpha: 0.75 }).stroke({ width: 3, color: c });
    const a = ARROW[end.side], sign = end.port.direction === 'input' ? -1 : 1, cx = x + w / 2, cy = y + h / 2, r = 7;
    const dx = a.x * sign * r, dy = a.y * sign * r;
    g.poly([cx + dx, cy + dy, cx - dx - dy, cy - dy + dx, cx - dx + dy, cy - dy - dx]).fill(c);
  }
  const seen = new Map<string, number>();
  for (const { port, centre } of shape.nodes) {
    const key = `${centre.x},${centre.y}`, n = seen.get(key) ?? 0;
    seen.set(key, n + 1);
    // Nodes of a pole share its middle, so they are fanned out to be seen.
    const x = centre.x * U + (def.pole ? ((n % 4) - (Math.min(def.ports.length, 4) - 1) / 2) * 11 : 0), y = centre.y * U + (def.pole ? Math.floor(n / 4) * 14 : 0);
    const c = port.color ? NODE_COLORS[port.color.split('_')[0]!] ?? 0xffffff : POWER_COLORS[port.power_type]!;
    if (port.color) g.circle(x, y, 5).fill(c).stroke({ width: 1.5, color: COLORS.background });
    else g.poly([x, y - 10, x + 8, y, x, y + 10, x - 8, y]).fill(c).stroke({ width: 2, color: COLORS.background });
  }
  return g;
}

/** The lines that a lane of a pipe piece follows, from its middle to each of its ends. */
export function laneLines(def: PartDef, rotation: Rotation, lane: string | null): { middle: Point; points: Point[] } {
  const size = rotatedSize(def.size, rotation), ends = partShape(def, rotation).ends.filter((e) => lane === null || (e.port.lane ?? '') === lane), points = ends.map((e) => endPoint(e));
  return { middle: middleOf(ends, points, size), points };
}
function middleOf(ends: { side: Side }[], points: Point[], size: Point): Point {
  const across = points.find((_, i) => ends[i]!.side === 'top' || ends[i]!.side === 'bottom'), along = points.find((_, i) => ends[i]!.side === 'left' || ends[i]!.side === 'right');
  return across && along ? { x: across.x, y: along.y } : points.length > 1 ? { x: (points[0]!.x + points[1]!.x) / 2, y: (points[0]!.y + points[1]!.y) / 2 } : { x: size.x / 2, y: size.y / 2 };
}

/** Nodes and arrows of pipes, as the game shows them. */
export const PIPE_COLORS = { red: 0xf01c1c, blue: 0x2233f5, arrow: 0xffffff };
/** Warm for items and cool for fluids, as plain grey was hard to tell apart. Tier 1 is darker. */
const METAL = { Item: 0xc79a5b, Fluid: 0x7db4c4 }, RUST = { Item: 0x96643a, Fluid: 0x55808a }, BLOCK = 0x9a9a9a;

const lanesOf = (def: PartDef): (string | null)[] => (def.joinedLanes ? [null] : [...new Set(def.ports.flatMap((p) => (p.type === 'product' ? [p.lane ?? ''] : [])))]);
/** A large pipe with small ones running through it. */
const isPass = (def: PartDef) => /_passthrough$/.test(def.id);
/** Half the width of the nodes of a pipe, in tiles. */
export const nodeSize = (def: PartDef, lane?: string | null) => (isPass(def) ? (lane === 'main' ? 0.3 : 0.18) : def.ports.some((p) => p.type === 'product' && p.width >= 2) ? 0.36 : lanesOf(def).length > 1 ? 0.16 : 0.2);
export const isValve = (def: PartDef) => /_valve_control$/.test(def.id);
/** The node of one lane of a pipe piece. An intersection has a red and a blue one, side by side. */
export function pipeNode(def: PartDef, rotation: Rotation, lane: string | null, port?: string): { at: Point; color: 'red' | 'blue' } {
  const lanes = lanesOf(def), color = lane === 'red' ? 'red' : 'blue', size = rotatedSize(def.size, rotation);
  // A valve has a node for its input, its bypass in the middle, and its output.
  if (isValve(def) && port) {
    const ends = partShape(def, rotation).ends.filter((e) => e.port.id === port);
    if (ends[0]) return { at: endPoint(ends[0], 0), color };
  }
  if (def.joinedLanes) return { at: { x: size.x / 2, y: size.y / 2 }, color };
  const { middle } = laneLines(def, rotation, lane);
  // In a passthrough, the small pipes have theirs where they go into the large one.
  if (isPass(def)) return { at: lane === 'main' ? middle : passEnds(def, rotation, lane)[0]!, color };
  // Pipes that run through different places need no room for each other.
  const near = lanes.some((l) => { if (l === lane) return false; const o = laneLines(def, rotation, l).middle; return Math.max(Math.abs(o.x - middle.x), Math.abs(o.y - middle.y)) < 2 * nodeSize(def); });
  if (!near) return { at: middle, color };
  const off = nodeSize(def) * 1.2 * (color === 'red' || (!lanes.includes('red') && lanes.indexOf(lane ?? '') === 0) ? -1 : 1);
  return { at: { x: middle.x + off, y: middle.y + off }, color };
}

/** Where a small pipe goes into and out of the large one of a passthrough. */
const passEnds = (def: PartDef, rotation: Rotation, lane: string | null) => partShape(def, rotation).ends.filter((e) => e.port.lane === lane).map((e) => endPoint(e, 0.4));

/** The nodes of one lane of a pipe piece, whose corner lies at `by`. */
export function drawNodes(g: GraphicsContext | Graphics, def: PartDef, rotation: Rotation, lane: string | null, by: Point = { x: 0, y: 0 }) {
  const half = nodeSize(def, lane), node = (port?: string) => { const { at, color } = pipeNode(def, rotation, lane, port); return { at: { x: at.x + by.x, y: at.y + by.y }, color }; };
  const square = ({ at, color }: ReturnType<typeof node>) => g.rect((at.x - half) * U, (at.y - half) * U, 2 * half * U, 2 * half * U).fill(PIPE_COLORS[color]);
  square(node());
  if (isPass(def) && lane !== 'main') { const at = passEnds(def, rotation, lane)[1]!; square({ at: { x: at.x + by.x, y: at.y + by.y }, color: node().color }); }
  if (!isValve(def)) return;
  for (const port of ['in', 'out']) square(node(port));
  // Which way the input leads on, and the two sides of the bypass, as the game shows them.
  const a = node('in').at, m = node('side_a').at, d = { x: Math.sign(m.x - a.x), y: Math.sign(m.y - a.y) }, n = { x: -d.y, y: d.x };
  const tip = (at: Point, t: Point, s: number) => g.poly([(at.x + t.x * s) * U, (at.y + t.y * s) * U, (at.x - t.x * s * 0.4 - t.y * s) * U, (at.y - t.y * s * 0.4 + t.x * s) * U, (at.x - t.x * s * 0.4 + t.y * s) * U, (at.y - t.y * s * 0.4 - t.x * s) * U]).fill(PIPE_COLORS.arrow);
  tip(a, d, 0.12);
  for (const k of [1, -1]) tip({ x: m.x + n.x * 0.1 * k, y: m.y + n.y * 0.1 * k }, { x: n.x * k, y: n.y * k }, 0.07);
}

/** Shaped like in the game: square for items and round for fluids. */
function drawPipe(def: PartDef, rotation: Rotation, paint?: Readonly<Record<string, string>>) {
  const g = new GraphicsContext(), shape = partShape(def, rotation), size = rotatedSize(def.size, rotation);
  const lanes = lanesOf(def);
  for (const lane of lanes) {
    const { middle, points } = laneLines(def, rotation, lane), ends = shape.ends.filter((e) => lane === null || (e.port.lane ?? '') === lane);
    if (!ends.length) continue;
    const { product_type: type, width: tiles } = ends[0]!.port, color = paint?.[laneKey(lane)], metal = color ? parseInt(color.slice(1), 16) : (def.tier === 1 ? RUST : METAL)[type], width = tiles >= 2 ? 50 : 24;
    const turns = new Set(ends.map((e) => e.side === 'top' || e.side === 'bottom')).size > 1 || ends.length !== 2;
    const centre = def.joinedLanes ? { x: size.x / 2, y: size.y / 2 } : middle;
    // Everything of one colour is one shape, as there can be tens of thousands of pieces.
    const line = (w: number, color: number) => {
      const x = centre.x * U, y = centre.y * U;
      for (const [i, p] of points.entries()) {
        const h = (w * (ends[i]!.port.width >= 2 || tiles < 2 ? 1 : 0.5)) / 2, px = p.x * U, py = p.y * U;
        if (px === x || py === y) g.rect(Math.min(px, x) - (px === x ? h : 0), Math.min(py, y) - (py === y ? h : 0), px === x ? 2 * h : Math.abs(px - x), py === y ? 2 * h : Math.abs(py - y));
        else { const l = Math.hypot(px - x, py - y), ox = (-(py - y) / l) * h, oy = ((px - x) / l) * h; g.poly([x + ox, y + oy, px + ox, py + oy, px - ox, py - oy, x - ox, y - oy]); }
      }
      // Fills the corner of a turn, sharp for items and round for fluids.
      if (!turns) { /* A straight piece has no corner. */ } else if (type === 'Fluid') g.circle(x, y, w / 2); else g.rect(x - w / 2, y - w / 2, w, w);
      g.fill(color);
    };
    if (isPass(def) && lane !== 'main') {
      // As in the game: a dark bar across the large pipe, with the small pipe showing on both sides of it.
      line(width, mix(metal, 0x000000, 0.5));
      line(width - 5, metal);
      const [a, b] = ends.map((e) => endPoint(e, 0.6)) as [Point, Point], w = 14, flat = a.y === b.y, x = Math.min(a.x, b.x) * U, y = Math.min(a.y, b.y) * U;
      // The large pipe covers it in between.
      const main = paint?.[laneKey('main')], cover = main ? parseInt(main.slice(1), 16) : METAL.Fluid, o = { x: points.reduce((n, p) => n + p.x, 0) / 2 * U, y: points.reduce((n, p) => n + p.y, 0) / 2 * U }, band = (long: number, wide: number, c: number) => g.rect(o.x - (flat ? long : wide) / 2, o.y - (flat ? wide : long) / 2, flat ? long : wide, flat ? wide : long).fill(c);
      band(50, 26, mix(cover, 0x000000, 0.5));
      band(45, 26, cover);
      band(15, 26, mix(cover, 0xffffff, 0.3));
      g.rect(x - (flat ? 0 : w / 2), y - (flat ? w / 2 : 0), flat ? Math.abs(a.x - b.x) * U : w, flat ? w : Math.abs(a.y - b.y) * U).fill(mix(metal, 0x000000, 0.65));
      continue;
    }
    line(width, mix(metal, 0x000000, 0.5));
    line(width - 5, metal);
    if (type === 'Fluid') line(width * 0.3, mix(metal, 0xffffff, 0.3));
  }
  const half = nodeSize(def);
  if (lanes.length > 1 && !isPass(def)) {
    // The block in the middle of an intersection.
    const all = lanes.map((l) => laneLines(def, rotation, l).middle), x = all.reduce((n, a) => n + a.x, 0) / all.length, y = all.reduce((n, a) => n + a.y, 0) / all.length, b = half * 2.5;
    g.rect((x - b) * U, (y - b) * U, 2 * b * U, 2 * b * U).fill(BLOCK).stroke({ width: 2, color: mix(BLOCK, 0x000000, 0.5) });
  }
  // Ends that work one way only keep their colour.
  for (const e of shape.ends) {
    if (e.port.direction === 'both') continue;
    const p = endPoint(e, 0.85), flat = e.side === 'top' || e.side === 'bottom', w = e.port.width * U * 0.62;
    g.rect(p.x * U - (flat ? w / 2 : 2.5), p.y * U - (flat ? 2.5 : w / 2), flat ? w : 5, flat ? 5 : w).fill(COLORS[e.port.direction]);
  }
  for (const lane of lanes) drawNodes(g, def, rotation, lane);
  for (const { port, centre } of shape.nodes) g.circle(centre.x * U, centre.y * U, 7).fill(POWER_COLORS[port.power_type]!);
  return g;
}
