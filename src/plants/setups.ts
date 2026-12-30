import type { Flow, Line, Step } from '../line/model';

/** One recipe of a ready setup, and what flows into its inputs: which step gives it, and from which output. */
interface Part { id: string; recipe: string; count: number; settings?: Record<string, unknown>; from?: Record<number, [step: string, output: number][]>; at: [column: number, row: number] }
export interface Setup { id: string; name: string; summary: string; version: '1.1'; parts: Part[] }

const COLUMN = 420, ROW = 310;
export function lineOf(setup: Setup): Pick<Line, 'steps' | 'flows'> {
  const steps = setup.parts.map((p): Step => ({ id: p.id, recipeId: p.recipe, count: p.count, settings: p.settings ?? {}, x: p.at[0] * COLUMN, y: p.at[1] * ROW }));
  const flows = setup.parts.flatMap((p) => Object.entries(p.from ?? {}).flatMap(([input, list]) => list.map(([from, output]): Flow => ({ id: `${from}-${output}-${p.id}-${input}`, from, output, to: p.id, input: Number(input) }))));
  return { steps, flows };
}

/** Steam per second of one coal plant: 340 L/s of water, 30 times as much steam. */
const WATER = 340, STEAM = WATER * 30;
/** The coal plant itself, with everything that its water and steam go through. */
const core = (acid: Part['from'] = {}): Part[] => [
  { id: 'plant', recipe: 'r_coal_power_plant_01', count: 1, from: { 1: [['polisher', 0]] }, at: [0, 0] },
  { id: 'exchanger', recipe: 'r_vertical_heat_exchanger_01', count: 1, settings: { coolant_flow: WATER, hps_flow: STEAM }, from: { 0: [['exchanger', 0]], 1: [['plant', 0]] }, at: [1, 0] },
  { id: 'turbine', recipe: 'r_modular_turbine_01', count: 1, settings: { setup: 'best', steam_flow: STEAM }, from: { 0: [['exchanger', 1]] }, at: [2, 0] },
  { id: 'condenser', recipe: 'r_steam_condenser_01', count: 1, settings: { steam_flow: STEAM }, from: { 0: [['tower', 0]], 1: [['turbine', 0]] }, at: [3, 0] },
  { id: 'tower', recipe: 'r_cooling_tower_01', count: 1, from: { 0: [['condenser', 0]] }, at: [4, 0] },
  { id: 'polisher', recipe: 'r_polisher_01', count: WATER / 400, from: { 0: [['condenser', 1]], ...acid }, at: [4, 1] },
];

