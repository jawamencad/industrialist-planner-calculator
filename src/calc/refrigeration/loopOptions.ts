// @ts-nocheck
// Copied from the Industrialist Calculator (MIT) by tools/import-engine.mjs. Do not edit here.
import { resolveActiveRecipe } from '../data/lookup';
import { getSpecialRecipe } from '../data/registry';
import type { GameVersion } from '../data/gameVersions';
import { solveFlowPipelineUncached } from '../solver/solverPipeline';
import type { GlobalSettings } from '../types/globalSettings';
import type { RecipeNodeType } from '../types/nodes';
import type { RefrigerantDefinition, RefrigerationLoopDefinition } from '../types/specialRecipes';
import { buildLoopGraph, type LoopPlan } from './loopGraph';

const MAX_PRE_COOLANT_STAGES = 3;
const MAX_STAGES_WITHOUT_PRE_COOLANT = 4;
const MAX_REFRIGERANT_STAGES = 2;
const PRE_COOLERS = 4;
/** Only used when no simpler loop gets cold enough. */
const DEEP_COOLING = { preCoolers: 16, refrigerantStages: 3 };
/** How far above its target the plant may settle and still count as cooled, in °C. */
const TARGET_TOLERANCE = 0.05;
const FEED_SEARCH_LIMIT = 1000;
const FEED_SEARCH_STEPS = 16;
const TEMPERATURE_PASSES = 3;
const SIZING_PASSES = 6;
/** A loop with more expanders is only worth offering if it cools this much more gas. */
const MINIMUM_FEED_GAIN = 1.08;

export interface LoopOption {
  plan: LoopPlan;
  refrigerant: RefrigerantDefinition;
  coolantTemperature: number;
  /** Highest gas flow that one plant can process at its target temperature, in L/s. */
  maximumFeed: number;
}

export interface LoopPlantContext {
  node: RecipeNodeType;
  definition: RefrigerationLoopDefinition;
  gameVersion: GameVersion;
  globalSettings: GlobalSettings;
  /** Inlet temperature of the gas to process, when something upstream supplies it. */
  feedTemperature?: number;
}

interface PlantState {
  feed: number;
  coolantFlow: number;
}

function getPlantSettings(
  context: LoopPlantContext,
  refrigerant: RefrigerantDefinition,
  feed: number,
): Record<string, unknown> {
  const { node, definition, feedTemperature } = context;
  const thermal = getSpecialRecipe(node.data.recipeId, context.gameVersion)?.thermal;
  const feedTemperatureSetting = thermal?.inlets[definition.feedInputIndex];
  return {
    ...node.data.settings,
    ...definition.coolantSettings,
    [definition.coolantProductSetting]: refrigerant.productId,
    [definition.feedFlowSetting]: feed,
    ...(feedTemperatureSetting && feedTemperature !== undefined
      ? { [feedTemperatureSetting]: feedTemperature }
      : {}),
  };
}

function getTargetTemperature(context: LoopPlantContext): number {
  const { node, definition } = context;
  const key = definition.targetTemperatureSetting;
  const fallback = getSpecialRecipe(node.data.recipeId, context.gameVersion)?.settings[key]
    ?.default;
  return Number(node.data.settings?.[key] ?? fallback);
}

/** Runs one plant with coolant at a fixed temperature. Returns null if it misses its target. */
function runPlant(
  context: LoopPlantContext,
  refrigerant: RefrigerantDefinition,
  feed: number,
  coolantTemperature: number,
): PlantState | null {
  const { node, definition, gameVersion } = context;
  const thermal = getSpecialRecipe(node.data.recipeId, gameVersion)?.thermal;
  const coolantSetting = thermal?.inlets[definition.coolantInputIndex];
  const settings = getPlantSettings(context, refrigerant, feed);
  if (coolantSetting) settings[coolantSetting] = coolantTemperature;
  const recipe = resolveActiveRecipe(node.data.recipeId, settings, undefined, undefined, {
    gameVersion,
    suppressStoreTemperatureOverrides: true,
  });
  const operatingTemperature = recipe?.runtime?.boilerTemp;
  if (
    !recipe ||
    operatingTemperature === undefined ||
    operatingTemperature > getTargetTemperature(context) + TARGET_TOLERANCE
  ) {
    return null;
  }
  const processed = recipe.inputs[definition.feedInputIndex]?.quantity ?? 0;
  if (processed <= 0) return null;
  return {
    feed: processed,
    coolantFlow: recipe.inputs[definition.coolantInputIndex]?.quantity ?? 0,
  };
}

function findMaximumFeed(
  context: LoopPlantContext,
  refrigerant: RefrigerantDefinition,
  coolantTemperature: number,
): PlantState | null {
  const highest = runPlant(context, refrigerant, FEED_SEARCH_LIMIT, coolantTemperature);
  if (highest) return highest;
  let low = 0;
  let high = FEED_SEARCH_LIMIT;
  let best: PlantState | null = null;
  for (let step = 0; step < FEED_SEARCH_STEPS; step += 1) {
    const feed = (low + high) / 2;
    const state = runPlant(context, refrigerant, feed, coolantTemperature);
    if (state) {
      best = state;
      low = feed;
    } else {
      high = feed;
    }
  }
  return best;
}

