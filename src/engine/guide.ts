import { innerBox, within } from './border';
import { boundsOf, partBox, type Box } from './edit';
import { gap, inOrder, type Line } from './order';
import { findPort, partShape, placedEnds } from './geometry';
import type { ConnectionKind } from './checker';
import type { Connection, Layout, PartDef, PlacedPart, Point, PortRef, Side } from './types';

type Catalog = ReadonlyMap<string, PartDef>;
export interface GuideStep {
  title: string;
  /** How to find the place in the game. */
  find?: string;
  /** The machine that `find` measures from. */
  near?: string;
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

/** The box around some tiles. */
const tilesBox = (t: readonly Point[]): Box => { const x = t.map((p) => p.x), y = t.map((p) => p.y), x0 = Math.min(...x), y0 = Math.min(...y); return { x: x0, y: y0, width: Math.max(...x) - x0 + 1, height: Math.max(...y) - y0 + 1 }; };

/** What a valve has to be set to: the amount that leaves at its sides. Null for anything else. */
export const valveSetting = (part: PlacedPart, connections: readonly Connection[]): number | null =>
  /_valve_control$/.test(part.partId) ? connections.reduce((s, c) => s + (c.from.part === part.id && c.from.port.startsWith('side_') ? (c.flow ?? 0) : 0), 0) || null : null;

/** What to set a valve to, as an amount and as the share of what comes in: `70/s (7/8)`. */
export function valveText(part: PlacedPart, connections: readonly Connection[]): string | null {
  const side = valveSetting(part, connections);
  if (side === null) return null;
  const into = connections.reduce((s, c) => s + (c.to.part === part.id ? (c.flow ?? 0) : 0), 0), simple = into ? fraction(side, into) : null;
  return `${rate(side)}/s${into ? ` (${simple ?? `${rate(Math.round((side / into) * 10000) / 100)}%`})` : ''}`;
}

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
    lines.push(side ? `Set its bypass to ${rate(side)}/s.` : 'Its bypass is not in use, or the amount is not known.');
    if (side && into) lines.push(`That is ${simple ? `${simple} (${rate(Math.round((side / into) * 10000) / 100)}%)` : `${rate(Math.round((side / into) * 10000) / 100)}%`} of the ${rate(into)}/s that comes in.`);
    lines.push('Integrated overflow: up to you, the planner does not set it.');
  } else if (kind === 'overflow') lines.push('Fills its main output first. When that is full, the rest goes to the output behind it.');
  else lines.push('Sends water below the set temperature to the side. The planner does not know that temperature.');
  return { lines, outputs: [...(side ? [{ name: 'To the side', amount: side }] : []), ...(on ? [{ name: 'Straight on', amount: on }] : [])] };
}

/** The machines and poles that a step connects to, on top of what it places. */
export function besideStep(ids: ReadonlySet<string>, layout: Pick<Layout, 'connections' | 'wires'>): Set<string> {
  const out = new Set<string>();
  for (const c of layout.connections) if (ids.has(c.from.part) !== ids.has(c.to.part)) out.add(ids.has(c.from.part) ? c.to.part : c.from.part);
  for (const w of layout.wires) if (ids.has(w.id)) { out.add(w.from.part); out.add(w.to.part); }
  for (const id of ids) out.delete(id);
  return out;
}

export const CORNERS = ['top left', 'top right', 'bottom left', 'bottom right'] as const;
export type Corner = (typeof CORNERS)[number];

/** Tiles between machines of one kind. When they stand further apart, they are another step. */
const TOGETHER = 6;

/**
 * Numbered steps to build a layout: machines and pipes along the line, then power, then what comes from outside.
 * With a `corner`, it starts there and counts all places from there. Otherwise it starts where a line
 * begins, and counts from the top left.
 */
