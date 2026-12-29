// @ts-nocheck
// Copied from the Industrialist Calculator (MIT) by tools/import-engine.mjs. Do not edit here.
export async function detectPixiWebGLSupport(): Promise<boolean> {
  const { isWebGLSupported } = await import('pixi.js');
  return Promise.resolve()
    .then(() => isWebGLSupported(true))
    .catch(() => false);
}
