import { create } from 'zustand';
import { newDesign } from '../data/designs';
import type { Layout } from '../engine/types';
import { useGenerate } from './generate';
import { useOptimize } from './optimize';
import { usePlanner } from './store';
import { skipFirstPrompt, useWelcome, welcome } from './welcome';

export interface TourStep {
  id: string;
  title: string;
  text: string;
  /** What the frame points at. */
  target?: string;
  /** Prepares the page, so that what the step talks about is there. */
  enter?: () => void;
  /** Steps with something to do go on by themselves once it is done. `began` is the layout at the start of the step. */
  done?: (began: Layout) => boolean;
}
const planner = usePlanner.getState, tray = (label: string) => `.tray [data-tour="${label}"]`;
const inspector = () => { if (useOptimize.getState().phase !== 'running') useOptimize.setState({ open: false }); usePlanner.setState({ guide: false }); };
const calm = () => { inspector(); planner().setTool('select'); };

/** The second part of the tutorial. It goes on with the factory that the calculator's own tutorial builds. */
export const TOUR: TourStep[] = [
  { id: 'open', title: 'On To The Planner', text: 'The calculator says which machines you need. The planner lays them out on a grid, with pipes and power, ready to build in the game. Click Planner.', target: '[data-tour="view-planner"]', done: () => planner().view === 'planner' },
  { id: 'generate', title: 'Generate A Layout', text: 'Click Generate. It places whole machines for every recipe in the calculator and connects them with pipes, poles and wires.', target: tray('Generate'), enter: calm, done: (began) => !useGenerate.getState().busy && planner().design.layout !== began && planner().design.layout.parts.length > 0 },
  { id: 'look', title: 'Look Around', text: 'Scroll to zoom, and drag empty space to move the view. Show all, or F, brings the whole factory back into view.', target: tray('Show all') },
  { id: 'point', title: 'Follow A Pipe', text: 'Zoom in and point at a pipe. Its whole line lights up, and you see what flows through it and how much. Point at a machine to see what goes in and out. Yellow is an input, purple an output.' },
  { id: 'checks', title: 'Totals And Checks', text: 'Totals has the cost, power and size. The checks below it list what breaks a game rule or is still missing. Arrows at the edge of the layout show what has to come in from outside and what goes out.', target: 'aside.inspector', enter: calm },
  { id: 'layers', title: 'Layers', text: 'Hide wires, pipes or machines when the picture gets too full. This only changes the view.', target: '.layers', enter: calm },
  { id: 'move', title: 'Move A Machine', text: 'Drag a machine to another spot. While Reroute is on, its pipes and wires are laid again. Rotate turns it, and Undo takes back anything you do.', target: tray('Reroute'), enter: calm },
  { id: 'switches', title: 'Clipping And Quantum Piping', text: 'Clipping lets machines overlap at their soft edges. Quantum piping connects pipe ends at a distance, and Extreme needs the free camera. Both save a lot of room but are harder to build, so leave them off for now if you are new.', target: '.tray-switches', enter: calm },
  { id: 'optimize', title: 'Make It Smaller', text: 'Click Optimize. It looks for a better arrangement of the same machines.', target: tray('Optimize'), enter: calm, done: () => useOptimize.getState().open },
  { id: 'start', title: 'Start The Search', text: 'Choose a goal, or keep the one that is set. Then click Start.', target: '[data-tour="optimize-start"]', enter: () => { usePlanner.setState({ guide: false }); useOptimize.setState({ open: true }); }, done: () => useOptimize.getState().phase !== 'idle' },
  { id: 'apply', title: 'Apply The Result', text: 'The table compares the best result so far with your layout. A large factory can take minutes, but you do not have to wait: click Apply as soon as you like what you see. Skip step keeps the old layout.', target: '[data-tour="optimize-apply"]', done: (began) => planner().design.layout !== began },
  { id: 'paint', title: 'Color The Pipes', text: 'Large factories get confusing. Click Paint to color pipes.', target: tray('Paint'), enter: calm, done: () => planner().tool === 'paint' },
  { id: 'color', title: 'Pick Your Colors', text: 'Color every product colors everything at once. Or pick a color and click a pipe yourself: the whole pipe, every pipe with that product, or one piece. Colors stay when pipes are laid again.', target: '.tool-options.paint', enter: () => planner().setTool('paint') },
  { id: 'pipe', title: 'Change Connections', text: 'Pipe works like the game: drag from one node to another to connect them, and do it again to disconnect them. Right click an arrow to remove it. Draw pipe, beside it, places new pieces, and Wire connects power.', target: tray('Pipe'), enter: calm },
  { id: 'palette', title: 'Place Things Yourself', text: 'Pick any part from this list and click the grid to place it. R turns it. Blocks keeps an arrangement you like, to use it again in any design.', target: '.palette', enter: calm },
  { id: 'guide', title: 'Build It In The Game', text: 'Click Build guide. It tells you what to place and connect, one step at a time.', target: tray('Build guide'), enter: calm, done: () => planner().guide },
  { id: 'steps', title: 'Step By Step', text: 'Choose the corner where you want to start, then click Start. Everything that does not belong to the current step fades, and Next moves on. Your place is kept while the page is open.', target: 'aside.inspector', enter: () => { useOptimize.setState({ open: false }); usePlanner.setState({ guide: true }); } },
  { id: 'end', title: 'Tutorial Complete', text: 'Your design is saved in this browser by itself. Export makes a file to keep or share, and Open has your other designs and ready power plants. The planner is experimental, so try a small part in the game first.', target: '[data-tour="files"]', enter: calm },
];

