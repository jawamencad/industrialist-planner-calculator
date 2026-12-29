import { applyEdits, buildCatalog, loadGameData, type GameVersion } from '../data/catalog';
import type { PartEdits } from '../data/designs';
import type { Layout } from '../engine/types';
import { optimize, type Options, type Progress } from './optimize';
import type { Goal } from './score';

export interface OptimizeRequest { version: GameVersion; edits: PartEdits; layout: Layout; goal: Goal; seed: number; options: Options }
export type OptimizeReply = Progress | { finished: true } | { error: string };

self.onmessage = async ({ data: { version, edits, layout, goal, seed, options } }: MessageEvent<OptimizeRequest>) => {
  const send = (reply: OptimizeReply) => self.postMessage(reply);
  try {
    const catalog = applyEdits(buildCatalog(await loadGameData(version)), edits);
    let last = -Infinity;
    for (const p of optimize(layout, catalog, goal, seed, options)) {
      // The page does not need more than a few steps a second.
      if (!p.best && performance.now() - last < 100) continue;
      last = performance.now();
      send(p);
    }
    send({ finished: true });
  } catch (e) { send({ error: e instanceof Error ? e.message : String(e) }); }
};