export function buildGuide(layout: Layout, catalog: Catalog, names: Names, corner?: Corner): GuideStep[] {
  const steps: GuideStep[] = [], box = innerBox(layout.parts, catalog);
  if (!box) return [];
  const parts = new Map(layout.parts.map((p) => [p.id, p])), defOf = (p: PlacedPart) => catalog.get(p.partId);
  const near = corner ?? 'top left', right = near.endsWith('right'), low = near.startsWith('bottom');
  /** Tiles from the corner of the layout to the same corner of a box, across and down (or up). */
  const off = (b: Box) => ({ x: right ? box.x + box.width - b.x - b.width : b.x - box.x, y: low ? box.y + box.height - b.y - b.height : b.y - box.y });
  /** The place of a part, or of a single tile. */
  const at = (p: Point | PlacedPart | Box) => { const o = off('partId' in p ? partBox(p, catalog) : 'width' in p ? p : { ...p, width: 1, height: 1 }); return `${o.x}, ${o.y}`; };
  const closer = (a: PlacedPart, b: PlacedPart) => { const p = off(partBox(a, catalog)), q = off(partBox(b, catalog)); return p.x - q.x || p.y - q.y; };
  const isPiece = (p: PlacedPart) => defOf(p)?.kind === 'pipe' && /_(short|medium|long|turn|junction|section|intersection|passthrough)$/.test(p.partId);
  /** Valves, gates, converters and the like. They are placed with the pipe they belong to. */
  const isFitting = (p: PlacedPart) => defOf(p)?.kind === 'pipe' && !isPiece(p);
  const boxOf = (l: PlacedPart[]) => boundsOf(l, catalog) ?? { x: l[0]!.x, y: l[0]!.y, width: 1, height: 1 };

  // What each connection belongs to: a pipe with its valves, or two machines that touch.
  const parent = new Map<string, string>();
  const root = (k: string): string => { const p = parent.get(k) ?? k; if (p === k) return k; const r = root(p); parent.set(k, r); return r; };
  const join = (a: string, b: string) => { const x = root(a), y = root(b); if (x !== y) parent.set(y, x); };
  const lane = (r: PortRef): string | null => { const p = parts.get(r.part), d = p && defOf(p); if (!p || !d || !isPiece(p)) return null; const port = findPort(d, r.port); return `${p.id}|${d.joinedLanes ? '' : port?.type === 'product' ? (port.lane ?? '') : ''}`; };
  const run = (r: PortRef): string | null => { const p = parts.get(r.part); return lane(r) ?? (p && isFitting(p) ? `${p.id}|` : null); };
  const direct: Connection[] = [], links = new Map<string, Connection[]>(), mine: [Connection, string][] = [], linkedFittings = new Set<string>();
  for (const c of layout.connections) {
    const a = run(c.from), b = run(c.to), k = a ?? b;
    if (!k) { direct.push(c); continue; }
    if (a && b) join(a, b);
    for (const r of [c.from, c.to]) if (parts.has(r.part) && isFitting(parts.get(r.part)!)) linkedFittings.add(r.part);
    mine.push([c, k]);
  }
  for (const [c, k] of mine) { const r = root(k), l = links.get(r); if (l) l.push(c); else links.set(r, [c]); }

  // Machines of one kind that stand together are one step.
  const groups: PlacedPart[][] = [], alike = new Map<string, PlacedPart[]>();
  const machines = layout.parts.filter((p) => !isPiece(p) && !linkedFittings.has(p.id) && !defOf(p)?.pole).sort(closer);
  for (const p of machines) { const key = JSON.stringify([p.step ?? '', p.partId, p.rotation]), g = alike.get(key); if (g) g.push(p); else alike.set(key, [p]); }
  for (const l of alike.values()) {
    if (defOf(l[0]!)?.farm) { groups.push(l); continue; }
    const left = new Set(l);
    for (const first of l) {
      if (!left.delete(first)) continue;
      const g = [first];
      for (const p of g) { const b = boxOf([p]); for (const o of left) if (gap(b, boxOf([o])) <= TOGETHER) { left.delete(o); g.push(o); } }
      groups.push(g.sort(closer));
    }
  }
  const groupOf = new Map(groups.flatMap((g, i) => g.map((p) => [p.id, i] as const)));

  // Then the order: along the line, from one spot to the next.
  const touching = new Map<string, Connection[]>();
  for (const c of direct) { const k = [groupOf.get(c.from.part), groupOf.get(c.to.part)].sort().join(), l = touching.get(k); if (l) l.push(c); else touching.set(k, [c]); }
  const nets = [...[...links.values()].map((l) => ({ l, pipe: true })), ...[...touching.values()].map((l) => ({ l, pipe: false }))];
  const lines = nets.map(({ l, pipe }): Line => {
    const all = [...new Set(l.flatMap((c) => [c.from.part, c.to.part]))].flatMap((i) => parts.get(i) ?? []), own = pipe ? all.filter((p) => !groupOf.has(p.id)) : all;
    const ends = (way: 'from' | 'to') => [...new Set(l.flatMap((c) => groupOf.get(c[way].part) ?? []))];
    return { box: own.length ? boxOf(own) : box, from: ends('from'), to: ends('to') };
  });
  const order = inOrder(groups.map((g) => ({ box: boxOf(g), ...(defOf(g[0]!)?.farm ? { farm: g[0]!.step ?? 'farm' } : {}) })), lines, corner && ((b) => { const o = off(b); return o.x + o.y; }));

  // Each machine and valve gets a number, in the order of the steps.
  const label = new Map<string, string>(), numbers = new Map<string, number>(), total = new Map<string, number>(), turn = new Map<string, number>();
  for (const p of layout.parts) total.set(p.partId, (total.get(p.partId) ?? 0) + 1);
  const number = (p: PlacedPart) => {
    const n = (numbers.get(p.partId) ?? 0) + 1, name = defOf(p)?.name ?? 'Unknown part';
    numbers.set(p.partId, n);
    label.set(p.id, total.get(p.partId)! > 1 ? `${name} ${n}` : name);
  };
  const fittings = nets.map(({ l }) => [...new Set(l.flatMap((c) => [c.from.part, c.to.part]))].flatMap((i) => (linkedFittings.has(i) ? [parts.get(i)!] : [])).sort(closer));
  order.forEach((s, i) => { for (const p of 'group' in s ? groups[s.group]! : fittings[s.line]!) { number(p); turn.set(p.id, i); } });

  const linked = new Map<string, Set<string>>();
  for (const l of [...layout.connections, ...layout.wires]) for (const r of [l.from, l.to]) { const s = linked.get(r.part); if (s) s.add(r.port); else linked.set(r.part, new Set([r.port])); }
  // Clipped machines share tiles.
  const clipped = new Map<string, Set<string>>();
  if (layout.settings.clipping) {
    const tiles = new Map<string, string>();
    for (const s of order) if ('group' in s) for (const p of groups[s.group]!) { const d = defOf(p); if (d) for (const t of partShape(d, p.rotation).tiles) { const k = `${t.x + p.x},${t.y + p.y}`, o = tiles.get(k); if (o) { const c = clipped.get(p.id); if (c) c.add(o); else clipped.set(p.id, new Set([o])); } else tiles.set(k, p.id); } }
  }
  const placed: PlacedPart[] = [];
  /** Where something is, seen from the closest machine that already stands. */
  const from = (p: PlacedPart) => {
    const b = boxOf([p]);
    let anchor: PlacedPart | null = null, best = Infinity;
    for (const o of placed) { const d = gap(b, boxOf([o])) + (Math.abs(o.x - p.x) + Math.abs(o.y - p.y)) / 1000; if (d < best) { best = d; anchor = o; } }
    // The first one is measured from the corner of the ground that the layout takes up.
    const here = off(b), there = anchor ? off(boxOf([anchor])) : { x: 0, y: 0 }, dx = (here.x - there.x) * (right ? -1 : 1), dy = (here.y - there.y) * (low ? -1 : 1), tiles = (n: number, a: string, z: string) => (n ? `${count(Math.abs(n), 'tile')} ${n > 0 ? a : z}` : '');
    const way = list([tiles(dx, 'right', 'left'), tiles(dy, 'down', 'up')].filter(Boolean)) || '0 tiles', ends = `That is the ${near} corner of ${label.get(p.id)}.`;
    if (!anchor) return { find: `Keep ${box.width} by ${box.height} tiles free for the whole layout. From the ${near} corner of that ground, go ${way}. ${ends}` };
    return { near: anchor.id, find: `To find the spot: from the ${near} corner of ${label.get(anchor.id)}, go ${way}. ${ends}` };
  };
  const facing = (p: PlacedPart) => (p.rotation ? `turned ${p.rotation * 90}° clockwise` : 'not turned');
  const placeGroup = (group: PlacedPart[], i: number) => {
    const first = group[0]!, def = defOf(first), used = linked.get(first.id) ?? new Set();
    const texts = def?.farm && group.length > 6 ? rowsOf(group, def, at) : group.map((p) => `${label.get(p.id)}: ${near} corner at ${at(p)}`);
    const face = (dir: 'input' | 'output') => list([...new Set(def ? partShape(def, first.rotation).ends.filter((e) => e.port.direction === dir && used.has(e.port.id)).map((e) => WAY[e.side]) : [])]);
    const ins = face('input'), outs = face('output'), turned = facing(first), spot = from(first);
    texts.unshift(`${turned[0]!.toUpperCase()}${turned.slice(1)}${ins || outs ? `, so that ${list([ins && `the inputs in use face ${ins}`, outs && `the outputs face ${outs}`].filter(Boolean))}` : ''}.`);
    // Every stop of the order is one step, so its place in the order gives the number.
    const waiting = order.slice(0, i).flatMap((s, k) => ('line' in s && [...lines[s.line]!.from, ...lines[s.line]!.to].some((g) => groups[g] === group) ? [k + 1] : []));
    if (waiting.length) texts.push(`Then connect the pipe${waiting.length > 1 ? 's' : ''} from step ${list(waiting.map(String))}, which already lead${waiting.length > 1 ? '' : 's'} here.`);
    const over = group.flatMap((p) => [...(clipped.get(p.id) ?? [])].map((o) => `${label.get(p.id)} is clipped into ${label.get(o)}. ${turn.get(o) === turn.get(p.id) ? 'Place it right after that one.' : 'That one already stands.'}`));
    for (const p of group) if (p.out && !within(partBox(p, catalog), box)) over.push(`${label.get(p.id)} sticks out past the edge of the map. Only ${defOf(p)?.pole ? 'its middle, where the wires meet,' : 'the side with its pipes'} stays inside. This is not tested in the game by us, so try it before you build the rest.`);
    steps.push({ title: `Place ${group.length > 1 ? `${group.length}x ` : ''}${def?.name ?? 'unknown part'}`, lines: texts, ids: group.map((p) => p.id), ...spot, ...(over.length ? { notes: over } : {}), ...(first.step ? { step: first.step } : {}) });
    placed.push(...group);
  };

  /** Links along a pipe that shares its tiles. There are many, all made in the same way. */
  const along = (c: Connection) => { const k = names.kind(c); return !!k && k !== 'normal' && lane(c.from) !== null && lane(c.to) !== null; };
  const quantum = (l: Connection[]) => l.flatMap((c) => { const kind = names.kind(c); return kind && kind !== 'normal' && !along(c) ? [{ kind, text: `${place(c.from)} to ${place(c.to)}${kind === 'extreme' ? ', with the free camera (Shift+P)' : ''}` }] : []; });
  const place = (r: PortRef) => {
    const p = parts.get(r.part), d = p && defOf(p), end = p && d && placedEnds(p, d).find((e) => e.port.id === r.port);
    if (!p) return 'a missing part';
    const spot = end ? ` at ${at(tilesBox(end.tiles))}` : '';
    return isPiece(p) ? `the pipe${spot}` : `${label.get(p.id)}${end ? ` (${end.side}${spot})` : ''}`;
  };
  const marks = new Map((layout.outside ?? []).map((o) => [`${o.at.part}|${o.at.port}`, o])), done = new Set<string>();
  const layPipe = (l: Connection[], valves: PlacedPart[], i: number) => {
    const ids = [...new Set(l.flatMap((c) => [c.from.part, c.to.part]))].filter((p) => parts.has(p) && isPiece(parts.get(p)!));
    const product = l.find((c) => c.productId)?.productId, from: string[] = [], to: string[] = [], machine = (r: PortRef) => !run(r);
    for (const c of l) {
      const f = c.flow ? `, ${amount(c.flow)}/s` : '';
      if (machine(c.from)) from.push(place(c.from) + f);
      if (machine(c.to)) to.push(place(c.to) + f);
    }
    for (const c of l) for (const r of [c.from, c.to]) for (const e of (parts.has(r.part) && defOf(parts.get(r.part)!)?.ports) || []) {
      const o = marks.get(`${r.part}|${e.id}`);
      if (!o || run(o.at) === null || run(r) === null || root(run(o.at)!) !== root(run(r)!)) continue;
      marks.delete(`${r.part}|${e.id}`);
      (o.way === 'in' ? from : to).push(`outside, ${place(o.at).replace('the pipe ', '')}, ${amount(o.amount)}/s`);
    }
    const fresh = ids.filter((p) => !done.has(p)), cost = new Map<string, number>();
    fresh.forEach((p) => { done.add(p); const n = defOf(parts.get(p)!)!.name; cost.set(n, (cost.get(n) ?? 0) + 1); });
    const q = quantum(l), hops = l.filter(along), short = (r: PortRef) => place(r).replace('the pipe at ', ''), hard = hops.some((c) => names.kind(c) === 'extreme');
    if (hops.length) q.push({ kind: hard ? 'extreme' : 'simple', text: `Dual piping: this pipe shares intersections with another one, and at ${count(hops.length, 'place')} the ends do not face each other. Click one end and then the next: ${hops.slice(0, 12).map((c) => `${short(c.from)} to ${short(c.to)}`).join('; ')}${hops.length > 12 ? '; and so on along the pipe' : ''}${hard ? '. Some need the free camera (Shift+P)' : ''}` });
    const kinds = (way: 'from' | 'to') => { const all = [...new Set(l.filter((c) => machine(c[way])).map((c) => { const p = parts.get(c[way].part); return (p && defOf(p)?.name) ?? 'unknown part'; }))]; return all.length > 2 ? `${all.length} kinds of machines` : list(all) || 'outside'; };
    const byName = new Map<string, number>();
    for (const v of valves) { const n = defOf(v)!.name; byName.set(n, (byName.get(n) ?? 0) + 1); }
    // Machines at the far end that are placed later.
    const later = new Map<string, number>();
    for (const g of new Set(l.flatMap((c) => [c.from.part, c.to.part]))) if ((turn.get(g) ?? -1) > i && groupOf.has(g)) { const n = defOf(parts.get(g)!)?.name ?? 'unknown part'; later.set(n, (later.get(n) ?? 0) + 1); }
    const touch = l.filter((c) => !lane(c.from) && !lane(c.to) && (names.kind(c) ?? 'normal') === 'normal');
    steps.push({
      title: `Pipe ${product ? names.product(product) : 'without a product'}, ${kinds('from')} to ${kinds('to')}${valves.length ? `, with ${list([...byName].map(([n, k]) => `${k}x ${n}`))}` : ''}`, ids: [...ids, ...valves.map((v) => v.id)],
      ...(later.size ? { find: `This pipe leads the way. You place ${list([...later].map(([n, k]) => (k > 1 ? `${k}x ${n}` : n)))} at its end afterwards, and connect ${[...later.values()].reduce((a, b) => a + b, 0) > 1 ? 'them' : 'it'} then.` } : {}),
      lines: [
        `From ${from.join('; ') || 'nothing yet'}`, `To ${to.join('; ') || 'nothing yet'}`,
        ...valves.map((v) => { const set = valveText(v, layout.connections); return `${label.get(v.id)}: ${near} corner at ${at(v)}, ${facing(v)}${set ? `. Set its bypass to ${set}` : ''}`; }),
        ...(touch.length ? [`Without a pipe in between: ${touch.map((c) => `${place(c.from)} to ${place(c.to)}`).join('; ')}`] : []),
        ...(cost.size ? [`Needs ${list([...cost].map(([n, c]) => `${c}x ${n}`))}.`] : []), 'Connect in the direction of the flow.',
      ],
      pieces: describe(ids.map((p) => parts.get(p)!), catalog, at), ...(q.length ? { quantum: q } : {}),
    });
  };
  order.forEach((s, i) => {
    if ('group' in s) { placeGroup(groups[s.group]!, i); return; }
    const { l, pipe } = nets[s.line]!;
    if (pipe) { layPipe(l, fittings[s.line]!, i); return; }
    const q = quantum(l), plain = l.filter((c) => (names.kind(c) ?? 'normal') === 'normal');
    steps.push({ title: l.every((c) => c.from.part === c.to.part) ? `Connect ${defOf(parts.get(l[0]!.from.part)!)?.name ?? 'a machine'} to itself` : 'Connect machines directly', lines: plain.map((c) => `${place(c.from)} to ${place(c.to)}`), ids: [...new Set(l.flatMap((c) => [c.from.part, c.to.part]))], ...(q.length ? { quantum: q } : {}) });
  });
  const loose = layout.parts.filter((p) => isPiece(p) && !done.has(p.id));
  if (loose.length) steps.push({ title: 'Pipes that are not connected', lines: [`${count(loose.length, 'piece')} lead nowhere yet.`], pieces: describe(loose, catalog, at), ids: loose.map((p) => p.id) });

  // Power: each pole with its wires, from one to the closest next.
  const left = new Set(layout.parts.filter((p) => defOf(p)?.pole).sort((a, b) => { const p = off(partBox(a, catalog)), q = off(partBox(b, catalog)); return p.x + p.y - q.x - q.y; })), poles: PlacedPart[] = [];
  while (left.size) { const last = poles.at(-1); let next = [...left][0]!; if (last) for (const p of left) if (Math.hypot(p.x - last.x, p.y - last.y) < Math.hypot(next.x - last.x, next.y - last.y)) next = p; left.delete(next); poles.push(next); }
  poles.forEach((p, i) => { number(p); turn.set(p.id, order.length + i); });
  const wired = new Map<string, { lines: string[]; ids: string[] }>(), isPole = (id: string) => { const p = parts.get(id); return !!p && !!defOf(p)?.pole; };
  const node = (r: PortRef) => { const p = parts.get(r.part), port = p && defOf(p) && findPort(defOf(p)!, r.port); return `${label.get(r.part) ?? 'a missing part'}${port?.type === 'power' && port.color ? ` (${port.color.replace('_', ' ')} node)` : ''}`; };
  for (const w of layout.wires) {
    // Between two poles, the wire comes with the one that is placed later.
    const [a, b] = [w.from.part, w.to.part], key = isPole(a) && (!isPole(b) || turn.get(a)! > turn.get(b)!) ? a : b, other = key === a ? b : a, owner = isPole(key) || !isPole(other) ? key : other, g = wired.get(owner) ?? { lines: [], ids: [] };
    g.lines.push(`${node(w.from)} to ${node(w.to)}`); g.ids.push(w.id);
    wired.set(owner, g);
  }
  for (const p of poles) {
    const g = wired.get(p.id), spot = from(p);
    steps.push({ title: `Place ${label.get(p.id)}${g ? ' and wire it' : ''}`, lines: [`${near[0]!.toUpperCase()}${near.slice(1)} corner at ${at(p)}, ${facing(p)}.`, ...(g?.lines ?? [])], ids: [p.id, ...(g?.ids ?? [])], ...spot });
    placed.push(p);
  }
  for (const p of machines) { const g = wired.get(p.id); if (g) steps.push({ title: `Wire ${label.get(p.id)}`, lines: g.lines, ids: [p.id, ...g.ids] }); }
  const supply = (layout.outside ?? []).filter((o) => o.power);
  if (supply.length) steps.push({ title: 'Connect to your power grid', lines: supply.map((o) => `${node(o.at)}: ${o.way === 'in' ? 'needs' : 'gives'} ${amount(o.amount)} MF/s ${o.power}`), ids: supply.map((o) => o.at.part) });
  return steps;
}

