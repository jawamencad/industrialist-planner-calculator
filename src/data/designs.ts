import { emptyLayout, newId } from '../engine/edit';
import { isColor } from '../engine/paint';
import type { Area, Connection, DataStatus, Layout, Outside, PlacedPart, Point, Port, PortRef, Report, Wire } from '../engine/types';
import { emptyLine, type CustomData, type Flow, type Line, type LineSettings, type Step } from '../line/model';
import type { GameVersion } from './catalog';

/** Changes to a part's data made in the port editor. */
export interface PartEdit {
  ports: Port[];
  solidCore: Point[] | null;
  dataStatus: DataStatus;
}
export type PartEdits = Record<string, PartEdit>;

export interface Design {
  id: string;
  name: string;
  version: GameVersion;
  layout: Layout;
  /** The production line of the calculator view. */
  line: Line;
  /** The calculator's own save, which `line` was read from. Missing until the calculator saved once. */
  canvas?: object;
}

export const newDesign = (version: GameVersion = '1.1', name = 'New design'): Design => ({ id: newId('d'), name, version, layout: emptyLayout(), line: emptyLine() });

const FORMAT = 'industrialist-planner';
/** 2 added the production line, 3 the calculator's own save. */
const SCHEMA = 3;

/** Text for a file. Edited parts used by the design travel with it. */
export function exportDesign(design: Design, edits: PartEdits): string {
  const used = new Set(design.layout.parts.map((p) => p.partId));
  const own = Object.fromEntries(Object.entries(edits).filter(([id]) => used.has(id)));
  return `${JSON.stringify({ format: FORMAT, schema: SCHEMA, name: design.name, version: design.version, line: design.line, canvas: design.canvas, layout: design.layout, edits: own }, null, 1)}\n`;
}

class Invalid extends Error {}
const fail = (what: string): never => { throw new Invalid(`This file is damaged: ${what}.`); };
type Obj = Record<string, unknown>;
const obj = (v: unknown, what: string): Obj => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : fail(what));
const arr = (v: unknown, what: string): unknown[] => (Array.isArray(v) ? v : fail(what));
const str = (v: unknown, what: string): string => (typeof v === 'string' && v.length > 0 && v.length <= 200 ? v : fail(what));
const num = (v: unknown, what: string): number => (typeof v === 'number' && Number.isFinite(v) && Math.abs(v) < 1e15 ? v : fail(what));
const int = (v: unknown, what: string): number => (Number.isInteger(num(v, what)) && Math.abs(v as number) < 1e6 ? (v as number) : fail(what));
const one = <T extends string>(v: unknown, of: readonly T[], what: string): T => (of.includes(v as T) ? (v as T) : fail(what));

const ref = (v: unknown): PortRef => { const o = obj(v, 'a connection has no end'); return { part: str(o.part, 'a connection end'), port: str(o.port, 'a connection end') }; };

/** Colors are only for looks, so a wrong one is left out instead of refusing the file. */
function parseColors(v: unknown, plain: boolean): Record<string, string> | undefined {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return undefined;
  const list = Object.entries(v).filter((e): e is [string, string] => e[0].length <= 200 && (isColor(e[1]) || (plain && e[1] === '')));
  return list.length ? Object.fromEntries(list) : undefined;
}

