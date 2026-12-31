// Connects our line to the calculator's own calculation code in src/calc. That code is large, so
// load this file only when a line is shown or solved.
import { getMachine, getProduct, initializeDatabase, rebuildActiveDatabase, resolveActiveRecipe } from '../calc/data/lookup';
import { getSpecialRecipe } from '../calc/data/registry';
import { applySaveSettings, deserializeCanvas, serializeCanvas } from '../calc/persistence/transformer';
import { solveFlowPipeline, type SolverPipelineResult } from '../calc/solver/solverPipeline';
import { useGlobalSettingsStore } from '../calc/stores/useGlobalSettingsStore';
import type { Recipe, RecipeInput, RecipeOutput } from '../calc/types/data';
import { isRecipeNode, type RecipeNodeType } from '../calc/types/nodes';
import type { RecipeComputeHelpers } from '../calc/types/specialRecipes';
import { getRecipeOptimizationMetrics } from '../calc/utils/optimizationMetrics';
import { ceilMachineCount } from '../calc/utils/precision';
import { getRecipePowerTotals } from '../calc/utils/recipePower';
import type { GameVersion } from '../data/catalog';
import type { CustomData, Line, LineProblem, LineSettings, PortResult, ProductTotal, Side, Solved, Step, StepResult, Whole } from './model';

export const ready = initializeDatabase;
const handle = (step: string, side: Side, index: number) => `${step}-${side}-${index}`;
const productType = (p: { type?: string } | undefined): 'Item' | 'Fluid' => (p?.type === 'Item' ? 'Item' : 'Fluid');

let loadedCustom: CustomData | undefined;
function loadCustom(data: CustomData | undefined) {
  if (data !== loadedCustom && JSON.stringify(data) !== JSON.stringify(loadedCustom)) rebuildActiveDatabase(data ?? []);
  loadedCustom = data;
}
/** The calculator's code reads the version, settings and custom data from shared places. */
function use(line: Line, version: GameVersion) {
  loadCustom(line.customData);
  applySaveSettings({ ...line.settings, gameVersion: version, showVariantLimited: true } as Parameters<typeof applySaveSettings>[0]);
  return useGlobalSettingsStore.getState().settings;
}

function toGraph(line: Line, version: GameVersion) {
  const nodes = line.steps.map((s): RecipeNodeType => ({
    id: s.id, type: 'recipe', position: { x: s.x, y: s.y },
    data: { recipeId: s.recipeId, gameVersion: version, machineCount: s.count, settings: s.settings, ...(s.target ? { isTarget: true } : {}), ...(s.limit ? { machineCountConstraint: s.limit } : {}) },
  }));
  const edges = line.flows.map((f) => ({ id: f.id, source: f.from, target: f.to, sourceHandle: handle(f.from, 'output', f.output), targetHandle: handle(f.to, 'input', f.input) }));
  return { nodes, edges };
}

function fromGraph(nodes: readonly unknown[], edges: readonly { id: string; source: string; target: string; sourceHandle?: string | null; targetHandle?: string | null }[]): Pick<Line, 'steps' | 'flows'> {
  const index = (h: string | null | undefined) => Number(h!.slice(h!.lastIndexOf('-') + 1));
  return {
    steps: (nodes as RecipeNodeType[]).filter(isRecipeNode).map(({ id, position, data }) => ({
      id, recipeId: data.recipeId, count: data.machineCount, settings: data.settings ?? {}, x: Math.round(position.x), y: Math.round(position.y),
      ...(data.isTarget ? { target: true as const } : {}), ...(data.machineCountConstraint ? { limit: data.machineCountConstraint } : {}),
    })),
    flows: edges.map((e) => ({ id: e.id, from: e.source, output: index(e.sourceHandle), to: e.target, input: index(e.targetHandle) })),
  };
}

