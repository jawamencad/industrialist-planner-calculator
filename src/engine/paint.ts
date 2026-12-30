import { findPort } from './geometry';
import { traceLayout, type Flow } from './trace';
import type { Layout, PartDef, PlacedPart, PortRef } from './types';

type Catalog = ReadonlyMap<string, PartDef>;
/** What one stroke colors: the whole pipe up to its machines, every pipe with the same product, or one piece. */
export type PaintScope = 'pipe' | 'product' | 'piece';

/** Colors that are easy to tell apart on the dark grid. */
export const SWATCHES = ['#ef4444', '#f97316', '#facc15', '#84cc16', '#22c55e', '#14b8a6', '#38bdf8', '#3b5bff', '#a855f7', '#ec4899', '#f5f5f5', '#8b5e3c'];
export const isColor = (v: unknown): v is string => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);

/** The name under which a part keeps the color of a lane. Pieces that join their lanes have one color. */
export const laneKey = (lane: string | null) => (lane === null ? '*' : lane || '-');
export function laneOfPort(def: PartDef, port: string): string | null {
  const p = findPort(def, port);
  return def.joinedLanes || p?.type !== 'product' ? null : (p.lane ?? '');
}

const same = (a: Record<string, string> | undefined, b: Record<string, string>) => { const k = Object.keys(b); return k.length === Object.keys(a ?? {}).length && k.every((x) => a?.[x] === b[x]); };
/** Sets colors by part and lane. `undefined` takes a color away, and '' keeps the plain look in spite of the product's color. */
function setLanes(layout: Layout, lanes: Map<string, Map<string, string | undefined>>): Layout {
  let changed = false;
  const parts = layout.parts.map((p) => {
    const set = lanes.get(p.id);
    if (!set) return p;
    const { paint, ...rest } = p, next: Record<string, string> = { ...paint };
    for (const [lane, color] of set) if (color === undefined) delete next[lane]; else next[lane] = color;
    if (same(paint, next)) return p;
    changed = true;
    return Object.keys(next).length ? { ...rest, paint: next } : rest;
  });
  return changed ? { ...layout, parts } : layout;
}
const lanesOf = (list: { part: string; lane: string | null }[], color: string | undefined) => {
  const out = new Map<string, Map<string, string | undefined>>();
  for (const { part, lane } of list) { const m = out.get(part) ?? new Map<string, string | undefined>(); m.set(laneKey(lane), color); out.set(part, m); }
  return out;
};
function setProducts(layout: Layout, colors: Record<string, string>): Layout {
  if (same(layout.colors, colors)) return layout;
  const { colors: _, ...rest } = layout;
  return Object.keys(colors).length ? { ...rest, colors } : rest;
}

/** Colors the pipe at `at`. No color gives back the plain look. */
export function paintPipe(layout: Layout, catalog: Catalog, at: PortRef, scope: PaintScope, color: string | null): Layout {
  const def = catalog.get(layout.parts.find((p) => p.id === at.part)?.partId ?? '');
  if (def?.kind !== 'pipe') return layout;
  const trace = traceLayout(layout, catalog), flow = trace.at(at)?.flow ?? null, product = flow?.product ?? null;
  if (scope === 'product' && product) {
    // Pieces with a color of their own follow too, or the stroke would seem to miss them.
    const lanes: { part: string; lane: string | null }[] = [], seen = new Set<Flow>();
    for (const c of layout.connections) { const f = trace.at(c.from)?.flow; if (f && f.product === product && !seen.has(f)) { seen.add(f); lanes.push(...f.lanes); } }
    const { [product]: _, ...others } = layout.colors ?? {};
    return setProducts(setLanes(layout, lanesOf(lanes, undefined)), color ? { ...others, [product]: color } : others);
  }
  const lanes = scope === 'piece' || !flow ? [{ part: at.part, lane: laneOfPort(def, at.port) }] : flow.lanes;
  return setLanes(layout, lanesOf(lanes, color ?? (product && layout.colors?.[product] ? '' : undefined)));
}