/** Places of many equal parts, such as the trees of a farm, with those side by side in one line. */
function rowsOf(group: PlacedPart[], def: PartDef, at: (p: PlacedPart) => string): string[] {
  const wide = def.size.x, rows: PlacedPart[][] = [];
  for (const p of [...group].sort((a, b) => a.y - b.y || a.x - b.x)) { const last = rows.at(-1), end = last?.at(-1); if (end && end.y === p.y && end.x + wide === p.x) last!.push(p); else rows.push([p]); }
  return rows.map((r) => (r.length > 1 ? `${r.length} side by side, from ${at(r[0]!)} to ${at(r.at(-1)!)}` : `1 at ${at(r[0]!)}`));
}

/** Places of pipe pieces. Straight pieces in a row become one line. */
function describe(pieces: PlacedPart[], catalog: Catalog, at: (p: PlacedPart | Box) => string): string[] {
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
      const a = row[i]!, wide = catalog.get(a.partId)!.size.y, tile = (n: number): Box => (across ? { x: n, y: a.y, width: 1, height: wide } : { x: a.x, y: n, width: wide, height: 1 });
      out.push(`Straight ${across ? 'across' : 'down'} from ${at(tile(pos(a)))}${end - pos(a) > 1 ? ` to ${at(tile(end - 1))}` : ''} (${list([...kinds].map(([k, n]) => `${n} ${k}`))})`);
      i = j;
    }
  }
  return out;
}
