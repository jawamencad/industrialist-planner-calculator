import type { PartDef, ProductPort } from '../engine/types';

/**
 * Machines that the game keeps apart, with the radius of the circle it shows while placing one.
 * The Mineshaft Drill is measured from the user's screenshot (59.98 tiles, centred on the drill).
 * The wiki says the Large Pumpjack has such a circle too, but not how large it is.
 */
export const SPACING: Record<string, number | null> = { m_mineshaft_drill: 60, m_large_pumpjack: null };

/**
 * How many tiles of each side may overlap other machines: top, right, bottom, left. From the user, and
 * the same as the wiki drawings of the Electrolysis Plant and the Grinder, which the import leaves out
 * because they are drawn in another size.
 * The Large Turbine has no drawing. The wiki shows its inlet side sharing 1 tile with a Boiler, so that side has
 * to be soft. Its other sides count as solid until they are known.
 * The Blast Furnace is from the video "1u/s Gearbox Factory Tutorial" by Fizzy Gamer (4:00), where five of them stand
 * side by side, 7 tiles from one to the next. Its front and back count as solid until they are known.
 */
export const SOFT_EDGES: Record<string, [number, number, number, number]> = {
  m_electrolysis_plant: [1, 1, 1, 1], m_chemical_reactor: [1, 1, 1, 1], m_industrial_electric_furnace: [1, 1, 1, 1], m_electric_furnace: [1, 1, 1, 1],
  m_grinder: [0, 1, 0, 1], m_large_turbine: [0, 0, 0, 1], m_blast_furnace: [1, 0, 1, 0],
};

/**
 * Machine ends that are somewhere else than the wiki data says.
 * The output of the Plastic Refinery is over the third tile from the side with the inputs, not the second. From
 * the user, with a screenshot.
 * The inputs of the Plastic Production Facility are over the fifth and seventh of its 8 tiles, counted from the side
 * where the output is. Measured in the user's screenshot of two that stand side by side.
 * Both item inputs of the Coal Power Plant are over the 16th and 17th tile from the end with the large pipes, not the
 * 15th and 16th. Seen by the user in the game, and the same in the wiki's drawing. The festive one is taken to be equal.
 */
export const PORTS: Record<string, Record<string, Partial<Pick<ProductPort, 'x' | 'y'>>>> = {
  m_plastic_refinery: { m_plastic_refinery_port_4: { x: 12 } },
  m_plastic_production_facility: { m_plastic_production_facility_port_3: { y: 6 }, m_plastic_production_facility_port_4: { y: 4 } },
  m_coal_power_plant: { m_coal_power_plant_port_6: { x: 15 }, m_coal_power_plant_port_7: { x: 16 } },
  m_festive_coal_power_plant: { m_festive_coal_power_plant_port_6: { x: 15 }, m_festive_coal_power_plant_port_7: { x: 16 } },
};
/** Where these ends were in earlier versions of the planner, to correct the pipes of older designs. Where one end takes the old place of another, that other one comes first. */
export const MOVED_PORTS: typeof PORTS = {
  m_plastic_refinery: { m_plastic_refinery_port_4: { x: 13 } },
  m_plastic_production_facility: { m_plastic_production_facility_port_3: { y: 5 }, m_plastic_production_facility_port_4: { y: 3 } },
  m_coal_power_plant: { m_coal_power_plant_port_7: { x: 15 }, m_coal_power_plant_port_6: { x: 14 } },
  m_festive_coal_power_plant: { m_festive_coal_power_plant_port_7: { x: 15 }, m_festive_coal_power_plant_port_6: { x: 14 } },
};

/**
 * The parts of a tree farm. `reach` is the radius in tiles of the circle that the game shows, measured in
 * the user's screenshots: 60.1 for the controller, 27.45 for the harvester and 12.4 for the sprinkler, each
 * around the middle of the machine. A part counts as soon as its nearest edge is inside. That follows from
 * the wiki: a sprinkler waters a tree whose middle is 14.6 tiles away and whose edge is 12.2 away, but not one
 * whose edge is 14 away. A harvester in the wiki's guide has to reach a tree 29.5 away, with its edge at 26.8.
 * The Igloo Farm Controller was not measured. It is taken to be like the other one.
 */
export const FARM: Record<string, Pick<PartDef, 'farm' | 'reach'>> = {
  m_tree_farm_controller: { farm: 'controller', reach: 60 }, m_igloo_farm_controller: { farm: 'controller', reach: 60 },
  m_farm_harvester: { farm: 'harvester', reach: 27.4 }, m_tree_farm_sprinkler: { farm: 'sprinkler', reach: 12.4 },
  m_tree_farm_output: { farm: 'output' }, m_tree_farm_water_tank: { farm: 'tank' },
  m_tree: { farm: 'tree' }, m_classic_tree: { farm: 'tree' }, m_christmas_tree: { farm: 'tree' }, m_candy_cane_tree: { farm: 'tree' },
};
const TREE = { note: 'Needs no pipes or wires. A Tree Farm Sprinkler and a Farm Harvester have to be in range.', status: 'from-wiki' as const };

const SHAFT = { note: 'Needs no pipes or wires. The parts of a turbine stand end to end: Input, High Pressure, 1 Intermediate Pressure, Low Pressure, Generator, Output.', status: 'from-wiki' as const };

/**
 * Facts about machines that the user confirmed from the game and that the other sources do not have.
 * A machine with a `status` has exactly the ports in our data, so it counts as mapped.
 */
export const CONFIRMED: Record<string, { note: string; status?: PartDef['dataStatus'] }> = {
  m_farm_harvester: { note: 'Needs no pipes or wires. It drops logs off at the nearest Tree Farm Output in its range, and runs on the power of a Tree Farm Controller it is in range of.', status: 'verified' },
  m_tree_farm_sprinkler: { note: 'Needs no pipes or wires. It takes water from a Tree Farm Water Tank of the same farm. One tank serves 3 sprinklers.', status: 'from-wiki' },
  m_tree_farm_water_tank: { note: 'One tank serves 3 sprinklers. Only one tank of a farm needs water. The others raise the number of sprinklers without it.' },
  m_high_pressure_turbine: SHAFT, m_intermediate_pressure_turbine: SHAFT, m_low_pressure_turbine: SHAFT,
  m_tree: TREE, m_classic_tree: TREE, m_christmas_tree: TREE, m_candy_cane_tree: TREE,
};