/** The recipe of a step under the conditions of a solved line, for any number of machines. */
function recipeAt(step: Step, count: number, settings: Record<string, unknown>, line: Line, version: GameVersion, r: SolverPipelineResult): Recipe | undefined {
  const flows = r.results.get(step.id);
  const linked = (side: Side, i: number) => line.flows.filter((f) => (side === 'input' ? f.to === step.id && f.input === i : f.from === step.id && f.output === i));
  const rate = (side: Side, i: number) => (side === 'input' ? flows?.inputFlows : flows?.outputFlows)?.[i]?.connected ?? 0;
  const helpers: RecipeComputeHelpers = {
    resolveProduct: (side, i) => r.resolvedProducts[handle(step.id, side, i)] ?? '',
    hasConnection: (side, i) => linked(side, i).length > 0,
    getFlowRate: rate, getConnectedRate: rate, flowRatesResolved: true, machineCount: count,
  };
  return resolveActiveRecipe(step.recipeId, settings, undefined, helpers, { temperatureInputOverrides: r.inputTemps[step.id], suppressStoreTemperatureOverrides: true, gameVersion: version });
}

const perSecond = (recipe: Recipe, entry: RecipeInput | RecipeOutput, count: number) => (entry.quantity / recipe.cycle_time) * (entry.independentOfMachineCount ? 1 : count);
const close = (a: number, b: number) => a === b || Math.abs(a - b) <= 1e-6 * Math.max(1, Math.abs(a), Math.abs(b));

/**
 * Extra power used by `b` when both take and make the same in total, or null when they do not.
 * Temperatures may differ and are checked later.
 */
function compare(a: Recipe, countA: number, b: Recipe, countB: number): number | null {
  const pa = getRecipePowerTotals(a, countA), pb = getRecipePowerTotals(b, countB);
  const pollution = (r: Recipe, n: number) => r.pollution * (r.pollutionIndependentOfMachineCount ? 1 : n);
  const same = (['inputs', 'outputs'] as const).every((side) => a[side].length === b[side].length
    && a[side].every((e, i) => e.product_id === b[side][i]!.product_id && close(perSecond(a, e, countA), perSecond(b, b[side][i]!, countB))))
    && close(pa.output, pb.output) && (close(pa.use, pb.use) || pb.use > pa.use) && close(pollution(a, countA), pollution(b, countB));
  return !same ? null : close(pa.use, pb.use) ? 0 : pb.use - pa.use;
}

/** Settings that give an amount per machine. Whether lowering them works is always tested. */
const PER_MACHINE = /(^|_)flow(_rate|_per_second)?$|_input_per_second$|^input_power$/;

/** The parts of a tree farm that follow from its size. */
const FARM_PARTS = ['tree_count', 'harvester_count', 'sprinkler_count', 'outputs_count'];

/**
 * A part of a tree farm is not a whole farm that waits, but a smaller farm: 0.01 farms of 600 trees are 6
 * trees. More than one farm is shared out over equal farms. Each part is rounded up by itself.
 */
function sizeFarm(step: Step, all: Record<string, unknown>, line: Line, version: GameVersion, r: SolverPipelineResult): Whole | null {
  const machines = ceilMachineCount(step.count), part = step.count / machines, up = (n: number) => Math.max(1, Math.ceil(n - 1e-6));
  const settings = Object.fromEntries(FARM_PARTS.map((k) => [k, up(Number(all[k]) * part)]));
  const recipe = recipeAt(step, machines, { ...step.settings, ...settings }, line, version, r);
  if (!recipe) return null;
  return { machines, used: (Number(all.tree_count) * part) / settings.tree_count!, by: 'farm', settings, farm: { name: recipe.name, inputs: recipe.inputs.map((e) => perSecond(recipe, e, machines)), mv: getRecipePowerTotals(recipe, machines).mvUse } };
}

/**
 * A part of an automatic turbine is one whole turbine with less steam: 0.85 turbines for 12,000/s are one for
 * 10,200/s. With readings of the user's own, nobody knows what less steam gives, so those only wait.
 */
function sizeTurbine(step: Step, all: Record<string, unknown>, line: Line, version: GameVersion, r: SolverPipelineResult): Whole | null {
  const machines = ceilMachineCount(step.count), used = step.count / machines, settings = { steam_flow: Number(all.steam_flow) * used };
  const recipe = all.setup === 'best' ? recipeAt(step, machines, { ...step.settings, ...settings }, line, version, r) : undefined, parts = recipe && turbineOf(recipe, step, version).turbine;
  return recipe && parts ? { machines, used, by: 'settings', settings, turbine: { name: recipe.name, ...parts, hvOutput: getRecipePowerTotals(recipe, machines).hvOutput } } : null;
}

