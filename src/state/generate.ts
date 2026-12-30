import { create } from 'zustand';
import type { GenerateReply, GenerateRequest } from '../generate/generate.worker';
import { keepPaint } from '../engine/paint';
import { collect, usePlanner } from './store';

export const useGenerate = create<{ busy: boolean }>()(() => ({ busy: false }));
let worker: Worker | null = null;

export function cancelGenerate() {
  worker?.terminate();
  worker = null;
  useGenerate.setState({ busy: false });
}

/** Turns the line of the calculator into a layout, in the background. It replaces the old layout as one undo step. */
export function generateLayout() {
  collect.from?.();
  const { design, edits, notify } = usePlanner.getState();
  if (!design.line.steps.length) { notify('Add recipes in the calculator first. Then this button builds the layout for them.'); return; }
  // Generating replaces the whole layout, and what is locked has to stay.
  if (design.layout.parts.some((p) => p.locked) || design.layout.areas?.length) { notify('Something in the layout is locked, and generating would replace it. Unlock it first, or start a new design.', true); return; }
  cancelGenerate();
  useGenerate.setState({ busy: true });
  worker = new Worker(new URL('../generate/generate.worker.ts', import.meta.url), { type: 'module' });
  const stop = (error: string) => { cancelGenerate(); usePlanner.getState().notify(`The layout could not be generated. ${error}`, true); };
  worker.onerror = (e) => stop(e.message || 'Reload the page and try again.');
  worker.onmessage = ({ data }: MessageEvent<GenerateReply>) => {
    if ('error' in data) { stop(data.error); return; }
    cancelGenerate();
    const s = usePlanner.getState();
    if (s.design.id !== design.id || s.design.version !== design.version) return;
    const had = s.design.layout.parts.length > 0, n = data.layout.report?.length ?? 0;
    s.change((l) => keepPaint(l, data.layout, s.catalog), []);
    s.zoomTo();
    s.notify(`Layout generated.${n ? ` ${n} thing${n > 1 ? 's' : ''} to look at, listed on the right.` : ''}${had ? ' Undo brings the old one back.' : ''}`);
  };
  worker.postMessage({ version: design.version, line: design.line, edits, options: { settings: design.layout.settings } } satisfies GenerateRequest);
}
