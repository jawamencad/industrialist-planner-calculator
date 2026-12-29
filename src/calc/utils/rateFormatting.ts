// @ts-nocheck
// Copied from the Industrialist Calculator (MIT) by tools/import-engine.mjs. Do not edit here.
import type { RateMode } from '../types/ui';

export function getRateSuffix(rateMode: RateMode): string {
  switch (rateMode) {
    case 'second':
      return '/s';
    case 'minute':
      return '/m';
    case 'hour':
      return '/h';
    case 'raw':
    default:
      return '';
  }
}