export function parseLayout(value: unknown): Layout {
  const o = obj(value, 'it has no layout');
  const parts = arr(o.parts, 'the parts list').map((v): PlacedPart => {
    const p = obj(v, 'a part');
    const rotation = int(p.rotation, 'a part rotation');
    if (rotation < 0 || rotation > 3) fail('a part rotation');
    const paint = parseColors(p.paint, true);
    return { id: str(p.id, 'a part id'), partId: str(p.partId, 'a part type'), x: int(p.x, 'a part position'), y: int(p.y, 'a part position'), rotation: rotation as PlacedPart['rotation'],
      ...(p.step === undefined ? {} : { step: str(p.step, 'the step of a machine') }), ...(p.unused === undefined ? {} : { unused: arr(p.unused, 'the unused ends of a machine').map((x) => str(x, 'the unused ends of a machine')) }),
      ...(p.locked ? { locked: true as const } : {}), ...(paint ? { paint } : {}), ...(p.out === undefined ? {} : { out: one(p.out, ['x', 'y', 'xy'] as const, 'how a machine sticks out') }),
    };
  });
  const connections = arr(o.connections, 'the connection list').map((v): Connection => {
    const c = obj(v, 'a connection');
    return {
      id: str(c.id, 'a connection id'), from: ref(c.from), to: ref(c.to),
      ...(c.productId === undefined ? {} : { productId: str(c.productId, 'a product') }), ...(c.flow === undefined ? {} : { flow: num(c.flow, 'a flow') }),
    };
  });
  const wires = arr(o.wires, 'the wire list').map((v): Wire => {
    const w = obj(v, 'a wire');
    return { id: str(w.id, 'a wire id'), from: ref(w.from), to: ref(w.to), ...(w.power === undefined ? {} : { power: num(w.power, 'a power value') }) };
  });
  const outside = o.outside === undefined ? undefined : arr(o.outside, 'the outside connections').map((v): Outside => {
    const x = obj(v, 'an outside connection'), what = 'an outside connection';
    return {
      id: str(x.id, what), at: ref(x.at), way: one(x.way, ['in', 'out'], what), name: str(x.name, what), amount: num(x.amount, what),
      ...(x.productId === undefined ? {} : { productId: str(x.productId, what) }), ...(x.power === undefined ? {} : { power: one(x.power, ['MV', 'HV'] as const, what) }),
    };
  });
  const report = o.report === undefined ? undefined : arr(o.report, 'the report').map((v): Report => {
    const r = obj(v, 'the report');
    return { message: typeof r.message === 'string' ? r.message.slice(0, 2000) : fail('the report'), parts: arr(r.parts, 'the report').map((x) => str(x, 'the report')) };
  });
  const areas = o.areas === undefined ? undefined : arr(o.areas, 'the locked areas').map((v): Area => {
    const a = obj(v, 'a locked area'), what = 'a locked area', width = int(a.width, what), height = int(a.height, what);
    return width > 0 && height > 0 && width * height <= 1e6 ? { x: int(a.x, what), y: int(a.y, what), width, height } : fail(what);
  });
  const ids = [...parts, ...connections, ...wires, ...(outside ?? [])].map((x) => x.id);
  if (new Set(ids).size !== ids.length) fail('two things share an id');
  const known = new Set(parts.map((p) => p.id));
  if ([...connections, ...wires].some((l) => !known.has(l.from.part) || !known.has(l.to.part))) fail('a connection leads to a missing part');
  const s = obj(o.settings, 'the settings'), colors = parseColors(o.colors, false);
  if (typeof s.clipping !== 'boolean') fail('the settings');
  return { parts, connections, wires, ...(outside ? { outside } : {}), ...(report ? { report } : {}), ...(areas?.length ? { areas } : {}), ...(colors ? { colors } : {}), settings: { quantum: one(s.quantum, ['off', 'simple', 'extreme'], 'the settings'), clipping: s.clipping as boolean } };
}

/** Lines are missing from designs made before the calculator view. */
export function parseLine(value: unknown): Line {
  if (value === undefined) return emptyLine();
  const o = obj(value, 'the production line');
  const steps = arr(o.steps, 'the steps').map((v): Step => {
    const s = obj(v, 'a step'), limit = s.limit === undefined ? null : obj(s.limit, 'a machine limit');
    const count = num(s.count, 'a machine count');
    if (count < 0) fail('a machine count');
    return {
      id: str(s.id, 'a step id'), recipeId: str(s.recipeId, 'a recipe'), count, settings: { ...obj(s.settings, 'the settings of a step') }, x: num(s.x, 'a step position'), y: num(s.y, 'a step position'),
      ...(s.target ? { target: true as const } : {}), ...(limit ? { limit: { kind: one(limit.kind, ['locked', 'capped'], 'a machine limit'), value: num(limit.value, 'a machine limit') } } : {}),
    };
  });
  const port = (v: unknown) => { const n = int(v, 'a connection end'); return n >= 0 ? n : fail('a connection end'); };
  const flows = arr(o.flows, 'the connections of the line').map((v): Flow => {
    const f = obj(v, 'a connection');
    return { id: str(f.id, 'a connection id'), from: str(f.from, 'a connection end'), output: port(f.output), to: str(f.to, 'a connection end'), input: port(f.input) };
  });
  const ids = [...steps, ...flows].map((x) => x.id), known = new Set(steps.map((s) => s.id));
  if (new Set(ids).size !== ids.length) fail('two things share an id');
  if (flows.some((f) => !known.has(f.from) || !known.has(f.to))) fail('a connection leads to a missing step');
  const s = obj(o.settings, 'the world settings');
  const settings: LineSettings = {
    global_pollution: num(s.global_pollution, 'the world settings'), current_month: str(s.current_month, 'the world settings'), difficulty: str(s.difficulty, 'the world settings'), oreNodesEnabled: s.oreNodesEnabled === true,
    ...(s.unlockedResearchIds === undefined ? {} : { unlockedResearchIds: arr(s.unlockedResearchIds, 'the world settings').map((x) => str(x, 'the world settings')) }),
  };
  const customData = o.customData === undefined ? undefined : arr(o.customData, 'the custom data').map((v): CustomData[number] => { const c = obj(v, 'the custom data'); return { id: str(c.id, 'the custom data'), data: obj(c.data, 'the custom data') }; });
  return { steps, flows, settings, ...(customData ? { customData } : {}) };
}