function roundUp(step: Step, line: Line, version: GameVersion, r: SolverPipelineResult): Whole {
  const machines = ceilMachineCount(step.count);
  if (!machines || close(machines, step.count)) return { machines, used: machines ? 1 : 0, by: 'exact', settings: {} };
  const used = step.count / machines, idle: Whole = { machines, used, by: 'idle', settings: {} };
  const special = getSpecialRecipe(step.recipeId, version);
  if (!special) return idle;
  const all: Record<string, unknown> = { ...Object.fromEntries(Object.entries(special.settings).map(([k, d]) => [k, d.default])), ...step.settings };
  if (special.base.machine_id === 'm_tree_farm') return sizeFarm(step, all, line, version, r) ?? idle;
  if (special.base.machine_id === 'm_modular_turbine') return sizeTurbine(step, all, line, version, r) ?? idle;
  const now = recipeAt(step, step.count, step.settings, line, version, r);
  const test = (settings: Record<string, unknown>) => { const next = recipeAt(step, machines, settings, line, version, r); return now && next ? compare(now, step.count, next, machines) : null; };
  const found = (by: Whole['by'], extra: number, settings = {}): Whole => ({ machines, used, by, settings, ...(extra ? { extraPower: extra } : {}) });
  const flow = test(step.settings);
  if (flow !== null) return found('flow', flow);
  const lowered = Object.fromEntries(Object.entries(special.settings)
    .filter(([k, d]) => d.type === 'number' && PER_MACHINE.test(k) && Number(all[k]) > 0 && (!d.visibleWhen || d.visibleWhen(all)))
    .map(([k]) => [k, Number(all[k]) * used]));
  const extra = Object.keys(lowered).length ? test({ ...step.settings, ...lowered }) : null;
  return extra === null ? idle : found('settings', extra, lowered);
}

/** What a steam turbine is built from. In V1.1 the recipe says so, in V1.0 its settings do. */
function turbineOf(recipe: Recipe, step: Step, version: GameVersion): Pick<StepResult, 'turbine' | 'gas'> {
  if (recipe.machine_id === 'm_gas_turbine') {
    const p = (recipe as { parts?: Record<string, number> }).parts, n = (k: string, least = 0) => Math.max(least, Math.round(Number(p?.[k] ?? 0)));
    return p ? { gas: { blades: n('blades', 1), chambers: n('chambers', 1), compressors: n('medium_compressors'), intakes: n('air_intakes'), exchangers: n('heat_exchangers') } } : {};
  }
  if (recipe.machine_id !== 'm_modular_turbine') return {};
  const parts = (recipe as { parts?: Record<string, number> }).parts ?? step.settings, by = getSpecialRecipe(step.recipeId, version)?.settings, count = (k: string) => Math.max(0, Math.round(Number(parts[k] ?? by?.[k]?.default ?? 0)));
  return count('lpt_count') ? { turbine: { hpt: count('hpt_count'), lpt: count('lpt_count') } } : {};
}

const degrees = (t: number) => `${t.toLocaleString('en-US', { maximumFractionDigits: 1 })} °C`;