/** Every product without a color gets one that no other product has. */
export function colorProducts(layout: Layout): { layout: Layout; added: number } {
  const colors = { ...layout.colors }, used = new Set(Object.values(colors)), free = SWATCHES.filter((c) => !used.has(c));
  let added = 0, hue = 0;
  for (const id of new Set(layout.connections.flatMap((c) => c.productId ?? []))) {
    if (colors[id]) continue;
    let color = free.shift();
    while (!color) { const c = fromHue((hue += 137.5) % 360, hue % 720 < 360 ? 0.72 : 0.5); if (!used.has(c)) color = c; }
    used.add(color); colors[id] = color; added++;
  }
  return { layout: added ? setProducts(layout, colors) : layout, added };
}
function fromHue(h: number, light: number): string {
  const f = (n: number) => { const k = (n + h / 30) % 12, a = 0.75 * Math.min(light, 1 - light); return Math.round(255 * (light - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)))).toString(16).padStart(2, '0'); };
  return `#${f(0)}${f(8)}${f(4)}`;
}

export function clearPaint(layout: Layout): Layout {
  const painted = layout.parts.some((p) => p.paint);
  return setProducts(painted ? { ...layout, parts: layout.parts.map(({ paint: _, ...p }) => p) } : layout, {});
}

/** The colors of the lanes of each painted part, with those of the products. */
export function paintOf(layout: Layout, catalog: Catalog): Map<string, Record<string, string>> {
  const out = new Map<string, Record<string, string>>();
  if (layout.colors) {
    const trace = traceLayout(layout, catalog), seen = new Set<Flow>();
    for (const c of layout.connections) {
      const f = trace.at(c.from)?.flow, color = f?.product && layout.colors[f.product];
      if (!f || !color || seen.has(f)) continue;
      seen.add(f);
      for (const { part, lane } of f.lanes) { const m = out.get(part) ?? {}; m[laneKey(lane)] = color; out.set(part, m); }
    }
  }
  for (const p of layout.parts) if (p.paint) out.set(p.id, { ...out.get(p.id), ...p.paint });
  return out;
}

/** Pipes that were laid again get the color of the pipe that led to the same machine ends before. */
export function keepPaint(before: Layout, after: Layout, catalog: Catalog): Layout {
  if (after === before) return after;
  const next = before.colors && !after.colors ? { ...after, colors: before.colors } : after;
  if (!before.parts.some((p) => p.paint)) return next;
  const paint = new Map(before.parts.map((p) => [p.id, p.paint])), old = traceLayout(before, catalog), was = new Map<Flow, string | undefined>();
  const most = (list: (string | undefined)[]) => {
    const n = new Map<string | undefined, number>();
    for (const c of list) n.set(c, (n.get(c) ?? 0) + 1);
    return [...n].sort((a, b) => b[1] - a[1])[0]?.[0];
  };
  const colorOf = (f: Flow) => { if (!was.has(f)) was.set(f, most(f.lanes.map((l) => paint.get(l.part)?.[laneKey(l.lane)]))); return was.get(f); };
  // Pieces that stayed where they were keep what they have.
  const spot = (p: PlacedPart) => `${p.id}|${p.partId}|${p.x}|${p.y}|${p.rotation}`, stayed = new Set(before.parts.map(spot)), fresh = new Set(next.parts.filter((p) => !stayed.has(spot(p)) && !p.paint).map((p) => p.id));
  const now = traceLayout(next, catalog), seen = new Set<Flow>(), lanes = new Map<string, Map<string, string | undefined>>();
  for (const c of next.connections) {
    const f = now.at(c.from)?.flow;
    if (!f || seen.has(f)) continue;
    seen.add(f);
    const color = most([...f.from, ...f.to].flatMap(({ ref }) => { const o = old.at(ref)?.flow; return o && o.lanes.length ? [colorOf(o)] : []; }));
    if (color === undefined) continue;
    for (const { part, lane } of f.lanes) if (fresh.has(part)) { const m = lanes.get(part) ?? new Map<string, string | undefined>(); m.set(laneKey(lane), color); lanes.set(part, m); }
  }
  return setLanes(next, lanes);
}
