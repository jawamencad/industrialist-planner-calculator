// @ts-nocheck
// Copied from the Industrialist Calculator (MIT) by tools/import-engine.mjs. Do not edit here.
import type { PointerEvent } from 'react';

export function dismissOnBackdropPointerDown(
  event: PointerEvent<HTMLElement>,
  dismiss: () => void,
): void {
  if (event.button === 0 && event.target === event.currentTarget) dismiss();
}