export function solve(line: Line, version: GameVersion): Solved {
  const settings = use(line, version);
  const { nodes, edges } = toGraph(line, version);
  const r = solveFlowPipeline(nodes, edges, settings);
  const problems: LineProblem[] = [];
  const steps: Solved['steps'] = {}, flows: Solved['flows'] = {};
  const totals: Solved['totals'] = { machines: 0, mvUse: 0, mvOutput: 0, hvUse: 0, hvOutput: 0, pollution: 0, cost: 0, models: 0 };
  const needed = new Map<string, ProductTotal>(), made = new Map<string, ProductTotal>();
  const add = (to: Map<string, ProductTotal>, p: PortResult, rate: number, step: string) => {
    const t = to.get(p.product) ?? { product: p.product, name: p.name, type: p.type, rate: 0, steps: [] };
    t.rate += rate;
    if (!t.steps.includes(step)) t.steps.push(step);
    to.set(p.product, t);
  };

  for (const f of line.flows) {
    const a = r.nodeRecipes[f.from]?.outputs[f.output], b = r.nodeRecipes[f.to]?.inputs[f.input];
    const ok = !!a && !!b && r.resolvedProducts[handle(f.from, 'output', f.output)] === r.resolvedProducts[handle(f.to, 'input', f.input)];
    const temperature = r.edgeTemps[f.id];
    flows[f.id] = { rate: ok ? (r.edgeFlows[f.id] ?? 0) : 0, ok, ...(temperature === undefined ? {} : { temperature }) };
  }
  const missing: string[] = [];
  for (const s of line.steps) {
    const recipe = r.nodeRecipes[s.id], result = r.results.get(s.id);
    if (!recipe || !result) { missing.push(s.id); continue; }
    const machine = getMachine(recipe.machine_id, version), special = getSpecialRecipe(s.recipeId, version);
    const port = (side: Side) => (entry: RecipeInput | RecipeOutput, i: number): PortResult => {
      const product = r.resolvedProducts[handle(s.id, side, i)] || entry.product_id, p = getProduct(product, version);
      const flow = (side === 'input' ? result.inputFlows : result.outputFlows)[i]!;
      const links = line.flows.filter((f) => (side === 'input' ? f.to === s.id && f.input === i : f.from === s.id && f.output === i) && flows[f.id]!.ok).length;
      const temperature = side === 'input' ? r.inputTemps[s.id]?.[i] : (entry as RecipeOutput).temperature;
      return {
        product, name: p?.name ?? entry.product_id, type: entry.handle_type ? (entry.handle_type === 'item' ? 'Item' : 'Fluid') : productType(p), rate: flow.rate, connected: flow.connected, links,
        ...(temperature === undefined || temperature === null ? {} : { temperature }), ...((entry as RecipeOutput).voidable ? { voidable: true } : {}),
        ...(entry.variable || entry.independentOfMachineCount ? { variable: true } : {}), ...(entry.port_ids?.length ? { ends: entry.port_ids } : {}), ...(entry.product_link_id ? { link: entry.product_link_id } : {}), short: flow.hasDeficiency && !(links && flow.rate - flow.connected < CLOSE * flow.rate), spare: flow.hasExcess,
      };
    };
    const { mvUse, mvOutput, hvUse, hvOutput } = getRecipePowerTotals(recipe, s.count);
    const name = machine?.name ?? 'Unknown machine';
    const step: StepResult = { recipe: recipe.name, machine: name, machineId: recipe.machine_id, inputs: recipe.inputs.map(port('input')), outputs: recipe.outputs.map(port('output')), power: { mvUse, mvOutput, hvUse, hvOutput }, whole: roundUp(s, line, version, r), ...turbineOf(recipe, s, version) };
    steps[s.id] = step;
    const built = step.whole.turbine;
    if (built) {
      step.turbine = { hpt: built.hpt, lpt: built.lpt };
      if (hvOutput > 0 && !built.hvOutput) problems.push({ severity: 'warning', message: `${step.whole.machines > 1 ? `Each of the ${step.whole.machines} turbines gets` : 'The turbine gets'} ${amount(step.whole.settings.steam_flow!)} steam/s. That is too little to run it.`, steps: [s.id] });
    }

    for (const p of step.inputs) {
      if (!p.short) continue;
      if (p.links) problems.push({ severity: 'warning', message: `${name} gets ${amount(p.connected)} of the ${amount(p.rate)}/s ${p.name} it needs.`, steps: [s.id] });
      else add(needed, p, p.rate, s.id);
    }
    for (const p of step.outputs) if (p.spare && !p.voidable) add(made, p, p.rate - p.connected, s.id);

    const { machines, farm } = step.whole, m = getRecipeOptimizationMetrics(recipe, farm ? { ...s.settings, ...step.whole.settings } : s.settings, settings);
    totals.machines += machines;
    totals.mvUse += mvUse; totals.mvOutput += mvOutput; totals.hvUse += hvUse; totals.hvOutput += hvOutput;
    totals.pollution += recipe.pollution * (recipe.pollutionIndependentOfMachineCount || special?.pollutionIndependentOfMachineCount ? 1 : s.count);
    totals.cost += machines && m.hasInfiniteMachineCost ? Infinity : m.machineCostPerWholeMachine * machines + m.machineCostIndependentOfMachineCount;
    totals.models += m.modelCountPerWholeMachine * machines + m.modelCountIndependentOfMachineCount;
  }

  if (missing.length) problems.push({ severity: 'error', message: `${missing.length === 1 ? '1 step uses a recipe that does' : `${missing.length} steps use recipes that do`} not exist in V${version}.`, steps: missing });

  const machineOf = (id: string) => steps[id]?.machine ?? 'A step';
  for (const f of line.flows) {
    if (!flows[f.id]!.ok && steps[f.from] && steps[f.to]) problems.push({ severity: 'error', message: `The connection from ${machineOf(f.from)} to ${machineOf(f.to)} no longer fits. Delete it, or change the settings back.`, steps: [f.from, f.to], flows: [f.id] });
  }
  const limits = (x: SolverPipelineResult) => new Map(x.temperatureDiagnostics.propagation.temperatureInputLimitViolations.map((v) => [`${v.nodeId}/${v.inputIndex}`, v]));
  const limitText = (v: { nodeId: string; inputIndex: number; temperature: number; min?: number; max?: number }) => {
    const over = v.max !== undefined && v.temperature > v.max, bound = over ? v.max : v.min;
    return `${steps[v.nodeId]?.inputs[v.inputIndex]?.name ?? 'An input'} reaches ${machineOf(v.nodeId)} at ${degrees(v.temperature)}${bound === undefined ? ', outside its limits' : `, ${over ? 'above its limit' : 'below the minimum'} of ${degrees(bound)}`}`;
  };
  const converged = r.temperatureDiagnostics.converged;
  const violations = limits(r);
  for (const v of violations.values()) problems.push({ severity: 'error', message: `${limitText(v)}.`, steps: [v.nodeId] });
  if (!converged && !violations.size) {
    const loop = r.temperatureDiagnostics.propagation.loops.filter((l) => !l.converged).flatMap((l) => l.nodeIds);
    problems.push({ severity: 'error', message: 'The temperatures in this loop never settle, so the numbers here are not reliable.', steps: loop.length ? loop : line.steps.map((s) => s.id) });
  }
  if (converged) problems.push(...checkRounding(line, version, r, steps, limits, limitText));
  return { steps, flows, totals, needed: sorted(needed), made: sorted(made), problems, converged };
}

