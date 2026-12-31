import { create } from 'zustand';
import { applyEdits, buildCatalog, loadGameData, type Catalog, type GameData, type GameVersion } from '../data/catalog';
import { exportDesign, importDesign, isCalculatorSave, newDesign, type Design, type PartEdit, type PartEdits } from '../data/designs';
import type { Block } from './db';
import type { Analysis } from '../engine/checker';
import { addClip, boundsOf, connectTouching, copyParts, moveParts, newId, removeItems, renewClip, rotateGroup, rotateParts, untangle, type Box, type Clip, type PipeStyle } from '../engine/edit';
import { clearPaint, colorProducts, keepPaint, paintPipe, SWATCHES, type PaintScope } from '../engine/paint';
import type { Area, Layout, PortRef } from '../engine/types';
import { realign } from '../generate/realign';
import { repair } from '../generate/repair';
import type { CheckReply, CheckRequest } from './checker.worker';
import * as db from './db';

export type Tool = 'select' | 'place' | 'pipe' | 'connect' | 'wire' | 'lock' | 'paint';
/** One product at a machine end or in a pipe. */
export interface TipRow { way: 'input' | 'output' | 'flow'; text: string; amount: string; note?: string }
export interface Tip { title: string; text?: string; rows: TipRow[]; x: number; y: number; /** Shown in a corner, so that it covers nothing in a close view. */ docked?: boolean }
const HISTORY = 300;

interface State {
  view: 'calculator' | 'planner';
  ready: boolean;
  data: GameData | null;
  baseCatalog: Catalog;
  catalog: Catalog;
  edits: PartEdits;
  design: Design;
  past: Layout[];
  future: Layout[];
  selection: ReadonlySet<string>;
  tool: Tool;
  /** What the place tool puts down. Its first corner is at 0, 0. */
  placing: Clip | null;
  clipboard: Clip | null;
  blocks: Block[];
  pipeStyle: PipeStyle;
  acrossFirst: boolean;
  wireNode: number;
  /** What the paint tool puts on a pipe. No color takes the paint off. */
  brush: { color: string | null; scope: PaintScope };
  autoConnect: boolean;
  /** Lays pipes and wires again when a move breaks them. */
  reroute: boolean;
  /** The build guide is open. */
  guide: boolean;
  /** The step of the build guide on show: what it places, and what that connects to. Everything else is faded. */
  building: { ids: ReadonlySet<string>; beside: ReadonlySet<string> } | null;
  /** The step of the build guide that was open last. It counts only for this very layout and corner. */
  guideAt: { step: number; layout: Layout; corner: string | null } | null;
  analysis: Analysis | null;
  /** The layout `analysis` belongs to. */
  analysed: Layout | null;
  saving: 'saved' | 'pending' | 'failed';
  notice: { text: string; error: boolean } | null;
  hover: string;
  /** What the pointer is over, shown beside it. */
  tip: Tip | null;
  focus: { box: Box; n: number } | null;
  editing: string | null;

