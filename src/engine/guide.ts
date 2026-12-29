import { boundsOf } from './edit';
import { findPort, partShape, placedEnds } from './geometry';
import type { ConnectionKind } from './checker';
import type { Connection, Layout, PartDef, PlacedPart, Point, PortRef, Side } from './types';

type Catalog = ReadonlyMap<string, PartDef>;
export interface GuideStep {
  title: string;
  /** What to do, line by line. */
  lines: string[];
  /** Exact places of pipe pieces. */
  pieces?: string[];
  /** Quantum connections, shown in their own colour. */
  quantum?: { kind: ConnectionKind; text: string }[];
  notes?: string[];
  /** The recipe step whose settings belong here. */
  step?: string;
  /** What to highlight. */
  ids: string[];
}
export interface Names { product: (id: string) => string; kind: (c: Connection) => ConnectionKind | undefined }

const SIDE: Side[] = ['top', 'right', 'bottom', 'left'];
const WAY: Record<Side, string> = { top: 'up', right: 'right', bottom: 'down', left: 'left' };
const list = (l: string[]) => (l.length < 2 ? l.join('') : `${l.slice(0, -1).join(', ')} and ${l.at(-1)}`);
const amount = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 2 });
/** Settings need more digits than what is only shown. */
export const rate = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 4 });
const LENGTH: Record<string, number> = { short: 1, medium: 2, long: 4 };
const count = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** What a valve has to be set to: the amount that leaves at its sides. Null for anything else. */
export const valveSetting = (part: PlacedPart, connections: readonly Connection[]): number | null =>
  /_valve_control$/.test(part.partId) ? connections.reduce((s, c) => s + (c.from.part === part.id && c.from.port.startsWith('side_') ? (c.flow ?? 0) : 0), 0) || null : null;

/** A share as a simple fraction, such as 1/15. Null when there is none with a small divisor. */
export function fraction(part: number, whole: number): string | null {
  for (let d = 1; d <= 100; d++) { const n = Math.round((part / whole) * d); if (n > 0 && Math.abs(n / d - part / whole) < 1e-6) return `${n}/${d}`; }
  return null;
}

export interface Splitting { /** What it does, and what to set. */ lines: string[]; outputs: { name: string; amount: number }[] }
/** How a valve, bypass or overflow gate divides its flow. Null for all other parts. */
export function splitting(part: PlacedPart, connections: readonly Connection[]): Splitting | null {
  const kind = /_(valve_control|cold_bypass|overflow)$/.exec(part.partId)?.[1];
  if (!kind) return null;
  const sum = (test: (c: Connection) => boolean) => connections.reduce((s, c) => s + (test(c) ? (c.flow ?? 0) : 0), 0);
  const into = sum((c) => c.to.part === part.id), side = sum((c) => c.from.part === part.id && c.from.port.startsWith('side_')), on = sum((c) => c.from.part === part.id && c.from.port === 'out'), lines: string[] = [];
  if (kind === 'valve_control') {
    const simple = side && into ? fraction(side, into) : null;
    lines.push(side ? `Set it to ${rate(side)}/s for the side.` : 'Its side is not in use, or the amount is not known.');
    if (side && into) lines.push(`That is ${simple ? `${simple} (${rate(Math.round((side / into) * 10000) / 100)}%)` : `${rate(Math.round((side / into) * 10000) / 100)}%`} of the ${rate(into)}/s that comes in.`);
    lines.push('Integrated overflow: up to you, the planner does not set it.');
  } else if (kind === 'overflow') lines.push('Fills its main output first. When that is full, the rest goes to the output behind it.');
  else lines.push('Sends water below the set temperature to the side. The planner does not know that temperature.');
  return { lines, outputs: [...(side ? [{ name: 'To the side', amount: side }] : []), ...(on ? [{ name: 'Straight on', amount: on }] : [])] };
}