/** A connected input this close to full counts as full. Typed machine counts are often rounded. */
const CLOSE = 0.0005;
const sorted = (m: Map<string, ProductTotal>) => [...m.values()].sort((a, b) => a.name.localeCompare(b.name));
const amount = (n: number) => n.toLocaleString('en-US', n !== 0 && Math.abs(n) < 0.1 ? { maximumSignificantDigits: 2 } : { maximumFractionDigits: 2 });

/** Solves again with whole machines. Lower flow per machine can change temperatures. */
function checkRounding(line: Line, version: GameVersion, before: SolverPipelineResult, steps: Solved['steps'], limits: (r: SolverPipelineResult) => Map<string, { nodeId: string; inputIndex: number; temperature: number; min?: number; max?: number }>, limitText: (v: { nodeId: string; inputIndex: number; temperature: number; min?: number; max?: number }) => string): LineProblem[] {
  const adjusted = line.steps.filter((s) => { const by = steps[s.id]?.whole.by; return by === 'settings' || by === 'flow'; });
  if (!adjusted.length) return [];
  const { nodes, edges } = toGraph(wholeLine(line, steps), version);
  const after = solveFlowPipeline(nodes, edges, useGlobalSettingsStore.getState().settings);
  const text = 'After rounding up the machines, ';
  if (!after.temperatureDiagnostics.converged && !limits(after).size) return [{ severity: 'error', message: `${text}the temperatures never settle.`, steps: adjusted.map((s) => s.id) }];
  const out: LineProblem[] = [], old = limits(before);
  for (const [k, v] of limits(after)) if (!old.has(k)) out.push({ severity: 'error', message: `${text}${limitText(v)}.`, steps: [v.nodeId] });
  // Less going round in a loop is fine. What counts is what the line gives, and what a machine lacks.
  const less = (now: number, was: number) => was - now > 1e-4 * Math.max(1e-6, was);
  const given = (r: SolverPipelineResult) => {
    const m = new Map<string, number>();
    for (const s of line.steps) r.results.get(s.id)?.outputFlows.forEach((o, i) => { const p = steps[s.id]?.outputs[i]; if (p && !p.voidable) m.set(p.name, (m.get(p.name) ?? 0) + Math.max(0, o.rate - o.connected)); });
    return m;
  };
  const reaches = (from: string, to: string) => {
    const seen = new Set([from]);
    for (const id of seen) for (const f of line.flows) if (f.from === id) seen.add(f.to);
    return seen.has(to);
  };
  const was = given(before), now = given(after);
  for (const [name, rate] of was) if (less(now.get(name) ?? 0, rate)) out.push({ severity: 'warning', message: `${text}the line gives ${amount(now.get(name) ?? 0)} instead of ${amount(rate)}/s ${name}.`, steps: adjusted.map((s) => s.id) });
  for (const s of line.steps) {
    const a = before.results.get(s.id), info = steps[s.id];
    after.results.get(s.id)?.inputFlows.forEach((f, i) => {
      const p = info?.inputs[i], old = a?.inputFlows[i];
      if (p?.links && old && less(f.connected, f.rate) && !less(old.connected, old.rate) && !line.flows.some((x) => x.to === s.id && x.input === i && reaches(s.id, x.from))) out.push({ severity: 'warning', message: `${text}${info!.machine} gets ${amount(f.connected)} of the ${amount(f.rate)}/s ${p.name} it needs.`, steps: [s.id] });
    });
  }
  return out;
}

