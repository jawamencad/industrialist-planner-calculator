import { create } from 'zustand';
import type { Layout } from '../engine/types';
import type { OptimizeReply, OptimizeRequest } from '../generate/optimize.worker';
import type { Best, Effort } from '../generate/optimize';
import type { Even } from '../generate/rows';
import { isBetter, scoreOf, type Goal, type Score, type Together } from '../generate/score';
import { usePlanner } from './store';

interface OptimizeState {
  open: boolean;
  goal: Goal;
  /** Which machines stay together. */
  together: Together;
  effort: Effort;
  /** Whether what machines share is divided evenly, and how. */
  even: Even;
  phase: 'idle' | 'running' | 'stopped' | 'finished';
  done: number;
  text: string;
  /** The layout it started from. The result only fits while this is still the current one. */
  base: Layout | null;
  before: Score | null;
  best: Best | null;
  /** Another seed tries other arrangements. */
  seed: number;
}

const idle = { phase: 'idle', done: 0, text: '', base: null, before: null, best: null } as const;
export const useOptimize = create<OptimizeState>()(() => ({ open: false, goal: 'balance', together: 'off', effort: 'normal', even: false, seed: 1, ...idle }));
let workers: Worker[] = [];
const end = () => { workers.forEach((w) => w.terminate()); workers = []; };
/** Half of the processor's threads, so that the computer stays usable. Very large designs also need a lot of memory. */
const howMany = (machines: number) => Math.max(1, Math.min(machines > 250 ? 2 : 4, Math.floor((navigator.hardwareConcurrency || 2) / 2)));

export function startOptimize(again = false) {
  end();
  const { design, edits, catalog, notify } = usePlanner.getState(), { layout } = design, { goal, seed, together, effort, even } = useOptimize.getState();
  if (!layout.parts.length) { notify('There is no layout yet. Generate one first, or place some machines.'); return; }
  const unknown = layout.parts.filter((p) => !catalog.has(p.partId)).length;
  if (unknown) { notify(`${unknown} part${unknown > 1 ? 's do' : ' does'} not exist in V${design.version}. Delete ${unknown > 1 ? 'them' : 'it'} or switch the game version first.`, true); return; }
  const next = again ? seed + 1 : 1;
  useOptimize.setState({ ...idle, phase: 'running', text: 'Starting', base: layout, before: scoreOf(layout, catalog, together), seed: next });
  const fail = (error: string) => { end(); useOptimize.setState({ phase: 'stopped' }); usePlanner.getState().notify(`Optimizing stopped. ${error}`, true); };
  // Each search takes another way through the same design. The best of all counts.
  const count = howMany(layout.parts.filter((p) => catalog.get(p.partId)?.kind === 'machine').length), done = Array<number>(count).fill(0);
  let from = count;
  workers = done.map((_, i) => {
    const w = new Worker(new URL('../generate/optimize.worker.ts', import.meta.url), { type: 'module' });
    w.onerror = (e) => fail(e.message || 'Reload the page and try again.');
    w.onmessage = ({ data }: MessageEvent<OptimizeReply>) => {
      if ('error' in data) { fail(data.error); return; }
      if ('finished' in data) {
        done[i] = 1;
        w.terminate();
        if (done.every((d) => d === 1)) { end(); useOptimize.setState({ phase: 'finished', done: 1 }); }
        return;
      }
      done[i] = Math.min(0.999, data.done);
      const { best: old } = useOptimize.getState(), now = data.best;
      // Of two equal results the first search wins, so that the same start always ends the same.
      const wins = now && (!old || now.errors < old.errors || (now.errors === old.errors && (isBetter(now.score, old.score, goal) || (i < from && !isBetter(old.score, now.score, goal)))));
      if (wins) from = i;
      const slowest = done.indexOf(Math.min(...done));
      useOptimize.setState({ done: done.reduce((a, b) => a + b, 0) / count, ...(i === slowest ? { text: data.text } : {}), ...(wins ? { best: now } : {}) });
    };
    w.postMessage({ version: design.version, edits, layout, goal, seed: next, options: { together, effort, worker: i, even } } satisfies OptimizeRequest);
    return w;
  });
}

export function stopOptimize() { end(); useOptimize.setState((s) => (s.phase === 'running' ? { phase: 'stopped' } : {})); }

/** Puts the best result so far on the grid, as one undo step. */
export function applyOptimize() {
  const { best, base } = useOptimize.getState(), s = usePlanner.getState();
  if (!best || s.design.layout !== base) return;
  end();
  useOptimize.setState(idle);
  s.change(() => best.layout, []);
  s.zoomTo();
  s.notify('The new layout is in place. Undo brings the old one back.');
}

// A result belongs to the layout it was made from.
usePlanner.subscribe((s, old) => {
  const { base, phase } = useOptimize.getState();
  if (!base || (s.design.layout === base && s.design.version === old.design.version && s.edits === old.edits)) return;
  end();
  useOptimize.setState(idle);
  s.notify(phase === 'running' ? 'Optimizing stopped, because the layout or its data was changed.' : 'The layout or its data was changed, so the optimized version no longer fits it.');
});
