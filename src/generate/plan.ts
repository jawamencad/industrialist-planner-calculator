import type { PartDef, ProductPort, ProductType } from '../engine/types';
import type { Line, PortResult, Solved } from '../line/model';
import { farmSpec, type FarmSpec } from './farm';
import type { GasTurbineSpec, TurbineSpec } from './turbine';
import { CAPACITY } from './router';

/** What the generator needs to know about a production line. */
export interface Plan { steps: PlanStep[]; flows: PlanFlow[] }
export interface PlanFlow { from: string; output: number; to: string; input: number; rate: number }
export interface PlanEnd {
  product: string;
  name: string;
  type: ProductType;
  /** Per second, for all machines together. */
  rate: number;
  ends?: string[];
  /** Every so many ends at least get their share, one for each part of a turbine. */
  each?: number;
  link?: string;
  /** Leftovers need no exit. */
  voidable: boolean;
}
export interface PlanStep {
  id: string;
  machine: string;
  machineId: string;
  count: number;
  inputs: PlanEnd[];
  outputs: PlanEnd[];
  /** What a tree farm is made of. */
  farm?: FarmSpec;
  /** What a steam turbine is made of. */
  turbine?: TurbineSpec;
  /** What a gas turbine is made of. */
  gas?: GasTurbineSpec;
  /** MF/s for one machine at full power. Negative when it makes power. */
  mv: number;
  hv: number;
}

export function planOf(line: Line, solved: Solved): Plan {
  const end = (p: PortResult): PlanEnd => ({ product: p.product, name: p.name, type: p.type, rate: p.rate, voidable: !!p.voidable, ...(p.ends ? { ends: p.ends } : {}), ...(p.link ? { link: p.link } : {}) });
  const steps = line.steps.flatMap((s): PlanStep[] => {
    const r = solved.steps[s.id];
    if (!r || !r.whole.machines) return [];
    const { mvUse, mvOutput, hvUse, hvOutput } = r.power, each = s.count || 1;
    return [{ id: s.id, machine: r.machine, machineId: r.machineId, count: r.whole.machines, inputs: r.inputs.map(end), outputs: r.outputs.map(end), mv: (mvUse - mvOutput) / each, hv: (hvUse - hvOutput) / each, ...(r.machineId === 'm_tree_farm' ? { farm: farmSpec({ ...s.settings, ...r.whole.settings }) } : {}), ...(r.turbine ? { turbine: r.turbine } : {}), ...(r.gas ? { gas: r.gas } : {}), ...(r.whole.turbine ? { hv: -r.whole.turbine.hvOutput / r.whole.machines } : {}), ...(r.whole.farm ? { mv: r.whole.farm.mv / r.whole.machines } : {}) }];
  });
  const flows: PlanFlow[] = line.flows.map(({ id, ...f }) => ({ ...f, rate: solved.flows[id]?.rate ?? 0 }));
  // A small tree farm takes what its own sprinklers need, which is more than its part of a large farm. Pumps
  // with room to spare give the rest. Otherwise it comes from outside, like everything a line lacks.
  const room = new Map<string, number>();
  for (const s of steps) {
    const farm = solved.steps[s.id]!.whole.farm;
    farm?.inputs.forEach((need, input) => {
      const end = s.inputs[input]!;
      end.rate = Math.max(end.rate, need);
      let more = end.rate - flows.reduce((n, f) => n + (f.to === s.id && f.input === input ? f.rate : 0), 0);
      for (const f of flows) if (f.to === s.id && f.input === input && more > 1e-9) {
        const from = steps.find((x) => x.id === f.from), whole = solved.steps[f.from]?.whole, out = from?.outputs[f.output];
        if (!from || !out || !whole || from.inputs.length) continue;
        // What the pump already gives too much comes first.
        const over = Math.min(more, Math.max(0, out.rate - flows.reduce((n, x) => n + (x.from === f.from && x.output === f.output ? x.rate : 0), 0)));
        f.rate += over; more -= over;
        if (whole.by !== 'idle') continue;
        const key = `${f.from}/${f.output}`, left = room.get(key) ?? out.rate / whole.used - out.rate, take = Math.min(left, more);
        room.set(key, left - take); f.rate += take; out.rate += take; more -= take;
      }
    });
  }
  return { steps, flows };
}

/**
 * Ends that the recipe data does not name, read from the labels on the machine in game (see
 * `machine-mapping/`). By product, or by the shared name of what passes through.
 */