/** Everything the plant uses up, made on the spot: coal, drill heads, acid and filters. The chain is the one from the video. */
const full = (): Part[] => [
  ...core({ 1: [['acid', 0]], 2: [['chlorine', 1]] }).map((p) => (p.id === 'plant' ? { ...p, from: { 0: [['mine', 0]] as [string, number][], ...p.from } } : p)),
  { id: 'stack', recipe: 'r_exhaust_stack_01', count: 0.5, from: { 0: [['plant', 1]], 1: [['filters', 0]] }, at: [1, 1] },
  // Coal from 6 km deep, with steel drill heads and Hydrochloric Acid.
  { id: 'mine', recipe: 'r_mineshaft_drill_01', count: 1.9267, settings: { depth: 6000, drill_head: 'steel', acid_type: 'hydrochloric' }, from: { 0: [['heads', 0]], 1: [['acid', 0]] }, at: [-1, 0] },
  { id: 'heads', recipe: 'r_lathe_03', count: 0.228417, from: { 0: [['steel', 0]] }, at: [-2, 0] },
  { id: 'steel', recipe: 'r_blast_furnace_MK2_04', count: 0.266486, from: { 0: [['coke', 0]], 1: [['ingots', 0]] }, at: [-3, 0] },
  { id: 'coke', recipe: 'r_blast_furnace_MK2_03', count: 0.133243, from: { 0: [['coke', 0]], 1: [['farm', 0]] }, at: [-4, 1] },
  { id: 'farm', recipe: 'r_tree_farm_01', count: 0.049256, from: { 0: [['pump', 0]] }, at: [-5, 1] },
  { id: 'ingots', recipe: 'r_ingot_molder_03', count: 2.86486, from: { 0: [['melt', 0]] }, at: [-4, 0] },
  { id: 'melt', recipe: 'r_industrial_electric_furnace_08', count: 2.86486, from: { 0: [['treated', 0]] }, at: [-5, 0] },
  { id: 'treated', recipe: 'r_chemical_reactor_14', count: 0.143243, from: { 0: [['iron', 0]], 1: [['acid', 0]] }, at: [-6, 0] },
  { id: 'iron', recipe: 'r_iron_drill_01', count: 8.59458, at: [-7, 0] },
  // Acid: hydrogen from water, chlorine from salt.
  { id: 'acid', recipe: 'r_chemical_reactor_13', count: 3.33699, from: { 0: [['chlorine', 0]], 1: [['hydrogen', 1]], 2: [['salt', 1]] }, at: [-2, 2] },
  { id: 'hydrogen', recipe: 'r_electrolysis_plant_01', count: 6.67397, from: { 0: [['pump', 0]] }, at: [-3, 3] },
  { id: 'chlorine', recipe: 'r_electrolysis_plant_02', count: 6.67397, from: { 0: [['salt', 0]] }, at: [-3, 2] },
  { id: 'salt', recipe: 'r_atmospheric_distillation_plant_02', count: 0.222466, from: { 0: [['pump', 0]] }, at: [-4, 3] },
  { id: 'pump', recipe: 'r_water_pump2_01', count: 1.41862, at: [-6, 3] },
  // What is left over and would stop the machines.
  { id: 'burner', recipe: 'r_liquid_burner_01', count: 0.000955, from: { 0: [['treated', 1]] }, at: [-5, -1] },
  { id: 'dump', recipe: 'r_liquid_dump_01', count: 0.01483, from: { 0: [['salt', 1]] }, at: [-3, 4] },
  // Filters for the Exhaust Stack.
  { id: 'filters', recipe: 'r_advanced_assembler_13', count: 0.5, from: { 0: [['mine', 0]], 1: [['coils', 0]], 2: [['paper', 0]], 3: [['sand', 0]] }, at: [0, 2] },
  { id: 'coils', recipe: 'r_roller_02', count: 0.4, from: { 0: [['plates', 0]] }, at: [-1, 2] },
  { id: 'plates', recipe: 'r_press_02', count: 0.4, from: { 0: [['ingots', 0]] }, at: [-2, 1] },
  { id: 'paper', recipe: 'r_paper_mill_01', count: 0.1, from: { 0: [['farm', 0]] }, at: [-1, 3] },
  { id: 'sand', recipe: 'r_quarry_02', count: 0.0666667, at: [-1, 4] },
];

/** A nuclear plant with all pumps at full speed, and the water loop of 4 turbines. */
const nuclear = (): Part[] => [
  { id: 'plant', recipe: 'r_nuclear_power_plant_01', count: 1, from: { 1: [['exchangers', 0]] }, at: [0, 0] },
  { id: 'exchangers', recipe: 'r_vertical_heat_exchanger_02', count: 8, from: { 0: [['polishers', 0]], 1: [['plant', 0]] }, at: [1, 0] },
  { id: 'turbines', recipe: 'r_modular_turbine_01', count: 4, settings: { setup: 'best', steam_flow: 24_000 }, from: { 0: [['exchangers', 1]] }, at: [2, 0] },
  { id: 'condensers', recipe: 'r_steam_condenser_01', count: 4, from: { 0: [['towers', 0]], 1: [['turbines', 0]] }, at: [3, 0] },
  { id: 'towers', recipe: 'r_cooling_tower_01', count: 4, from: { 0: [['condensers', 0]] }, at: [4, 0] },
  { id: 'polishers', recipe: 'r_polisher_01', count: 8, from: { 0: [['condensers', 1]] }, at: [4, 1] },
];

export const SETUPS: Setup[] = [
  { id: 'coal-full', name: 'Coal power plant with its own supplies', version: '1.1', parts: full(),
    summary: 'Makes about 170 MMF/s and all it needs itself: coal, drill heads, acid and filters. It uses about 45 MMF/s of that. After Fizzy Gamer\'s V1.1 tutorial.' },
  { id: 'coal-core', name: 'Coal power plant', version: '1.1', parts: [...core(), { id: 'stack', recipe: 'r_exhaust_stack_02', count: 0.5, from: { 0: [['plant', 1]] }, at: [1, 1] }],
    summary: 'Only the plant, its 2:3 turbine and the water loop. Coal and the chemicals for the Polisher come from outside.' },
  { id: 'nuclear', name: 'Nuclear power plant', version: '1.1', parts: nuclear(),
    summary: 'The plant with 4 turbines and their water loop, about 1.2 GMF/s. Worked out from the wiki, not measured in game. Fuel rods and chemicals come from outside.' },
];