  start(): Promise<void>;
  notify(text: string, error?: boolean): void;
  dismiss(): void;
  setTool(tool: Tool): void;
  /** One change to the layout, as one undo step. */
  change(edit: (layout: Layout) => Layout, selection?: Iterable<string>): void;
  undo(): void;
  redo(): void;
  select(ids: Iterable<string>, add?: boolean): void;
  pickPart(partId: string, rotation?: 0 | 1 | 2 | 3): void;
  placeAt(x: number, y: number): void;
  addParts(clip: Clip): void;
  rotate(clockwise?: boolean): void;
  nudge(dx: number, dy: number): void;
  remove(): void;
  copy(): void;
  paste(): void;
  duplicate(): void;
  /** Locks the selected parts, or unlocks them when all are locked. */
  toggleLock(): void;
  lockArea(area: Area): void;
  unlockAreaAt(x: number, y: number): void;
  /** Keeps the selection as a block, for every design. */
  saveBlock(name: string): Promise<void>;
  pickBlock(id: string): void;
  deleteBlock(id: string): Promise<void>;
  connectAll(): void;
  /** Colors a pipe. A stroke that goes on is one undo step with what it began with. */
  paint(at: PortRef, goesOn?: boolean): void;
  colorProducts(): void;
  clearPaint(): void;
  setVersion(version: GameVersion): Promise<void>;
  rename(name: string): void;
  openDesign(design: Design): Promise<void>;
  openStored(id: string): Promise<void>;
  create(): Promise<void>;
  exportText(): string;
  importText(text: string, fileName?: string): Promise<void>;
  setEdit(partId: string, edit: PartEdit | null): Promise<void>;
  zoomTo(ids?: Iterable<string>): void;
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const catalogs = new Map<GameVersion, { data: GameData; catalog: Catalog }>();
async function load(version: GameVersion) {
  let entry = catalogs.get(version);
  if (!entry) { const data = await loadGameData(version); catalogs.set(version, (entry = { data, catalog: buildCatalog(data) })); }
  return entry;
}

/** Moves a clip so its top-left corner is at 0, 0. */
const atOrigin = (clip: Clip, catalog: Catalog): Clip => {
  const b = boundsOf(clip.parts, catalog);
  return b ? { ...clip, parts: clip.parts.map((p) => ({ ...p, x: p.x - b.x, y: p.y - b.y })) } : clip;
};

const CORRECTED = 'Some pipe ends of the Coal Power Plant, the Plastic Refinery and the Plastic Production Facility';
/** A design from before a machine end was corrected, with its pipes moved to the right spot. */
function aligned(design: Design, catalog: Catalog, edits: PartEdits): { design: Design; note?: string } {
  const clean = untangle(design.layout, catalog), { layout, moved, left } = realign(clean.layout, catalog, newId, (id) => id in edits);
  const apart = clean.removed ? `${clean.removed} connection${clean.removed > 1 ? 's' : ''} between pipes that only pass each other ${clean.removed > 1 ? 'were' : 'was'} removed.` : '';
  if (!moved && !left) return apart ? { design: { ...design, layout }, note: apart } : { design };
  const wrong = left ? ` ${left} pipe${left > 1 ? 's' : ''} could not be moved. The checks show where.` : '';
  return { design: moved || apart ? { ...design, layout } : design, note: `${CORRECTED} were one tile off in our data.${moved ? ` ${moved} pipe${moved > 1 ? 's' : ''} moved to fit.` : ''}${wrong}${apart && ` ${apart}`}` };
}

export const usePlanner = create<State>()((set, get) => ({
  view: 'calculator', ready: false, data: null, baseCatalog: new Map(), catalog: new Map(), edits: {}, design: newDesign(), past: [], future: [],
  selection: new Set(), tool: 'select', placing: null, clipboard: null, blocks: [], pipeStyle: 'fluid_3', acrossFirst: true, wireNode: 0, brush: { color: SWATCHES[0]!, scope: 'pipe' },
  autoConnect: true, reroute: true, guide: false, building: null, guideAt: null, analysis: null, analysed: null, saving: 'saved', notice: null, hover: '', tip: null, focus: null, editing: null,

  async start() {
    let design = newDesign(), edits: PartEdits = {};
    try { edits = await db.loadEdits(); } catch (e) { editsReadable = false; get().notify(`Your edited machines could not be read, so they are not used. ${message(e)}`, true); }
    try { set({ blocks: await db.loadBlocks() }); } catch (e) { get().notify(`Your saved blocks could not be read. ${message(e)}`, true); }
    try {
      const last = await db.lastDesignId();
      design = (last && (await db.loadDesign(last))) || design;
    } catch (e) { get().notify(`The last design could not be opened. It was left untouched. ${message(e)}`, true); }
    try {
      const { data, catalog } = await load(design.version);
      const fixed = aligned(design, catalog, edits);
      design = fixed.design;
      // Opens where there is something to see.
      set({ view: design.layout.parts.length && !design.line.steps.length ? 'planner' : 'calculator', ready: true, design, edits, data, baseCatalog: catalog, catalog: applyEdits(catalog, edits) });
      get().zoomTo();
      if (fixed.note) { set((s) => ({ design: { ...s.design } })); get().notify(fixed.note); }
    } catch (e) { get().notify(`The game data could not be loaded. ${message(e)}`, true); }
  },
  notify: (text, error = false) => set({ notice: { text, error } }),
  dismiss: () => set({ notice: null }),
  setTool: (tool) => set((s) => ({ tool, placing: tool === 'place' ? s.placing : null })),

  change(edit, selection) {
    const { design, past } = get();
    const layout = edit(design.layout);
    if (layout !== design.layout) set({ design: { ...design, layout }, past: [...past.slice(1 - HISTORY), design.layout], future: [] });
    if (selection) set({ selection: new Set(selection) });
  },
  undo() {
    const { past, future, design } = get();
    const layout = past.at(-1);
    if (layout) set({ design: { ...design, layout }, past: past.slice(0, -1), future: [design.layout, ...future], selection: existing(get().selection, layout) });
  },
  redo() {
    const { past, future, design } = get();
    const layout = future[0];
    if (layout) set({ design: { ...design, layout }, past: [...past, design.layout], future: future.slice(1), selection: existing(get().selection, layout) });
  },
  select(ids, add = false) {
    const next = new Set(add ? get().selection : []);
    for (const id of ids) if (add && next.has(id)) next.delete(id); else next.add(id);
    set({ selection: next });
  },
  pickPart(partId, rotation = 0) {
    if (get().catalog.has(partId)) set({ tool: 'place', placing: { parts: [{ id: 'new', partId, x: 0, y: 0, rotation }], connections: [], wires: [] }, selection: new Set() });
  },
  placeAt(x, y) {
    const { placing } = get();
    if (placing) get().addParts(renewClip(placing, x, y));
  },
  addParts(clip) {
    get().change((l) => { const next = addClip(l, clip); return get().autoConnect ? connectTouching(next, get().catalog).layout : next; });
  },
  rotate(clockwise = true) {
    const { tool, placing, catalog, selection } = get();
    if (tool === 'pipe') set((s) => ({ acrossFirst: !s.acrossFirst }));
    else if (tool === 'place' && placing) set({ placing: atOrigin({ ...placing, parts: rotateGroup(placing.parts, catalog, clockwise) }, catalog) });
    else mend((l) => rotateParts(l, selection, catalog, clockwise));
  },
  nudge: (dx, dy) => mend((l) => (l.parts.some((p) => get().selection.has(p.id)) ? moveParts(l, get().selection, dx, dy) : l)),
  remove() { const ids = get().selection; if (ids.size) get().change((l) => removeItems(l, ids), []); },
  copy() {
    const { design, selection, catalog } = get();
    const clip = copyParts(design.layout, selection);
    if (clip.parts.length) set({ clipboard: atOrigin(clip, catalog) });
  },
  paste() { const { clipboard } = get(); if (clipboard) set({ tool: 'place', placing: clipboard, selection: new Set() }); },
  duplicate() { get().copy(); if (copyParts(get().design.layout, get().selection).parts.length) get().paste(); },
  toggleLock() {
    const { selection, change } = get();
    change((l) => {
      const chosen = l.parts.filter((p) => selection.has(p.id));
      if (!chosen.length) return l;
      const open = chosen.every((p) => p.locked);
      return { ...l, parts: l.parts.map((p) => { if (!selection.has(p.id)) return p; const { locked: _, ...rest } = p; return open ? rest : { ...rest, locked: true as const }; }) };
    });
  },
  lockArea: (area) => get().change((l) => ({ ...l, areas: [...(l.areas ?? []), area] })),
  unlockAreaAt: (x, y) => get().change((l) => {
    const i = (l.areas ?? []).findLastIndex((a) => x >= a.x && x < a.x + a.width && y >= a.y && y < a.y + a.height);
    if (i < 0) return l;
    const { areas, ...rest } = l, left = areas!.filter((_, k) => k !== i);
    return left.length ? { ...rest, areas: left } : rest;
  }),
  async saveBlock(name) {
    const { design, selection, catalog, blocks, notify } = get(), clip = atOrigin(copyParts(design.layout, selection), catalog);
    if (!clip.parts.length) { notify('Select the machines, pipes and poles of the block first. Shift and drag selects an area.'); return; }
    const block: Block = { id: newId('b'), name: name.trim().slice(0, 60) || `Block ${blocks.length + 1}`, version: design.version, clip: { ...clip, parts: clip.parts.map(({ locked: _, ...p }) => p) } };
    set({ blocks: [...blocks, block] });
    try { await db.saveBlocks(get().blocks); notify(`"${block.name}" is saved. Find it under Blocks on the left.`); } catch (e) { notify(`The block works until you close the page, but could not be saved. ${message(e)}`, true); }
  },
  pickBlock(id) {
    const { blocks, catalog, design, notify } = get(), block = blocks.find((b) => b.id === id);
    if (!block) return;
    if (block.clip.parts.some((p) => !catalog.has(p.partId))) { notify(`"${block.name}" uses parts that do not exist in V${design.version}. It was made for V${block.version}.`, true); return; }
    const steps = new Set(design.line.steps.map((s) => s.id));
    // In another design, the machines do not belong to a step of its line.
    set({ tool: 'place', placing: { ...block.clip, parts: block.clip.parts.map(({ step, ...p }) => ({ ...p, ...(step && steps.has(step) ? { step } : {}) })) }, selection: new Set() });
  },
  async deleteBlock(id) {
    set({ blocks: get().blocks.filter((b) => b.id !== id) });
    try { await db.saveBlocks(get().blocks); } catch (e) { get().notify(`The block could not be deleted. ${message(e)}`, true); }
  },
  connectAll() {
    const { layout, added, waiting } = connectTouching(get().design.layout, get().catalog);
    get().change(() => layout);
    get().notify(`${added} connection${added === 1 ? '' : 's'} made.${waiting ? ` ${waiting} touching ${waiting === 1 ? 'pair does' : 'pairs do'} not lead from a machine output yet.` : ''}`);
  },

  paint(at, goesOn = false) {
    const { brush, past } = get();
    recolour((l) => paintPipe(l, get().catalog, at, brush.scope, brush.color));
    if (goesOn && get().past.length > past.length) set({ past });
  },
  colorProducts() {
    const { layout, added } = colorProducts(get().design.layout);
    recolour(() => layout);
    if (!added) get().notify(get().design.layout.colors ? 'Every product has a color already.' : 'No pipe carries a known product yet.');
  },
  clearPaint: () => recolour(clearPaint),

  async setVersion(version) {
    if (version === get().design.version) return;
    try {
      const { data, catalog } = await load(version);
      const { design, edits } = get();
      const next = applyEdits(catalog, edits);
      const missing = design.layout.parts.filter((p) => !next.has(p.partId)).length;
      set({ design: { ...design, version }, data, baseCatalog: catalog, catalog: next, analysis: null, analysed: null, tool: 'select', placing: null, clipboard: null });
      if (missing) get().notify(`${missing} part${missing > 1 ? 's do' : ' does'} not exist in V${version}. They are kept and marked. Switch back to use them.`, true);
    } catch (e) { get().notify(`The game data could not be loaded. ${message(e)}`, true); }
  },
  rename: (name) => set((s) => ({ design: { ...s.design, name: name.trim().slice(0, 200) || 'New design' } })),
  async openDesign(opened) {
    const { data, catalog } = await load(opened.version);
    await flushSave();
    const { design, note } = aligned(opened, catalog, get().edits);
    set((s) => ({ design, data, baseCatalog: catalog, catalog: applyEdits(catalog, s.edits), past: [], future: [], selection: new Set(), analysis: null, analysed: null, tool: 'select', placing: null }));
    get().zoomTo();
    // Counts as a change, so the corrected design is stored.
    if (note) { set((s) => ({ design: { ...s.design } })); get().notify(note); }
  },
  async openStored(id) {
    try {
      const design = await db.loadDesign(id);
      if (design) await get().openDesign(design); else get().notify('This design no longer exists.', true);
    } catch (e) { get().notify(`The design could not be opened. It was left untouched. ${message(e)}`, true); }
  },
  create: () => get().openDesign(newDesign(get().design.version)),
  exportText: () => { collect.from?.(); return exportDesign(get().design, get().edits); },
  async importText(text, fileName = '') {
    try {
      let raw: unknown = null;
      try { raw = JSON.parse(text); } catch { /* Reported below. */ }
      if (isCalculatorSave(raw)) {
        const engine = await import('../line/engine');
        await engine.ready();
        const save = raw as { nodes?: unknown; data?: object }, canvas = save.nodes ? raw : save.data!;
        const { line, version } = engine.importSave(canvas);
        const name = (typeof raw.name === 'string' && raw.name.trim()) || fileName.replace(/\.json$/i, '') || 'Calculator save';
        await get().openDesign({ ...newDesign(version, name.slice(0, 200)), line, canvas });
        set((s) => ({ design: { ...s.design }, view: 'calculator' }));
        get().notify(`Opened the calculator save "${name}".`);
        return;
      }
      const { design, edits } = importDesign(text);
      const mine = get().edits;
      const fresh = Object.entries(edits).filter(([id]) => !mine[id]);
      const kept = Object.entries(edits).filter(([id, e]) => mine[id] && JSON.stringify(mine[id]) !== JSON.stringify(e)).length;
      if (fresh.length) { const all = { ...mine, ...Object.fromEntries(fresh) }; if (editsReadable) await db.saveEdits(all); set({ edits: all }); }
      await get().openDesign(design);
      const note = get().notice?.text ?? '';
      // Counts as a change, so an imported design is stored at once.
      set((s) => ({ design: { ...s.design } }));
      get().notify(`Opened "${design.name}".${kept ? ` ${kept} edited machine${kept > 1 ? 's differ' : ' differs'} from yours. Yours was kept.` : ''}${/^\d+ connection|^Some pipe ends/.test(note) ? ` ${note}` : ''}`);
    } catch (e) { get().notify(message(e), true); }
  },
  async setEdit(partId, edit) {
    const edits = { ...get().edits };
    if (edit) edits[partId] = edit; else delete edits[partId];
    set({ edits, catalog: applyEdits(get().baseCatalog, edits), editing: null });
    if (!editsReadable) { get().notify('The change works until you close the page. It was not saved, so the unreadable older edits stay untouched.', true); return; }
    try { await db.saveEdits(edits); } catch (e) { get().notify(`The change could not be saved. ${message(e)}`, true); }
  },
  zoomTo(ids) {
    const { design, catalog } = get();
    const wanted = ids && new Set(ids);
    const box = boundsOf(design.layout.parts.filter((p) => !wanted || wanted.has(p.id)), catalog);
    set((s) => ({ focus: { box: box ?? { x: 0, y: 0, width: 40, height: 24 }, n: (s.focus?.n ?? 0) + 1 } }));
  },
}));

/** Colors change nothing that is built, so the step of the build guide stays. */
function recolour(edit: (layout: Layout) => Layout) {
  const { guideAt, design, change } = usePlanner.getState();
  change(edit);
  const { layout } = usePlanner.getState().design;
  if (guideAt?.layout === design.layout && layout !== design.layout) usePlanner.setState({ guideAt: { ...guideAt, layout } });
}

/** A move or turn of the selection, and the repair of what it breaks, as one undo step. */
function mend(edit: (layout: Layout) => Layout) {
  const { selection, catalog, reroute, change, notify } = usePlanner.getState();
  change((l) => {
    const next = edit(l);
    if (next === l || !reroute) return next;
    try {
      const { layout, report } = repair(l, next, selection, catalog, newId);
      if (report.length) notify(`${report[0]!.message}${report.length > 1 ? ` And ${report.length - 1} more.` : ''} Move it a little further, or undo.`, true);
      return keepPaint(l, layout, catalog);
    } catch (e) { notify(`The pipes could not be laid again, so they stayed as they were. ${message(e)}`, true); return next; }
  });
}

/** Off when stored edits could not be read, so they are never overwritten. */
let editsReadable = true;

const existing = (selection: ReadonlySet<string>, layout: Layout) => {
  const ids = new Set([...layout.parts, ...layout.connections, ...layout.wires].map((x) => x.id));
  return new Set([...selection].filter((id) => ids.has(id)));
};

// Saving: shortly after each change, one save at a time.
let timer: ReturnType<typeof setTimeout> | undefined;
let unsaved: Design | null = null;
let running: Promise<void> = Promise.resolve();
/** Collects changes that the calculator has not handed over yet. */
export const collect: { from: (() => void) | null } = { from: null };
export function flushSave(): Promise<void> {
  collect.from?.();
  clearTimeout(timer);
  return (running = running.then(async () => {
    const design = unsaved;
    if (!design) return;
    unsaved = null;
    try {
      const saved = await db.saveDesign(design);
      if (saved !== design) {
        const now = usePlanner.getState().design;
        if (now.id === design.id) usePlanner.setState({ design: { ...now, id: saved.id, name: saved.name } });
        usePlanner.getState().notify(`This design was also changed in another tab. Your version was saved as "${saved.name}".`, true);
      }
      if (!unsaved) usePlanner.setState({ saving: 'saved' });
    } catch (e) {
      unsaved ??= design;
      usePlanner.setState({ saving: 'failed' });
      usePlanner.getState().notify(`Saving failed. Export the design to keep it. ${message(e)}`, true);
    }
  }));
}

// Checking: in the background, always for the newest layout.
let worker: Worker | null = null;
let asked = 0, busy = false, again = false;
function check() {
  const { ready, design, edits } = usePlanner.getState();
  if (!ready) return;
  if (busy) { again = true; return; }
  if (!worker) {
    worker = new Worker(new URL('./checker.worker.ts', import.meta.url), { type: 'module' });
    worker.onerror = () => { busy = false; usePlanner.getState().notify('The rules checker stopped working. Reload the page.', true); };
  }
  busy = true;
  again = false;
  const { layout } = design;
  worker.onmessage = ({ data }: MessageEvent<CheckReply>) => {
    if (data.id !== asked) return;
    busy = false;
    if (data.analysis) usePlanner.setState({ analysis: data.analysis, analysed: layout });
    else usePlanner.getState().notify(`The layout could not be checked. ${data.error}`, true);
    if (again) check();
  };
  worker.postMessage({ id: ++asked, version: design.version, edits, layout } satisfies CheckRequest);
}

usePlanner.subscribe((s, old) => {
  if (!s.ready) return;
  if (!old.ready || s.design.layout !== old.design.layout || s.design.version !== old.design.version || s.edits !== old.edits) check();
  // A design is stored from its first change on, so empty ones do not pile up.
  if (old.ready && s.design !== old.design && s.design.id === old.design.id) {
    unsaved = s.design;
    if (s.saving !== 'pending') usePlanner.setState({ saving: 'pending' });
    clearTimeout(timer);
    timer = setTimeout(() => void flushSave(), 400);
  }
});
if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') void flushSave(); });
  window.addEventListener('beforeunload', (e) => { collect.from?.(); if (unsaved) { void flushSave(); e.preventDefault(); } });
}