const LABELS: Record<string, { inputs: Record<string, string[]>; outputs: Record<string, string[]> }> = {
  m_gas_cryogenic_plant: {
    inputs: { coolant: ['port_3'], '*': ['port_1', 'port_2'] },
    outputs: { coolant: ['port_4'], p_lng: ['port_5'], p_methane: ['port_6'], p_ngl: ['port_7'], p_nitrogen: ['port_7'], p_tail_gas: ['port_8'], p_residue: ['port_8'] },
  },
  m_gas_condenser: { inputs: { '*': ['port_1'] }, outputs: { 'p_water-free_gas': ['port_2'], p_hydrogen_sulfide: ['port_3'], p_crude_oil: ['port_4'], p_water: ['port_5'] } },
};

export interface Chosen { ports: ProductPort[] | null; why?: string; /** One small end that needs two pipes. */ double?: true }

/**
 * Picks the pipe ends of one machine for each thing it takes or gives. No end serves two products. A large end is
 * used where small ones are not enough. With `double`, two pipes may start at a small end that can pass that much.
 */
export function chooseEnds(step: PlanStep, def: PartDef, way: 'inputs' | 'outputs', double = false): Chosen[] {
  const all = def.ports.filter((p): p is ProductPort => p.type === 'product' && p.direction !== (way === 'inputs' ? 'output' : 'input'));
  const entries = step[way], labels = LABELS[def.id]?.[way];
  const named = entries.map((e): ProductPort[] => {
    const ids = e.ends ?? (labels?.[e.link ?? ''] ?? labels?.[e.product] ?? labels?.['*'])?.map((p) => `${def.id}_${p}`);
    return (ids ?? []).flatMap((id) => all.filter((p) => p.id === id && p.product_type === e.type));
  });
  // One thing left and one end left belong together.
  for (const type of ['Item', 'Fluid'] as const) {
    const open = entries.flatMap((e, i) => (e.type === type && !named[i]!.length ? [i] : []));
    const spare = all.filter((p) => p.product_type === type && !named.some((n) => n.includes(p)));
    if (open.length === 1 && spare.length === 1 && !entries[open[0]!]!.ends) named[open[0]!] = spare;
  }
  const groups = (p: ProductPort) => p.alternativeTo ?? p.id;
  const result: Chosen[] = entries.map(() => ({ ports: null }));
  const need = entries.map((e) => e.rate / step.count);
  const order = entries.map((_, i) => i).filter((i) => need[i]! > 1e-9).sort((a, b) => named[a]!.length - named[b]!.length || a - b);
  const used = new Set<string>();
  const pick = (at: number): boolean => {
    if (at === order.length) return true;
    const i = order[at]!, free = named[i]!.filter((p) => !used.has(groups(p)));
    // Few and small ends first, then more or larger ones until the flow fits.
    const ways: Chosen[] = [], each = entries[i]!.each ?? 1;
    for (const width of [1, 2] as const) {
      const fit = free.filter((p) => p.width === width), n = each * Math.max(1, Math.ceil(need[i]! / each / CAPACITY[width] - 1e-9));
      for (let s = 0; s + n <= fit.length; s++) ways.push({ ports: fit.slice(s, s + n) });
    }
    if (double && each === 1 && need[i]! > CAPACITY[1] + 1e-6 && need[i]! <= 2 * CAPACITY[1] + 1e-6) for (const p of free) if (p.width === 1 && p.product_type === 'Fluid' && (p.capacityL ?? 0) >= need[i]! - 1e-6) ways.push({ ports: [p], double: true });
    for (const found of ways) {
      const ports = found.ports!;
      ports.forEach((p) => used.add(groups(p)));
      result[i] = found;
      if (pick(at + 1)) return true;
      ports.forEach((p) => used.delete(groups(p)));
      result[i] = { ports: null };
    }
    return false;
  };
  if (!pick(0)) {
    // Not everything fits, so each one takes what is left.
    used.clear();
    for (const i of order) {
      const free = named[i]!.filter((p) => !used.has(groups(p)));
      const width = free.some((p) => p.width === 2) && need[i]! > CAPACITY[1] ? 2 : 1, fit = free.filter((p) => p.width === width);
      const n = Math.max(1, Math.ceil(need[i]! / CAPACITY[width] - 1e-9));
      if (fit.length >= n) { result[i] = { ports: fit.slice(0, n) }; fit.slice(0, n).forEach((p) => used.add(groups(p))); }
      else result[i] = { ports: null, why: !named[i]!.length ? `which pipe end is for ${entries[i]!.name} is not known` : free.length ? `one machine ${way === 'inputs' ? 'takes' : 'gives'} ${Math.round(need[i]!)}/s ${entries[i]!.name}, but the pipe there carries ${CAPACITY[1]}/s` : `there is no free pipe end left for ${entries[i]!.name}` };
    }
  }
  entries.forEach((e, i) => { if (need[i]! > 1e-9 && !result[i]!.ports && !result[i]!.why) result[i]!.why = `which pipe end is for ${e.name} is not known`; });
  return result;
}