/** The calculator checks its save itself when it opens it. */
export const parseCanvas = (value: unknown): { canvas?: object } => (value === undefined ? {} : { canvas: obj(value, 'the calculator save') });

const DIRECTIONS = ['input', 'output', 'both'] as const;
export function parseEdits(value: unknown): PartEdits {
  return Object.fromEntries(Object.entries(obj(value, 'the edited parts')).map(([id, v]) => {
    const e = obj(v, 'an edited part');
    const ports = arr(e.ports, 'the ends of an edited part').map((x): Port => {
      const p = obj(x, 'an end of an edited part'), what = 'an end of an edited part';
      const base = { id: str(p.id, what), x: num(p.x, what), y: num(p.y, what), direction: one(p.direction, DIRECTIONS, what) };
      if (p.type === 'power') return { ...base, type: 'power', power_type: one(p.power_type, ['MV', 'HV', 'Logic', 'Data'], what), ...(p.color === undefined ? {} : { color: str(p.color, what) }) };
      const width = int(p.width, what);
      if (p.type !== 'product' || width < 1 || width > 2) fail(what);
      return {
        ...base, type: 'product', x: int(p.x, what), y: int(p.y, what), width, side: one(p.side, ['top', 'right', 'bottom', 'left'], what), product_type: one(p.product_type, ['Item', 'Fluid'], what),
        ...(p.lane === undefined ? {} : { lane: str(p.lane, what) }), ...(p.alternativeTo === undefined ? {} : { alternativeTo: str(p.alternativeTo, what) }),
      };
    });
    if (new Set(ports.map((p) => p.id)).size !== ports.length) fail('two ends share an id');
    const solidCore = e.solidCore === null ? null : arr(e.solidCore, 'a solid core').map((t) => { const p = obj(t, 'a solid core'); return { x: int(p.x, 'a solid core'), y: int(p.y, 'a solid core') }; });
    return [str(id, 'an edited part'), { ports, solidCore, dataStatus: one(e.dataStatus, ['edited', 'incomplete'], 'an edited part') }];
  }));
}

/** Whether a file is a save exported from the Industrialist Calculator. */
export function isCalculatorSave(raw: unknown): raw is { name?: unknown } {
  const save = raw as { nodes?: unknown; edges?: unknown; data?: { nodes?: unknown; edges?: unknown } } | null;
  return !!save && typeof save === 'object' && [save, save.data].some((s) => !!s && Array.isArray(s.nodes) && Array.isArray(s.edges));
}

/** Reads an exported file. Throws an error with a plain message when it cannot be used. */
export function importDesign(text: string): { design: Design; edits: PartEdits } {
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { throw new Error('This is not a planner file.'); }
  if (!raw || typeof raw !== 'object' || (raw as Obj).format !== FORMAT) throw new Error('This is not a planner file or a calculator save.');
  const o = raw as Obj;
  if (typeof o.schema !== 'number' || o.schema > SCHEMA) throw new Error('This file was made by a newer version of the planner.');
  return {
    design: { id: newId('d'), name: str(o.name, 'the name'), version: one(o.version, ['1.0', '1.1'], 'the game version'), layout: parseLayout(o.layout), line: parseLine(o.line), ...parseCanvas(o.canvas) },
    edits: parseEdits(o.edits ?? {}),
  };
}
