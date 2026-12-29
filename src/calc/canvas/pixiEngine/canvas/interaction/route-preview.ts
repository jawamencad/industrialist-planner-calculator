// @ts-nocheck
// Copied from the Industrialist Calculator (MIT) by tools/import-engine.mjs. Do not edit here.
export function discardRoutePreview<T>(
  edgeId: string,
  previews: Map<string, T>,
  restore: (edgeId: string) => void,
) {
  const hadPreview = previews.delete(edgeId);
  restore(edgeId);
  return hadPreview;
}