/** The line as it will be built. Machines that idle keep their exact count, so the totals stay. */
export const wholeLine = (line: Line, steps: Solved['steps']): Line => ({
  ...line,
  steps: line.steps.map((s) => { const w = steps[s.id]?.whole; return w && (w.by === 'settings' || w.by === 'flow') ? { ...s, count: w.machines, settings: { ...s.settings, ...w.settings } } : s; }),
});

// Saves of the calculator.

/** Reads a line from what the calculator saved. The calculator itself keeps the whole save. */
export function importSave(value: unknown): { line: Line; version: GameVersion } {
  const save = value as { dataOverrides?: CustomData };
  const customData = Array.isArray(save.dataOverrides) && save.dataOverrides.length ? save.dataOverrides : undefined;
  if (customData?.some((o) => !o || typeof o.id !== 'string' || !o.data || typeof o.data !== 'object')) throw new Error('The custom data in this save is damaged.');
  loadCustom(customData);
  const { nodes, edges, globalSettings: g } = deserializeCanvas(save, customData);
  const recipes = nodes.filter(isRecipeNode);
  const settings: LineSettings = {
    global_pollution: g?.global_pollution ?? 10, current_month: g?.current_month ?? 'January', difficulty: g?.difficulty ?? 'sandbox', oreNodesEnabled: g?.oreNodesEnabled ?? false,
    ...(g?.unlockedResearchIds ? { unlockedResearchIds: g.unlockedResearchIds } : {}),
  };
  const own = edges.filter((e) => !e.id.startsWith('proxy-'));
  return { line: { ...fromGraph(nodes, own), settings, ...(customData ? { customData } : {}) }, version: (g?.gameVersion ?? recipes[0]?.data.gameVersion ?? '1.0') as GameVersion };
}

/** A line as a calculator save, for designs that the calculator has not saved yet. */
export function exportSave(line: Line, version: GameVersion): object {
  use(line, version);
  const { nodes, edges } = toGraph(line, version);
  const save = serializeCanvas(nodes, edges, line.customData);
  return { ...save, globalSettings: { ...save.globalSettings, showVariantLimited: false } };
}

export const settingLabel = (recipeId: string, key: string, version: GameVersion): string => (getSpecialRecipe(recipeId, version)?.settings[key]?.label ?? key).split(' - ')[0]!;