/** Numbered steps to build a layout: machines, then pipes, then power, then what comes from outside. */
export function buildGuide(layout: Layout, catalog: Catalog, names: Names): GuideStep[] {
  const steps: GuideStep[] = [], box = boundsOf(layout.parts, catalog);
  if (!box) return [];
  const parts = new Map(layout.parts.map((p) => [p.id, p])), defOf = (p: PlacedPart) => catalog.get(p.partId);
  const at = (p: Point) => `${p.x - box.x}, ${p.y - box.y}`;
  const isPiece = (p: PlacedPart) => defOf(p)?.kind === 'pipe' && /_(short|medium|long|turn|junction|section|intersection)$/.test(p.partId);

  // Machines, from left to right. Each gets a number, which the later steps use.
  const groups = new Map<string, PlacedPart[]>(), label = new Map<string, string>(), numbers = new Map<string, number>();
  const sorted = layout.parts.filter((p) => !isPiece(p) && !defOf(p)?.pole).sort((a, b) => a.x - b.x || a.y - b.y);
  for (const p of sorted) { const key = JSON.stringify([p.step ?? '', p.partId, p.rotation]), g = groups.get(key); if (g) g.push(p); else groups.set(key, [p]); }
  const total = new Map<string, number>();
  for (const p of layout.parts) total.set(p.partId, (total.get(p.partId) ?? 0) + 1);
  const number = (p: PlacedPart) => {
    const n = (numbers.get(p.partId) ?? 0) + 1, name = defOf(p)?.name ?? 'Unknown part';
    numbers.set(p.partId, n);
    label.set(p.id, total.get(p.partId)! > 1 ? `${name} ${n}` : name);
  };
  const linked = new Map<string, Set<string>>();
  for (const l of [...layout.connections, ...layout.wires]) for (const r of [l.from, l.to]) { const s = linked.get(r.part); if (s) s.add(r.port); else linked.set(r.part, new Set([r.port])); }
  // Clipped machines share tiles.
  const clipped = new Map<string, Set<string>>();
  if (layout.settings.clipping) {
    const tiles = new Map<string, string>();
    for (const p of sorted) { const d = defOf(p); if (d) for (const t of partShape(d, p.rotation).tiles) { const k = `${t.x + p.x},${t.y + p.y}`, o = tiles.get(k); if (o) { const s = clipped.get(p.id); if (s) s.add(o); else clipped.set(p.id, new Set([o])); } else tiles.set(k, p.id); } }
  }
  for (const group of groups.values()) {
    group.forEach(number);
    const first = group[0]!, def = defOf(first), used = linked.get(first.id) ?? new Set();
    const lines = def?.farm && group.length > 6 ? rowsOf(group, def, at) : group.map((p) => { const set = valveSetting(p, layout.connections); return `${label.get(p.id)}: top left corner at ${at(p)}${set ? `. Set it to ${rate(set)}/s for the side` : ''}`; });
    const face = (dir: 'input' | 'output') => list([...new Set(def ? partShape(def, first.rotation).ends.filter((e) => e.port.direction === dir && used.has(e.port.id)).map((e) => WAY[e.side]) : [])]);
    const ins = face('input'), outs = face('output'), turned = first.rotation ? `Turned ${first.rotation * 90}° clockwise` : 'Not turned';
    lines.unshift(`${turned}${ins || outs ? `, so that ${list([ins && `the inputs in use face ${ins}`, outs && `the outputs face ${outs}`].filter(Boolean))}` : ''}.`);
    const over = group.flatMap((p) => [...(clipped.get(p.id) ?? [])].map((o) => `${label.get(p.id)} is clipped into ${label.get(o) ?? 'a machine placed later'}. Place it right after that one.`));
    steps.push({ title: `Place ${group.length > 1 ? `${group.length}x ` : ''}${def?.name ?? 'unknown part'}`, lines, ids: group.map((p) => p.id), ...(over.length ? { notes: over } : {}), ...(first.step ? { step: first.step } : {}) });
  }

  // Pipes, one network at a time.
  const parent = new Map<string, string>();
  const root = (k: string): string => { const p = parent.get(k) ?? k; if (p === k) return k; const r = root(p); parent.set(k, r); return r; };
  const lane = (r: PortRef): string | null => { const p = parts.get(r.part), d = p && defOf(p); if (!p || !d || !isPiece(p)) return null; const port = findPort(d, r.port); return `${p.id}|${d.joinedLanes ? '' : port?.type === 'product' ? (port.lane ?? '') : ''}`; };
  const direct: Connection[] = [], links = new Map<string, Connection[]>(), mine: [Connection, string][] = [];
  for (const c of layout.connections) {
    const a = lane(c.from), b = lane(c.to), k = a ?? b;
    if (!k) { direct.push(c); continue; }
    if (a && b) { const x = root(a), y = root(b); if (x !== y) parent.set(y, x); }
    mine.push([c, k]);
  }
  for (const [c, k] of mine) { const r = root(k), l = links.get(r); if (l) l.push(c); else links.set(r, [c]); }
  /** Links along a pipe that shares its tiles. There are many, all made in the same way. */
  const along = (c: Connection) => { const k = names.kind(c); return !!k && k !== 'normal' && lane(c.from) !== null && lane(c.to) !== null; };
  const quantum = (l: Connection[]) => l.flatMap((c) => { const kind = names.kind(c); return kind && kind !== 'normal' && !along(c) ? [{ kind, text: `${place(c.from)} to ${place(c.to)}${kind === 'extreme' ? ', with the free camera (Shift+P)' : ''}` }] : []; });
  const place = (r: PortRef) => {
    const p = parts.get(r.part), d = p && defOf(p), end = p && d && placedEnds(p, d).find((e) => e.port.id === r.port);
    if (!p) return 'a missing part';
    const spot = end ? ` at ${at({ x: Math.min(...end.tiles.map((t) => t.x)), y: Math.min(...end.tiles.map((t) => t.y)) })}` : '';
    return isPiece(p) ? `the pipe${spot}` : `${label.get(p.id)}${end ? ` (${end.side}${spot})` : ''}`;
  };
  const marks = new Map((layout.outside ?? []).map((o) => [`${o.at.part}|${o.at.port}`, o])), done = new Set<string>();
  const nets = [...links.entries()].map(([, l]) => {
    const ids = [...new Set(l.flatMap((c) => [c.from.part, c.to.part]))].filter((i) => isPiece(parts.get(i)!));
    return { l, ids, x: Math.min(...ids.map((i) => parts.get(i)!.x)), y: Math.min(...ids.map((i) => parts.get(i)!.y)) };
  }).sort((a, b) => a.x - b.x || a.y - b.y);
  for (const { l, ids } of nets) {
    const product = l.find((c) => c.productId)?.productId, from: string[] = [], to: string[] = [];
    for (const c of l) {
      const f = c.flow ? `, ${amount(c.flow)}/s` : '';
      if (!lane(c.from)) from.push(place(c.from) + f);
      if (!lane(c.to)) to.push(place(c.to) + f);
    }
    for (const c of l) for (const r of [c.from, c.to]) for (const e of defOf(parts.get(r.part)!)?.ports ?? []) {
      const o = marks.get(`${r.part}|${e.id}`);
      if (!o || lane(o.at) === null || root(lane(o.at)!) !== root(lane(r)!)) continue;
      marks.delete(`${r.part}|${e.id}`);
      (o.way === 'in' ? from : to).push(`outside, ${place(o.at).replace('the pipe ', '')}, ${amount(o.amount)}/s`);
    }
    const fresh = ids.filter((i) => !done.has(i)), cost = new Map<string, number>();
    fresh.forEach((i) => { done.add(i); const n = defOf(parts.get(i)!)!.name; cost.set(n, (cost.get(n) ?? 0) + 1); });
    const q = quantum(l), hops = l.filter(along), short = (r: PortRef) => place(r).replace('the pipe at ', ''), hard = hops.some((c) => names.kind(c) === 'extreme');
    if (hops.length) q.push({ kind: hard ? 'extreme' : 'simple', text: `Dual piping: this pipe shares intersections with another one, and at ${count(hops.length, 'place')} the ends do not face each other. Click one end and then the next: ${hops.slice(0, 12).map((c) => `${short(c.from)} to ${short(c.to)}`).join('; ')}${hops.length > 12 ? '; and so on along the pipe' : ''}${hard ? '. Some need the free camera (Shift+P)' : ''}` });
    const kinds = (way: 'from' | 'to') => { const all = [...new Set(l.filter((c) => !lane(c[way])).map((c) => defOf(parts.get(c[way].part)!)?.name ?? 'unknown part'))]; return all.length > 2 ? `${all.length} kinds of machines` : list(all) || 'outside'; };
    steps.push({
      title: `Pipe ${product ? names.product(product) : 'without a product'}, ${kinds('from')} to ${kinds('to')}`, ids,
      lines: [`From ${from.join('; ') || 'nothing yet'}`, `To ${to.join('; ') || 'nothing yet'}`, ...(cost.size ? [`Needs ${list([...cost].map(([n, c]) => `${c}x ${n}`))}.`] : []), 'Connect in the direction of the flow.'],
      pieces: describe(ids.map((i) => parts.get(i)!), catalog, at), ...(q.length ? { quantum: q } : {}),
    });
  }
  const loose = layout.parts.filter((p) => isPiece(p) && !done.has(p.id));
  if (loose.length) steps.push({ title: 'Pipes that are not connected', lines: [`${count(loose.length, 'piece')} lead nowhere yet.`], pieces: describe(loose, catalog, at), ids: loose.map((p) => p.id) });
  if (direct.length) {
    const q = quantum(direct), plain = direct.filter((c) => (names.kind(c) ?? 'normal') === 'normal');
    steps.push({ title: 'Connect machines directly', lines: plain.map((c) => `${place(c.from)} to ${place(c.to)}`), ids: direct.flatMap((c) => [c.from.part, c.to.part]), ...(q.length ? { quantum: q } : {}) });
  }

  // Power.
  const poles = layout.parts.filter((p) => defOf(p)?.pole).sort((a, b) => a.x - b.x || a.y - b.y);
  poles.forEach(number);
  const byKind = new Map<string, PlacedPart[]>();
  for (const p of poles) { const l = byKind.get(p.partId); if (l) l.push(p); else byKind.set(p.partId, [p]); }
  for (const l of byKind.values()) steps.push({ title: `Place ${l.length > 1 ? `${l.length}x ` : ''}${defOf(l[0]!)!.name}`, lines: l.map((p) => `${label.get(p.id)}: top left corner at ${at(p)}`), ids: l.map((p) => p.id) });
  const wired = new Map<string, { lines: string[]; ids: string[] }>();
  const node = (r: PortRef) => { const p = parts.get(r.part), port = p && defOf(p) && findPort(defOf(p)!, r.port); return `${label.get(r.part) ?? 'a missing part'}${port?.type === 'power' && port.color ? ` (${port.color.replace('_', ' ')} node)` : ''}`; };
  for (const w of layout.wires) {
    const main = parts.get(w.from.part), key = main && defOf(main)?.pole ? w.from.part : w.to.part, g = wired.get(key) ?? { lines: [], ids: [key] };
    g.lines.push(`${node(w.from)} to ${node(w.to)}`); g.ids.push(w.id);
    wired.set(key, g);
  }
  for (const p of [...poles, ...sorted]) { const g = wired.get(p.id); if (g) steps.push({ title: `Wire ${label.get(p.id)}`, ...g }); }
  const supply = (layout.outside ?? []).filter((o) => o.power);
  if (supply.length) steps.push({ title: 'Connect to your power grid', lines: supply.map((o) => `${node(o.at)}: ${o.way === 'in' ? 'needs' : 'gives'} ${amount(o.amount)} MF/s ${o.power}`), ids: supply.map((o) => o.at.part) });
  return steps;
}

