// @ts-nocheck
// Copied from the Industrialist Calculator (MIT) by tools/import-engine.mjs. Do not edit here.
export function areFlowResultVersionsCurrent(
  resultGraphVersion: number,
  resultDataDbVersion: number,
  currentGraphVersion: number,
  currentDataDbVersion: number,
): boolean {
  return resultGraphVersion === currentGraphVersion && resultDataDbVersion === currentDataDbVersion;
}
