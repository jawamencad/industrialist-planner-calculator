// @ts-nocheck
// Copied from the Industrialist Calculator (MIT) by tools/import-engine.mjs. Do not edit here.
import { normalizeSolverRate } from '../utils/precision';

interface EdgeWithId {
  id: string;
}

export function sumConnectedEdgeFlows(
  edges: readonly EdgeWithId[],
  edgeFlows: Record<string, number>,
  normalizeEachAddition: boolean,
): number {
  let totalFlow = 0;

  for (const edge of edges) {
    const nextTotal = totalFlow + (edgeFlows[edge.id] ?? 0);
    totalFlow = normalizeEachAddition ? normalizeSolverRate(nextTotal) : nextTotal;
  }

  return totalFlow;
}
