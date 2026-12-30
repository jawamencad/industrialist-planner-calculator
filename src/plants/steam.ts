// How power plants with steam turbines work in V1.1. Everything here is measured in the game: from the
// wiki, or read from the screens in a video. What is worked out from that is marked as an estimate.

/** A steam turbine: so many High and Low Pressure Turbines. */
export interface TurbineLayout { hpt: number; lpt: number }
export interface TurbineChoice extends TurbineLayout {
  /** MF/s. */
  power: number;
  /** `wiki`: the wiki's own numbers. `estimate`: between or beyond them. `none`: it cannot run like that. */
  source: 'wiki' | 'estimate' | 'none';
  why?: string;
}

/** The hottest and coldest steam of a layout, in °C, and the power there, in MMF/s. */
type Range = [cold: number, hot: number, hpt: number, lpt: number, low: number, high: number];
/**
 * The most efficient layouts for 6,000, 12,000 and 24,000 steam/s, with the generator fully engaged and no
 * bypass. From the wiki page "Modular Turbine", V1.1, as it was on 29 December 2026.
 */
const BEST: [flow: number, ranges: Range[]][] = [
  [6000, [[225, 281, 1, 1, 23.79, 41.08], [281, 416, 1, 2, 41.56, 111.5], [416, 450, 2, 2, 111.69, 124.91]]],
  [12_000, [[225, 281, 1, 3, 52.91, 101.28], [281, 412, 2, 3, 101.28, 240.99], [412, 421, 3, 3, 241.3, 249.95]]],
  [24_000, [[225, 281, 2, 5, 114.16, 203.42], [281, 292, 3, 5, 206.26, 227.55], [292, 336, 3, 6, 227.56, 323.2], [336, 410, 4, 6, 323.47, 485.59], [410, 417, 5, 6, 485.63, 499.84]]],
];
/** Steam that one turbine takes at most, per second. */
export const TURBINE_STEAM = 24_000;
/** With less steam a turbine cannot be synchronised. */
export const LEAST_STEAM = 6000;
/** Colder steam does not turn a turbine. */
export const LEAST_HEAT = 160;

function inRow(ranges: Range[], heat: number) {
  const first = ranges[0]!, last = ranges.at(-1)!, r = ranges.find((x) => heat <= x[1]) ?? last;
  const [cold, hot, hpt, lpt, low, high] = r;
  // Below the first number it falls to nothing at the least temperature, and above the last one it stays the same.
  const power = heat > hot ? high : heat < cold ? low * Math.max(0, (heat - LEAST_HEAT) / (cold - LEAST_HEAT)) : low + ((heat - cold) / (hot - cold)) * (high - low);
  return { hpt, lpt, power, known: heat >= first[0] && heat <= last[1] };
}

/** The most efficient turbine for this much steam, in L/s, at this temperature, in °C. */
export function bestTurbine(flow: number, heat: number): TurbineChoice {
  const steam = Math.min(TURBINE_STEAM, flow), above = BEST.findIndex(([f]) => f >= steam - 1e-6), b = BEST[Math.max(0, above)]!, a = BEST[Math.max(0, above - 1)]!;
  // The layout of the nearest amount that is known.
  const part = b === a ? 0 : (steam - a[0]) / (b[0] - a[0]), low = inRow(a[1], heat), high = inRow(b[1], heat), { hpt, lpt } = part * (b[0] - a[0]) + a[0] >= Math.sqrt(a[0] * b[0]) ? high : low;
  if (!(steam > 0)) return { hpt, lpt, power: 0, source: 'none', why: 'no steam' };
  if (steam < LEAST_STEAM - 1e-6) return { hpt, lpt, power: 0, source: 'none', why: 'under 6,000 steam/s it cannot be synchronised' };
  if (heat < LEAST_HEAT) return { hpt, lpt, power: 0, source: 'none', why: 'the steam has to be hotter than 160 °C' };
  const exact = b === a || part > 1 - 1e-9;
  return { hpt, lpt, power: (exact ? high.power : low.power + part * (high.power - low.power)) * 1e6, source: exact && high.known ? 'wiki' : 'estimate' };
}

/** How cold the steam comes out. From the calculator's V1.0 turbine, as nobody has measured it in V1.1. */
export const usedSteamHeat = (heat: number) => heat * 0.6;

/**
 * A coal plant that ran like this in V1.1. Read from the screens in Fizzy Gamer's videos eeT-B0NexpM and n2ZpjPe4-58:
 * 88 coal/s on the feeder, air pump 50%, exhaust pump 40%, water pump 85%, 20 MPa. Two readings each: 418.6 and
 * 420.7 °C, 23.56 and 23.59 MMF/s. With it, a 2:3 turbine made 169.5 and 170.8 MMF/s from 10,200 steam/s at 376 °C.
 */
export const COAL_88 = { coal: 88, water: 340, heat: 419, power: 23.6, /** One large pipe leads it away, so it is never more. */ exhaust: 12_000, /** Of the gas in the firebox. */ exhaustHeat: 836 };

/** Rods stay in the core this long, in hours. From the wiki. */
export const ROD_HOURS = { low: 3.5, standard: 35, mox: 70 };
/**
 * The nuclear plant with all four pumps at full speed, and water just below its warning at 400 °C. Its Heat Exchangers
 * cannot feed themselves, so the steam is cooler than in a coal plant. By the numbers here, 4 turbines then make about
 * 1.2 GMF/s. The wiki says 1.32, so something is a little better than the estimate. The number of rods is a guess.
 */
export const NUCLEAR = { water: 3200, heat: 395, rods: 288 };

/** The settings of a recipe from before it had ready setups. Readings that were entered then are kept. */
export function adoptSetup<T extends Record<string, unknown> | undefined>(recipeId: string, settings: T): T {
  if (!settings || settings.setup !== undefined || !/^r_(modular_turbine|coal_power_plant|festive_coal_power_plant|nuclear_power_plant)_01$/.test(recipeId)) return settings;
  const own = ['steam_flow', 'output_steam_temperature', 'hpt_count', 'lpt_count', 'hv_power_production_mmf', 'coal_flow', 'water_flow', 'exhaust_flow', 'output_water_temperature', 'exhaust_temperature', 'hv_power_consumption_mmf', 'mv_power_consumption_mmf',
    'low_enrichment_fuel_flow', 'standard_fuel_flow', 'mox_fuel_flow', 'spent_fuel_output', 'spent_mox_output', 'boric_acid_flow_per_second', 'contaminated_water_flow', 'contaminated_water_temperature'];
  return own.some((k) => Number(settings[k]) > 0) ? { ...settings, setup: 'custom' } : settings;
}