interface State { /** Null while there is no tutorial. */ step: number | null; began: Layout | null }
export const useTour = create<State>()(() => ({ step: null, began: null }));

export function goTo(step: number) {
  if (step >= TOUR.length) { endTour(); return; }
  const at = Math.max(0, step);
  // Set first, as `enter` changes what `done` looks at.
  useTour.setState({ step: null, began: null });
  if (planner().view === 'planner') TOUR[at]!.enter?.();
  useTour.setState({ step: at, began: planner().design.layout });
}
export function startTour() {
  // The banner would cover the controls. It comes afterwards.
  useWelcome.setState({ shown: false });
  goTo(planner().view === 'planner' ? 1 : 0);
}
export function endTour() { useTour.setState({ step: null, began: null }); welcome(); }

/** Starts with a finished factory in a design of its own, so nothing of the user's is touched. */
export async function startWithExample() {
  const { notify, openDesign } = planner();
  try {
    const [engine, { default: text }] = await Promise.all([import('../line/engine'), import('../calc/tutorials/Gearbox_Tutorial_save.json?raw')]);
    await engine.ready();
    const canvas = (JSON.parse(text) as { data: object }).data, { line, version } = engine.importSave(canvas);
    // The calculator would ask about its own tutorial on top of this one.
    skipFirstPrompt();
    await openDesign({ ...newDesign(version, 'Planner Tutorial'), line, canvas });
    if (planner().design.name !== 'Planner Tutorial') return;
    usePlanner.setState({ view: 'calculator' });
    startTour();
  } catch (e) { notify(`The tutorial could not be started. ${e instanceof Error ? e.message : String(e)}`, true); }
}

let queued = false;
/** Goes on when the step is done. Later in the same moment, so that everything that belongs to one change is there. */
function look() {
  if (queued || useTour.getState().step === null) return;
  queued = true;
  queueMicrotask(() => {
    queued = false;
    const { step, began } = useTour.getState();
    if (step !== null && began && TOUR[step]!.done?.(began)) goTo(step + 1);
  });
}
usePlanner.subscribe((s, old) => {
  // Another design is another factory.
  if (s.design.id !== old.design.id && useTour.getState().step !== null) { endTour(); return; }
  look();
});
useGenerate.subscribe(look);
useOptimize.subscribe(look);
