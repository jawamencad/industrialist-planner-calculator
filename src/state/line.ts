import { create } from 'zustand';
import type { CalculatorPage } from '../calculator/host';
import type { GameVersion } from '../data/catalog';
import type * as Engine from '../line/engine';
import type { Line, Solved, SolveReply, SolveRequest } from '../line/model';
import { collect, usePlanner } from './store';
import { welcome } from './welcome';

interface State {
  engine: typeof Engine | null;
  /** The build list is open. The line is only solved while it is. */
  listing: boolean;
  solved: Solved | null;
}
export const useLine = create<State>()(() => ({ engine: null, listing: false, solved: null }));

const notify = (text: string, error = false) => usePlanner.getState().notify(text, error);
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

let loading: Promise<typeof Engine> | undefined;
const loadEngine = () => (loading ??= import('../line/engine').then(async (engine) => { await engine.ready(); useLine.setState({ engine }); return engine; }).catch((e: unknown) => { loading = undefined; throw e; }));

// The calculator page. It shows one design and hands back every change.
let page: { design: string; calculator: CalculatorPage } | null = null;
let wanted: GameVersion | null = null;
const current = () => (page?.design === usePlanner.getState().design.id ? page.calculator : null);

if (typeof window !== 'undefined') {
  collect.from = () => current()?.flush();
  window.industrialistPlanner = {
    async open(id) {
      const engine = await loadEngine(), { design } = usePlanner.getState();
      if (design.id !== id) throw new Error('Another design was opened in the meantime.');
      return JSON.stringify(design.canvas ?? engine.exportSave(design.line, design.version));
    },
    ready(design, calculator) {
      page = { design, calculator };
      if (wanted && current()) void calculator.switchVersion(wanted);
      wanted = null;
    },
    changed(id, text) {
      const { engine } = useLine.getState(), { design, setVersion } = usePlanner.getState();
      if (design.id !== id || !engine) return;
      try {
        const canvas = JSON.parse(text) as object, { line, version } = engine.importSave(canvas);
        usePlanner.setState({ design: { ...design, canvas, line } });
        if (version !== design.version) void setVersion(version);
      } catch (e) { notify(`The last change in the calculator could not be saved. ${message(e)}`, true); }
    },
    failed: (text) => notify(text, true),
    welcome,
    tutorialDone() { current()?.flush(); void import('./tour').then((t) => t.startTour()); },
  };
}

/** The calculator converts the line, and asks first when recipes would be lost. */
export async function switchVersion(version: GameVersion): Promise<void> {
  const { design, setVersion } = usePlanner.getState(), calculator = current();
  if (design.line.steps.length) usePlanner.setState({ view: 'calculator' });
  if (calculator) await calculator.switchVersion(version);
  else if (design.line.steps.length) wanted = version;
  else {
    const { canvas: _, ...rest } = design;
    usePlanner.setState({ design: rest });
    await setVersion(version);
  }
}

// Solving for the build list: in the background, always for the newest line.
let worker: Worker | null = null;
let asked = 0, busy = false, again = false;
function solve() {
  const { ready, design } = usePlanner.getState();
  if (!ready || !wantsSolution()) return;
  if (busy) { again = true; return; }
  if (!worker) {
    worker = new Worker(new URL('../line/solve.worker.ts', import.meta.url), { type: 'module' });
    worker.onerror = () => { busy = false; worker?.terminate(); worker = null; notify('The calculation stopped working. Change something to try again.', true); };
  }
  busy = true;
  again = false;
  const { line, version } = design;
  worker.onmessage = ({ data }: MessageEvent<SolveReply>) => {
    if (data.id !== asked) return;
    busy = false;
    if (again) { solve(); if (usePlanner.getState().design.id !== design.id) return; }
    if (data.solved) useLine.setState({ solved: data.solved });
    else notify(`The build list could not be calculated. ${data.error}`, true);
  };
  worker.postMessage({ id: ++asked, version, line } satisfies SolveRequest);
}
/** The build list and the build guide show results of the line. */
const wantsSolution = () => useLine.getState().listing || usePlanner.getState().guide;
const begin = () => { useLine.setState({ solved: null }); loadEngine().then(solve, (e: unknown) => notify(`The build list could not be loaded. ${message(e)}`, true)); };
/** Positions do not change the result. */
const essence = ({ steps, flows, settings, customData }: Line) => JSON.stringify([steps.map(({ x: _x, y: _y, ...s }) => s), flows, settings, customData]);

useLine.subscribe((s, old) => {
  if (s.listing && !old.listing) begin();
});
usePlanner.subscribe((s, old) => {
  if (s.guide && !old.guide) { begin(); return; }
  if (!wantsSolution() || s.design === old.design) return;
  if (s.design.id !== old.design.id) useLine.setState({ solved: null });
  if (s.design.id !== old.design.id || s.design.version !== old.design.version || (s.design.line !== old.design.line && essence(s.design.line) !== essence(old.design.line))) solve();
});