function solveCoolantTemperature(
  context: LoopPlantContext,
  plan: LoopPlan,
  refrigerant: RefrigerantDefinition,
  state: PlantState,
): number | null {
  const plant: RecipeNodeType = {
    ...context.node,
    data: {
      ...context.node.data,
      gameVersion: context.gameVersion,
      machineCount: 1,
      settings: getPlantSettings(context, refrigerant, state.feed),
    },
  };
  const graph = buildLoopGraph(
    { node: plant, definition: context.definition, gameVersion: context.gameVersion },
    plan,
    state.coolantFlow / context.definition.maximumCoolantFlow,
  );
  const result = solveFlowPipelineUncached([plant, ...graph.nodes], graph.edges, {
    ...context.globalSettings,
    gameVersion: context.gameVersion,
  });
  const temperature = result.inputTemps[plant.id]?.[context.definition.coolantInputIndex];
  return result.temperatureDiagnostics.converged && Number.isFinite(temperature)
    ? temperature
    : null;
}

function evaluatePlan(
  context: LoopPlantContext,
  plan: LoopPlan,
): Pick<LoopOption, 'coolantTemperature' | 'maximumFeed'> | null {
  const refrigerant = plan.stages[plan.stages.length - 1];
  let state: PlantState = { feed: 1, coolantFlow: context.definition.maximumCoolantFlow };
  let coolantTemperature: number | null = null;
  for (let pass = 0; pass < TEMPERATURE_PASSES; pass += 1) {
    coolantTemperature = solveCoolantTemperature(context, plan, refrigerant, state);
    if (coolantTemperature === null) return null;
    const next = findMaximumFeed(context, refrigerant, coolantTemperature);
    if (!next) return null;
    state = next;
  }
  return coolantTemperature === null ? null : { coolantTemperature, maximumFeed: state.feed };
}

function createPlan(
  preCoolant: RefrigerantDefinition,
  preStages: number,
  gas: RefrigerantDefinition,
  ownStages: number,
  preCoolersPerExpander: number,
): LoopPlan {
  return {
    stages: [
      ...Array<RefrigerantDefinition>(preStages).fill(preCoolant),
      ...Array<RefrigerantDefinition>(ownStages).fill(gas),
    ],
    preCoolersPerExpander,
  };
}

function listPlans(definition: RefrigerationLoopDefinition, gas: RefrigerantDefinition) {
  const { preCoolant } = definition;
  const plans: LoopPlan[] = [];
  if (gas.productId === preCoolant.productId) {
    for (let count = 1; count <= MAX_STAGES_WITHOUT_PRE_COOLANT; count += 1) {
      plans.push(createPlan(preCoolant, 0, gas, count, PRE_COOLERS));
    }
    return plans;
  }
  // Warm light gases overspeed the turbine, so they are always pre-cooled first.
  for (let own = 1; own <= MAX_REFRIGERANT_STAGES; own += 1) {
    for (let pre = 1; pre <= MAX_PRE_COOLANT_STAGES; pre += 1) {
      plans.push(createPlan(preCoolant, pre, gas, own, PRE_COOLERS));
    }
  }
  return plans.sort((a, b) => a.stages.length - b.stages.length);
}

function evaluateOption(context: LoopPlantContext, plan: LoopPlan): LoopOption | null {
  const evaluation = evaluatePlan(context, plan);
  return evaluation
    ? { plan, refrigerant: plan.stages[plan.stages.length - 1], ...evaluation }
    : null;
}

/** Lists the loops that can hold the plant at its target temperature, simplest first per gas. */
export function findLoopOptions(context: LoopPlantContext): LoopOption[] {
  const { definition } = context;
  const options: LoopOption[] = [];
  for (const refrigerant of definition.refrigerants) {
    let bestFeed = 0;
    for (const plan of listPlans(definition, refrigerant)) {
      const option = evaluateOption(context, plan);
      if (!option || option.maximumFeed < bestFeed * MINIMUM_FEED_GAIN) continue;
      bestFeed = option.maximumFeed;
      options.push(option);
    }
  }
  if (options.length > 0) return options;

  for (const refrigerant of definition.refrigerants) {
    if (refrigerant.productId === definition.preCoolant.productId) continue;
    const option = evaluateOption(
      context,
      createPlan(
        definition.preCoolant,
        MAX_PRE_COOLANT_STAGES,
        refrigerant,
        DEEP_COOLING.refrigerantStages,
        DEEP_COOLING.preCoolers,
      ),
    );
    if (option) options.push(option);
  }
  return options;
}

export interface SizedLoop {
  feed: number;
  scale: number;
  settings: Record<string, unknown>;
}

/** Sizes a loop for a gas flow per plant, limited to what the loop can cool. */
export function sizeLoop(
  context: LoopPlantContext,
  option: LoopOption,
  requestedFeed: number,
): SizedLoop | null {
  const { plan, refrigerant } = option;
  // The coolant returns at a different temperature than at full load, which shifts the whole loop.
  let coolantTemperature = option.coolantTemperature;
  let feed = Math.min(requestedFeed, option.maximumFeed);
  let state: PlantState | null = null;
  for (let pass = 0; pass < SIZING_PASSES; pass += 1) {
    state = runPlant(context, refrigerant, feed, coolantTemperature);
    if (!state) {
      state = findMaximumFeed(context, refrigerant, coolantTemperature);
      if (!state) return null;
      feed = Math.min(feed, state.feed);
    }
    const nextTemperature = solveCoolantTemperature(context, plan, refrigerant, state);
    if (nextTemperature === null) return null;
    coolantTemperature = nextTemperature;
  }
  if (!state) return null;
  return {
    feed,
    scale:
      (context.node.data.machineCount * state.coolantFlow) / context.definition.maximumCoolantFlow,
    settings: getPlantSettings({ ...context, feedTemperature: undefined }, refrigerant, feed),
  };
}
