// @ts-nocheck
// Copied from the Industrialist Calculator (MIT) by tools/import-engine.mjs. Do not edit here.
import { useEffect } from 'react';
import { initRatioOptimizerWorker } from '../solver/ratioOptimizer';

export function useRatioOptimizerWarmup(): void {
  useEffect(() => {
    let isMounted = true;
    const tryWarmRatioOptimizer = () => {
      if (!isMounted || !navigator.onLine) return;
      if (
        false &&
        'serviceWorker' in navigator &&
        !navigator.serviceWorker.controller
      ) {
        return;
      }

      initRatioOptimizerWorker();
    };

    window.addEventListener('online', tryWarmRatioOptimizer);
    if (false && 'serviceWorker' in navigator) {
      navigator.serviceWorker.addEventListener('controllerchange', tryWarmRatioOptimizer);
    }
    tryWarmRatioOptimizer();

    return () => {
      isMounted = false;
      window.removeEventListener('online', tryWarmRatioOptimizer);
      if (false && 'serviceWorker' in navigator) {
        navigator.serviceWorker.removeEventListener('controllerchange', tryWarmRatioOptimizer);
      }
    };
  }, []);
}
