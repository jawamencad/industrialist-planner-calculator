import { partShape, rotatedSize } from '../engine/geometry';
import type { PartDef, PlacedPart } from '../engine/types';
import type { Assembled } from './farm';

type Catalog = ReadonlyMap<string, PartDef>;
/** How many High and Low Pressure Turbines a steam turbine has. */
export interface TurbineSpec { hpt: number; lpt: number }
const INPUT = 'm_turbine_input', OUTPUT = 'm_turbine_output';
/** The parts of a steam turbine, from the steam input to its output. */
export const TURBINE_PARTS = [INPUT, 'm_high_pressure_turbine', 'm_intermediate_pressure_turbine', 'm_low_pressure_turbine', 'm_turbine_generator', OUTPUT];
const order = ({ hpt, lpt }: TurbineSpec) => [INPUT, ...Array<string>(hpt).fill(TURBINE_PARTS[1]!), TURBINE_PARTS[2]!, ...Array<string>(Math.max(1, lpt)).fill(TURBINE_PARTS[3]!), TURBINE_PARTS[4]!, OUTPUT];

/** Builds a turbine as if it were one machine: all parts in one line without gaps, in the order from the wiki. */
export function buildTurbine(spec: TurbineSpec, catalog: Catalog, name: string): Assembled | null {
  const defs = order(spec).map((id) => catalog.get(id));
  if (defs.some((d) => !d)) return null;
  const parts: PlacedPart[] = [], ends: Assembled['ends'] = new Map(), ports: PartDef['ports'] = [];
  let x = 0;
  for (const def of defs as PartDef[]) {
    const id = `t${parts.length}`;
    parts.push({ id, partId: def.id, x, y: 0, rotation: 0 });
    for (const p of def.ports) { ports.push({ ...p, x: p.x + x }); ends.set(p.id, { part: id, port: p.id }); }
    x += def.size.x;
  }
  const size = { x, y: Math.max(...defs.map((d) => d!.size.y)) };
  // As solid as its parts are.
  const core = defs.some((d) => d!.solidCore) ? parts.flatMap((p) => partShape(catalog.get(p.partId)!, 0).core.map((t) => ({ x: t.x + p.x, y: t.y }))) : null;
  return { def: { id: `turbine:${name}`, name: `Modular Turbine ${spec.hpt}:${spec.lpt}`, kind: 'machine', tier: 4, cost: defs.reduce((s, d) => s + d!.cost, 0), size, ports, dataStatus: 'from-wiki', solidCore: core }, parts, ends };
}

/** Parts of steam turbines that stand end to end, and so belong together. */
export function turbineJoints(parts: PlacedPart[], catalog: Catalog): [string, string][] {
  const own = parts.flatMap((p) => { const i = TURBINE_PARTS.indexOf(p.partId); return i < 0 ? [] : [{ p, i, size: rotatedSize(catalog.get(p.partId)!.size, p.rotation) }]; }), out: [string, string][] = [];
  for (const [n, a] of own.entries()) for (const b of own.slice(n + 1)) {
    if (a.p.rotation % 2 !== b.p.rotation % 2 || (a.i === 0 && b.i === 5) || (a.i === 5 && b.i === 0)) continue;
    const across = a.p.rotation % 2 === 0, touch = across ? a.p.y === b.p.y && (a.p.x + a.size.x === b.p.x || b.p.x + b.size.x === a.p.x) : a.p.x === b.p.x && (a.p.y + a.size.y === b.p.y || b.p.y + b.size.y === a.p.y);
    if (touch) out.push([a.p.id, b.p.id]);
  }
  return out;
}
