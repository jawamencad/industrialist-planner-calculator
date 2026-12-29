// @ts-nocheck
// Copied from the Industrialist Calculator (MIT) by tools/import-engine.mjs. Do not edit here.
import type { Edge } from '@xyflow/react';
import { isAppConnectionValid } from '../canvas/connectionValidation';
import { LEGACY_GAME_VERSION, type GameVersion } from '../data/gameVersions';
import { getMachineName, getRecipe } from '../data/lookup';
import { isGroupNode, isRecipeNode, type CanvasNode, type RecipeNodeType } from '../types/nodes';
import { parseHandleId } from './idGenerator';
import { getRecipeAtVersion, requiresManualRecipeNodeVersionUpdate } from './recipeNodeVersion';

export interface GraphVersionConversion {
  nodes: CanvasNode[];
  edges: Edge[];
  /** Number of recipe nodes that were moved from another game version. */
  convertedCount: number;
  /** Display names of recipe nodes that do not exist in the target version. */
  removedRecipes: string[];
  /** Connections between kept recipes that no longer fit in the target version. */
  removedConnectionCount: number;
}

const MAX_LISTED_RECIPES = 8;

function describeRecipeNode(node: RecipeNodeType): string {
  const version = node.data.gameVersion ?? LEGACY_GAME_VERSION;
  const recipe = getRecipe(node.data.recipeId, version);
  return recipe
    ? `${getMachineName(recipe.machine_id, version)} (${recipe.name})`
    : node.data.recipeId;
}

/**
 * Moves every recipe on a canvas to one game version, so that a canvas never mixes versions.
 * The input is not modified. Recipes without a counterpart in the target version are left out.
 */
export function convertGraphToGameVersion(
  nodes: CanvasNode[],
  edges: Edge[],
  targetVersion: GameVersion,
): GraphVersionConversion {
  const convertedNodes = new Map<string, RecipeNodeType>();
  const unknownNodeIds = new Set<string>();
  const removedNodeIds = new Set<string>();
  const removedRecipes: string[] = [];

  for (const node of nodes) {
    if (!isRecipeNode(node)) continue;
    const sourceVersion = node.data.gameVersion ?? LEGACY_GAME_VERSION;
    if (sourceVersion === targetVersion) {
      if (node.data.needsVersionMigration) {
        convertedNodes.set(node.id, {
          ...node,
          data: { ...node.data, gameVersion: targetVersion, needsVersionMigration: false },
        });
      }
      continue;
    }

    const targetRecipe = getRecipeAtVersion(node, targetVersion);
    if (!targetRecipe && !getRecipe(node.data.recipeId, sourceVersion)) {
      // Missing custom data is not a version conflict, so the placeholder and its edges stay.
      unknownNodeIds.add(node.id);
      convertedNodes.set(node.id, {
        ...node,
        data: { ...node.data, gameVersion: targetVersion, needsVersionMigration: false },
      });
      continue;
    }
    if (!targetRecipe) {
      removedNodeIds.add(node.id);
      removedRecipes.push(describeRecipeNode(node));
      continue;
    }
    const resetPorts = requiresManualRecipeNodeVersionUpdate(node, targetVersion);
    convertedNodes.set(node.id, {
      ...node,
      data: {
        ...node.data,
        gameVersion: targetVersion,
        needsVersionMigration: false,
        ...(resetPorts
          ? {
              inputOrder: targetRecipe.inputs.map((_, index) => index),
              outputOrder: targetRecipe.outputs.map((_, index) => index),
            }
          : {}),
      },
    });
  }

  if (convertedNodes.size === 0 && removedNodeIds.size === 0) {
    return { nodes, edges, convertedCount: 0, removedRecipes, removedConnectionCount: 0 };
  }

  const keepsMembers = new Set<string>();
  const hadMembers = new Set<string>();
  for (const node of nodes) {
    if (!isRecipeNode(node) || !node.data.groupId) continue;
    hadMembers.add(node.data.groupId);
    if (!removedNodeIds.has(node.id)) keepsMembers.add(node.data.groupId);
  }

  const isHandleKept = (handleId: string) => {
    const nodeId = parseHandleId(handleId)?.nodeId;
    return !nodeId || !removedNodeIds.has(nodeId);
  };
  const nextNodes: CanvasNode[] = [];
  for (const node of nodes) {
    if (removedNodeIds.has(node.id)) continue;
    if (isGroupNode(node)) {
      if (hadMembers.has(node.id) && !keepsMembers.has(node.id)) continue;
      nextNodes.push({
        ...node,
        data: {
          ...node.data,
          inputProxyHandleIds: node.data.inputProxyHandleIds.filter(isHandleKept),
          outputProxyHandleIds: node.data.outputProxyHandleIds.filter(isHandleKept),
        },
      });
      continue;
    }
    nextNodes.push(convertedNodes.get(node.id) ?? node);
  }

  const remainingEdges = edges.filter(
    (edge) =>
      !edge.id.startsWith('proxy-') &&
      !removedNodeIds.has(edge.source) &&
      !removedNodeIds.has(edge.target),
  );
  const nextEdges = remainingEdges.filter(
    (edge) =>
      unknownNodeIds.has(edge.source) ||
      unknownNodeIds.has(edge.target) ||
      (!convertedNodes.has(edge.source) && !convertedNodes.has(edge.target)) ||
      isAppConnectionValid(edge, {
        nodes: nextNodes,
        edges: remainingEdges,
        excludeEdgeId: edge.id,
      }),
  );

  return {
    nodes: nextNodes,
    edges: nextEdges,
    convertedCount: convertedNodes.size,
    removedRecipes,
    removedConnectionCount: remainingEdges.length - nextEdges.length,
  };
}

export function losesGraphData(conversion: GraphVersionConversion): boolean {
  return conversion.removedRecipes.length > 0 || conversion.removedConnectionCount > 0;
}

/** Lists what a conversion leaves out, one line per recipe name. Empty when nothing is lost. */
export function describeGraphLosses(conversion: GraphVersionConversion): string {
  const counts = new Map<string, number>();
  for (const name of conversion.removedRecipes) counts.set(name, (counts.get(name) ?? 0) + 1);
  const lines = Array.from(counts, ([name, count]) =>
    count > 1 ? `• ${name} ×${count}` : `• ${name}`,
  );
  const listed = lines.slice(0, MAX_LISTED_RECIPES);
  if (lines.length > listed.length) listed.push(`• and ${lines.length - listed.length} more`);
  if (conversion.removedConnectionCount > 0) {
    const count = conversion.removedConnectionCount;
    listed.push(`• ${count} connection${count === 1 ? '' : 's'} that no longer fit`);
  }
  return listed.join('\n');
}
