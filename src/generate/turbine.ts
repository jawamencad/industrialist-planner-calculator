import { partShape, rotatedSize } from '../engine/geometry';
import type { PartDef, PlacedPart, Rotation } from '../engine/types';
import type { Assembled } from './farm';
import type { PlanEnd, PlanStep } from './plan';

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
  // A gas turbine is 8 tiles wide all along. Two that meet at their ends stay two.
  const gas = parts.flatMap((p) => (isGasPart(p.partId) ? [{ p, size: rotatedSize(catalog.get(p.partId)!.size, p.rotation), last: p.partId === GENERATOR ? 1 : p.partId === GAS_PARTS.at(-1) ? 2 : 0 }] : []));
  for (const [n, a] of gas.entries()) for (const b of gas.slice(n + 1)) {
    if (a.last + b.last === 3 && a.last && b.last) continue;
    const across = a.size.y === 8 && b.size.y === 8 && a.p.y === b.p.y && (a.p.x + a.size.x === b.p.x || b.p.x + b.size.x === a.p.x), down = a.size.x === 8 && b.size.x === 8 && a.p.x === b.p.x && (a.p.y + a.size.y === b.p.y || b.p.y + b.size.y === a.p.y);
    if (across || down) out.push([a.p.id, b.p.id]);
  }
  return out;
}

/** How many of each part a gas turbine has, besides the parts it has once. */
export interface GasTurbineSpec { blades: number; chambers: number; compressors: number; intakes: number; exchangers: number }
const GENERATOR = 'm_gas_turbine_generator', CHAMBER = 'm_gas_turbine_combustion_chamber_1', EXCHANGER = 'm_gas_turbine_heat_exchanger';
/** The parts of a gas turbine in the order from the wiki. */
export const GAS_PARTS = [GENERATOR, 'm_gas_turbine_exhaust', EXCHANGER, 'm_gas_turbine_blades', CHAMBER, 'm_gas_turbine_medium_compressor', 'm_gas_turbine_large_compressor', 'm_gas_turbine_air_intake_2', 'm_gas_turbine_air_intake_1'];
/** Combustion Chamber2 is the mirror image of Combustion Chamber1, so either may stand there. */
const isGasPart = (id: string) => GAS_PARTS.includes(id) || id === 'm_gas_turbine_combustion_chamber_2';

/** Builds a gas turbine as if it were one machine, and names the ends for its fuel, oil and water. */
export function buildGasTurbine(spec: GasTurbineSpec, step: PlanStep, catalog: Catalog, name: string): { turbine: Assembled; step: PlanStep } | null {
  const counts = [1, 1, spec.exchangers, spec.blades, spec.chambers, spec.compressors, 1, spec.intakes, 1], ids = GAS_PARTS.flatMap((id, i) => Array<string>(counts[i]!).fill(id));
  if (ids.some((id) => !catalog.has(id))) return null;
  const parts: PlacedPart[] = [], ends: Assembled['ends'] = new Map(), ports: PartDef['ports'] = [], of = new Map<string, string[]>();
  let x = 0, high = 0;
  for (const partId of ids) {
    // Most parts are drawn with the generator above them. It stands on the left here, with its shaft on its right.
    const def = catalog.get(partId)!, id = `t${parts.length}`, rotation = (partId === GENERATOR || partId === 'm_gas_turbine_large_compressor' ? 0 : 3) as Rotation, size = rotatedSize(def.size, rotation), shape = partShape(def, rotation);
    parts.push({ id, partId, x, y: 0, rotation });
    const put = (port: string) => { const end = `${id}_${port}`; ends.set(end, { part: id, port }); of.set(port, [...(of.get(port) ?? []), end]); return end; };
    for (const e of shape.ends) ports.push({ ...e.port, id: put(e.port.id), side: e.side, x: x + Math.min(...e.tiles.map((t) => t.x)), y: Math.min(...e.tiles.map((t) => t.y)) });
    for (const n of shape.nodes) ports.push({ ...n.port, id: put(n.port.id), x: x + n.centre.x - 0.5, y: n.centre.y - 0.5 });
    x += size.x; high = Math.max(high, size.y);
  }
  const at = (part: string, ...list: number[]) => list.flatMap((n) => of.get(`${part}_port_${n}`) ?? []);
  // Water goes through each Heat Exchanger. Its two sides are alike, and the second one only serves for more than one pipe.
  const water = (e: PlanEnd, ...sides: number[]): PlanEnd => ({ ...e, ends: at(EXCHANGER, ...sides), each: spec.exchangers });
  const inputs = step.inputs.map((e, i): PlanEnd => (i === 0 ? { ...e, ends: at(CHAMBER, 1), each: spec.chambers } : spec.exchangers && i === step.inputs.length - 1 ? water(e, 1, 2) : { ...e, ends: at(GENERATOR, 1) }));
  const def: PartDef = { id: `gas:${name}`, name: 'Gas Turbine', kind: 'machine', tier: 3, cost: ids.reduce((s, id) => s + catalog.get(id)!.cost, 0), size: { x, y: high }, ports, dataStatus: 'from-wiki', solidCore: null };
  return { turbine: { def, parts, ends }, step: { ...step, inputs, outputs: step.outputs.map((e) => water(e, 3, 4)) } };
}
