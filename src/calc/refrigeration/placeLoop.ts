// @ts-nocheck
// Copied from the Industrialist Calculator (MIT) by tools/import-engine.mjs. Do not edit here.
import type { Edge } from '@xyflow/react';
import { NODE_CSS_WIDTH, SNAP_GRID } from '../constants/layoutConstants';
import type { CanvasNode, RecipeNodeData } from '../types/nodes';
import { isRecipeNode } from '../types/nodes';
import type { RefrigerationLoopDefinition } from '../types/specialRecipes';
import { buildHandleId } from '../utils/idGenerator';
import { LOOP_ROW_HEIGHT, type LoopGraph } from './loopGraph';

export function getCoolantHandleIds(
  plantId: string,
  definition: RefrigerationLoopDefinition,
): string[] {
  return [
    buildHandleId(plantId, 'input', definition.coolantInputIndex),
    buildHandleId(plantId, 'output', definition.coolantOutputIndex),
  ];
}

/** Moves the loop down, one row at a time, until it does not cover any existing machine. */
function findFreeOffset(nodes: CanvasNode[], loop: LoopGraph): number {
  let offset = 0;
  const isCovering = () =>
    loop.nodes.some((machine) =>
      nodes.some((node) => {
        const top = machine.position.y + offset;
        return (
          machine.position.x < node.position.x + (node.width ?? NODE_CSS_WIDTH) &&
          machine.position.x + NODE_CSS_WIDTH > node.position.x &&
          top < node.position.y + (node.height ?? LOOP_ROW_HEIGHT) &&
          top + LOOP_ROW_HEIGHT > node.position.y
        );
      }),
    );
  while (isCovering()) offset += LOOP_ROW_HEIGHT;
  return offset;
}

function snap(value: number, step: number): number {
  return Math.round(value / step) * step;
}

/**
 * Adds a loop to the canvas and updates its plant. Existing coolant connections of the plant are
 * replaced. The input is not modified.
 */
export function placeLoop(
  nodes: CanvasNode[],
  edges: Edge[],
  plantId: string,
  plantData: Partial<RecipeNodeData>,
  definition: RefrigerationLoopDefinition,
  loop: LoopGraph,
): { nodes: CanvasNode[]; edges: Edge[] } | null {
  const plant = nodes.find((node) => node.id === plantId);
  if (!plant || !isRecipeNode(plant)) return null;

  const { groupId } = plant.data;
  const obstacles = nodes.filter((node) => node.id !== groupId);
  const offset = findFreeOffset(obstacles, loop);
  const machines = loop.nodes.map((node) => ({
    ...node,
    position: {
      x: snap(node.position.x, SNAP_GRID[0]),
      y: snap(node.position.y + offset, SNAP_GRID[1]),
    },
    data: { ...node.data, ...(groupId ? { groupId } : {}) },
  }));
  const coolantHandles = new Set(getCoolantHandleIds(plantId, definition));
  const keptEdges = edges.filter(
    (edge) =>
      !coolantHandles.has(edge.sourceHandle ?? '') && !coolantHandles.has(edge.targetHandle ?? ''),
  );
  return {
    nodes: [
      ...nodes.map((node) =>
        node === plant ? { ...plant, data: { ...plant.data, ...plantData } } : node,
      ),
      ...machines,
    ],
    edges: [...keptEdges, ...loop.edges],
  };
}