/** Places of many equal parts, such as the trees of a farm, with those side by side in one line. */
function rowsOf(group: PlacedPart[], def: PartDef, at: (p: Point) => string): string[] {
  const wide = def.size.x, rows: PlacedPart[][] = [];
  for (const p of [...group].sort((a, b) => a.y - b.y || a.x - b.x)) { const last = rows.at(-1), end = last?.at(-1); if (end && end.y === p.y && end.x + wide === p.x) last!.push(p); else rows.push([p]); }
  return rows.map((r) => (r.length > 1 ? `${r.length} side by side, from ${at(r[0]!)} to ${at(r.at(-1)!)}` : `1 at ${at(r[0]!)}`));
}

/** Places of pipe pieces. Straight pieces in a row become one line. */
function describe(pieces: PlacedPart[], catalog: Catalog, at: (p: Point) => string): string[] {
  const out: string[] = [], rows = new Map<string, PlacedPart[]>();
  for (const p of pieces) {
    const piece = p.partId.slice(p.partId.lastIndexOf('_') + 1), def = catalog.get(p.partId)!;
    if (LENGTH[piece]) { const across = p.rotation % 2 === 0, key = `${across}|${across ? p.y : p.x}|${p.partId.slice(0, p.partId.lastIndexOf('_'))}`, r = rows.get(key); if (r) r.push(p); else rows.set(key, [p]); continue; }
    const sides = new Set(placedEnds(p, def).map((e) => e.side));
    out.push(`${piece === 'intersection' ? 'Intersection' : piece === 'turn' ? 'Turn' : piece === 'junction' ? 'Junction' : 'Section'} at ${at(p)}${piece === 'turn' || piece === 'junction' ? `, open ${list(SIDE.filter((s) => sides.has(s)).map((s) => WAY[s]))}` : ''}`);
  }
  for (const row of rows.values()) {
    const across = row[0]!.rotation % 2 === 0, pos = (p: PlacedPart) => (across ? p.x : p.y), length = (p: PlacedPart) => catalog.get(p.partId)!.size.x;
    row.sort((a, b) => pos(a) - pos(b));
    for (let i = 0; i < row.length;) {
      let j = i, end = pos(row[i]!);
      const kinds = new Map<string, number>();
      while (j < row.length && pos(row[j]!) === end) { end += length(row[j]!); const k = row[j]!.partId.slice(row[j]!.partId.lastIndexOf('_') + 1); kinds.set(k, (kinds.get(k) ?? 0) + 1); j++; }
      const a = row[i]!, last = across ? { x: end - 1, y: a.y } : { x: a.x, y: end - 1 };
      out.push(`Straight ${across ? 'across' : 'down'} from ${at(a)}${end - pos(a) > 1 ? ` to ${at(last)}` : ''} (${list([...kinds].map(([k, n]) => `${n} ${k}`))})`);
      i = j;
    }
  }
  return out;
}
