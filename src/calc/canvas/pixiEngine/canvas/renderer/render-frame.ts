// @ts-nocheck
// Copied from the Industrialist Calculator (MIT) by tools/import-engine.mjs. Do not edit here.
export function runRenderFrame<T>(render: () => T, release: () => void): T {
  try {
    return render();
  } finally {
    release();
  }
}
