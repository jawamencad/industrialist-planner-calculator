// @ts-nocheck
// Copied from the Industrialist Calculator (MIT) by tools/import-engine.mjs. Do not edit here.
import type { Edge } from '@xyflow/react';
import type { GameVersion } from '../data/gameVersions';
import { getRecipe } from '../data/lookup';
import type { RecipeNodeType } from '../types/nodes';
import type { RefrigerantDefinition, RefrigerationLoopDefinition } from '../types/specialRecipes';
import { buildHandleId, nextEdgeId, nextNodeId } from '../utils/idGenerator';
import { cleanMachineCount } from '../utils/recipeComputation';

/** Heat exchangers per turbo expander, between the hot gas and the radiator water. */
const AFTERCOOLERS_PER_EXPANDER = 4;
const RADIATORS_PER_EXPANDER = 1;
/** Enough to keep the water below boiling. More would make it leave the radiator warmer. */
const WATER_FLOW_PER_RADIATOR = 16;

const COLUMN_WIDTH = 540;
export const LOOP_ROW_HEIGHT = 420;

export interface LoopPlan {
  /** Gas of each expander in series. The last one feeds the plant. */
  stages: RefrigerantDefinition[];
  /** Heat exchangers per expander, between its gas and the previous expander's cold gas. */
  preCoolersPerExpander: number;
}

export interface LoopGraph {
  nodes: RecipeNodeType[];
  edges: Edge[];
}

interface LoopTarget {
  node: RecipeNodeType;
  definition: RefrigerationLoopDefinition;
  gameVersion: GameVersion;
}

interface GasCircuit {
  compressor: RecipeNodeType;
  aftercooler: RecipeNodeType;
}

function getRate(recipeId: string, side: 'inputs' | 'outputs', gameVersion: GameVersion): number {
  const recipe = getRecipe(recipeId, gameVersion);
  if (!recipe) throw new Error(`Missing refrigeration recipe "${recipeId}".`);
  return recipe[side][0].quantity / recipe.cycle_time;
}

/**
 * Builds the machines of a closed refrigeration loop around a plant.
 *
 * All pressurized gas is cooled by water that circulates through radiators. Each expander's cold
 * gas then pre-cools the gas for the next expander, until the last expander feeds the plant.
 * `scale` is the number of expanders per stage.
 */
export function buildLoopGraph(target: LoopTarget, plan: LoopPlan, scale: number): LoopGraph {
  const { node: plant, definition, gameVersion } = target;
  const { stages, preCoolersPerExpander } = plan;
  const nodes: RecipeNodeType[] = [];
  const edges: Edge[] = [];
  const origin = plant.position;

  const addNode = (
    recipeId: string,
    machineCount: number,
    settings: Record<string, unknown>,
    column: number,
    row: number,
  ): RecipeNodeType => {
    const recipe = getRecipe(recipeId, gameVersion);
    if (!recipe) throw new Error(`Missing refrigeration recipe "${recipeId}".`);
    const node: RecipeNodeType = {
      id: nextNodeId(),
      type: 'recipe',
      position: { x: origin.x + column * COLUMN_WIDTH, y: origin.y + row * LOOP_ROW_HEIGHT },
      data: {
        recipeId,
        gameVersion,
        machineCount: cleanMachineCount(machineCount),
        inputOrder: recipe.inputs.map((_, index) => index),
        outputOrder: recipe.outputs.map((_, index) => index),
        settings,
      },
    };
    nodes.push(node);
    return node;
  };
  const connect = (
    source: RecipeNodeType,
    outputIndex: number,
    destination: RecipeNodeType,
    inputIndex: number,
  ) => {
    edges.push({
      id: nextEdgeId(),
      source: source.id,
      sourceHandle: buildHandleId(source.id, 'output', outputIndex),
      target: destination.id,
      targetHandle: buildHandleId(destination.id, 'input', inputIndex),
    });
  };

  const addCircuit = (gas: RefrigerantDefinition, expanders: number, row: number): GasCircuit => {
    const expanderInput = getRate(gas.expanderRecipeId, 'inputs', gameVersion);
    const pressurizedFlow = expanders * expanderInput;
    const compressor = addNode(
      gas.compressorRecipeId,
      (scale * pressurizedFlow) / getRate(gas.compressorRecipeId, 'outputs', gameVersion),
      {},
      -5,
      row,
    );
    const aftercooler = addNode(
      definition.heatExchangerRecipeId,
      scale * expanders * AFTERCOOLERS_PER_EXPANDER,
      {
        stream_a_product: gas.pressurizedProductId,
        stream_a_flow: expanderInput / AFTERCOOLERS_PER_EXPANDER,
        stream_b_product: definition.heatTransferProductId,
        stream_b_flow:
          (WATER_FLOW_PER_RADIATOR * RADIATORS_PER_EXPANDER) / AFTERCOOLERS_PER_EXPANDER,
      },
      -4,
      row,
    );
    const radiator = addNode(
      definition.radiatorRecipeId,
      scale * expanders * RADIATORS_PER_EXPANDER,
      {
        fluid_product: definition.heatTransferProductId,
        flow_rate: WATER_FLOW_PER_RADIATOR,
      },
      -4,
      row + 1,
    );
    connect(compressor, 0, aftercooler, 0);
    connect(aftercooler, 1, radiator, 0);
    connect(radiator, 0, aftercooler, 1);
    return { compressor, aftercooler };
  };

  const circuits = new Map<string, GasCircuit>();
  stages.forEach((gas, index) => {
    if (circuits.has(gas.productId)) return;
    const expanders = stages.filter((other) => other.productId === gas.productId).length;
    circuits.set(gas.productId, addCircuit(gas, expanders, index === 0 ? 1 : 3));
  });
  const getCircuit = (gas: RefrigerantDefinition): GasCircuit => circuits.get(gas.productId)!;

  let previousExpander: RecipeNodeType | null = null;
  stages.forEach((gas, index) => {
    const row = index + 1;
    const { aftercooler } = getCircuit(gas);
    const expander = addNode(gas.expanderRecipeId, scale, {}, -1, row);
    if (previousExpander) {
      const previousGas = stages[index - 1];
      const preCooler = addNode(
        definition.heatExchangerRecipeId,
        scale * preCoolersPerExpander,
        {
          stream_a_product: gas.pressurizedProductId,
          stream_a_flow:
            getRate(gas.expanderRecipeId, 'inputs', gameVersion) / preCoolersPerExpander,
          stream_b_product: previousGas.productId,
          stream_b_flow:
            getRate(previousGas.expanderRecipeId, 'outputs', gameVersion) / preCoolersPerExpander,
        },
        -2.5,
        row,
      );
      connect(aftercooler, 0, preCooler, 0);
      connect(preCooler, 0, expander, 0);
      connect(previousExpander, 0, preCooler, 1);
      connect(preCooler, 1, getCircuit(previousGas).compressor, 0);
    } else {
      connect(aftercooler, 0, expander, 0);
    }
    previousExpander = expander;
  });

  if (previousExpander) {
    connect(previousExpander, 0, plant, definition.coolantInputIndex);
    connect(
      plant,
      definition.coolantOutputIndex,
      getCircuit(stages[stages.length - 1]).compressor,
      0,
    );
  }
  return { nodes, edges };
}
