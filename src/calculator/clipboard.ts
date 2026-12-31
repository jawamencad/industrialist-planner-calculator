// Copy, cut and paste for the machines on the calculator's canvas.
import { isAppConnectionValid } from '../calc/canvas/connectionValidation';
import { getCanvasAdapter } from '../calc/canvas/canvasAdapterApi';
import { mergeSaveIntoCanvas } from '../calc/persistence/graphMerge';
import { deserializeCanvas, serializeCanvas } from '../calc/persistence/transformer';
import { useFlowStore } from '../calc/stores/useFlowStore';
import { useGlobalSettingsStore } from '../calc/stores/useGlobalSettingsStore';
import { useUIStore } from '../calc/stores/useUIStore';
import { isGroupNode, isRecipeNode, type CanvasNode } from '../calc/types/nodes';
import { convertGraphToGameVersion, describeGraphLosses, losesGraphData } from '../calc/utils/graphGameVersion';
import { buildHandleId, nextEdgeId, parseHandleId } from '../calc/utils/idGenerator';

interface Edge { id: string; source: string; target: string; sourceHandle?: string | null; targetHandle?: string | null; data?: Record<string, unknown>; hidden?: boolean }
/** A connection between a copied machine and one that was not copied. */
export interface Outer { inside: string; outside: string; side: 'input' | 'output'; insideIndex: number; outsideIndex: number }
interface Clip { format: typeof FORMAT; design: string; save: { nodes: unknown[] }; outer: Outer[]; /** Connections left out of `outer`, as they would join both copies into one loop. */ joining: number }

const FORMAT = 'industrialist-copy', KEY = 'industrialist-planner-copy';
const GAP = 60, GRID = 10;
/** Used when the browser does not let the page store anything. */
let memory: string | null = null;
const design = () => (typeof location === 'undefined' ? '' : location.hash);
const own = (edges: readonly Edge[]) => edges.filter((e) => !e.id.startsWith('proxy-'));

/** The chosen machines. A group brings its members. */
function chosen(nodes: readonly CanvasNode[]): Set<string> {
  const groups = new Set(nodes.filter((n) => isGroupNode(n) && n.selected).map((n) => n.id));
  const picked = nodes.filter((n) => isRecipeNode(n) && (n.data.isMultiSelected || n.selected || groups.has(n.data.groupId ?? '')));
  return new Set([...groups, ...picked.map((n) => n.id)]);
}

/** Ctrl starts and ends Multi-select, which drops the selection. So it is kept until the next click. */
let kept = new Set<string>();
export function keepSelection(): void {
  const now = chosen(useFlowStore.getState().nodes);
  if (now.size) kept = now;
}
if (typeof window !== 'undefined') window.addEventListener('pointerdown', (e) => { if (!(e.target as Element | null)?.closest?.('button')) kept = new Set(); }, true);

const selection = () => {
  const { nodes, nodesMap } = useFlowStore.getState(), now = chosen(nodes);
  return now.size ? now : new Set([...kept].filter((id) => nodesMap.has(id)));
};

/**
 * Connections that a copy can share with the original. Left out are those that would let something flow from one
 * copy into the other: when the other machine is part of a loop with the chosen ones, or when the same input or
 * output is also connected inside.
 */
export function outerLinks(ids: ReadonlySet<string>, all: readonly Edge[]): { outer: Outer[]; joining: number } {
  const edges = own(all), reach = (from: 'source' | 'target', to: 'source' | 'target') => {
    const seen = new Set(ids);
    for (const id of seen) for (const e of edges) if (e[from] === id) seen.add(e[to]);
    return seen;
  };
  const after = reach('source', 'target'), before = reach('target', 'source');
  const inside = new Set(edges.filter((e) => ids.has(e.source) && ids.has(e.target)).flatMap((e) => [e.sourceHandle, e.targetHandle]));
  const outer: Outer[] = [];
  let joining = 0;
  for (const e of edges) {
    if (ids.has(e.source) === ids.has(e.target)) continue;
    const side = ids.has(e.target) ? 'input' : 'output', [near, far] = side === 'input' ? [e.targetHandle, e.sourceHandle] : [e.sourceHandle, e.targetHandle];
    const a = parseHandleId(near ?? ''), b = parseHandleId(far ?? '');
    if (!a || !b) continue;
    if (inside.has(near) || (after.has(b.nodeId) && before.has(b.nodeId))) joining++;
    else outer.push({ inside: a.nodeId, outside: b.nodeId, side, insideIndex: a.index, outsideIndex: b.index });
  }
  return { outer, joining };
}

/** Copies the chosen machines with the connections between them. Returns how many machines and groups. */
export function copy(cut = false): number {
  const { nodes, edges, runTransaction, deleteNode } = useFlowStore.getState(), ids = selection();
  if (!ids.size) return 0;
  const save = serializeCanvas(nodes.filter((n) => ids.has(n.id)), own(edges).filter((e) => ids.has(e.source) && ids.has(e.target)));
  const clip: Clip = { format: FORMAT, design: design(), save, ...outerLinks(ids, edges) };
  memory = JSON.stringify(clip);
  try { localStorage.setItem(KEY, memory); } catch { /* It still works in this tab. */ }
  if (cut) runTransaction(() => { for (const id of ids) deleteNode(id); });

  return ids.size;
}

function read(): Clip | null {
  let text = memory;
  // The newest copy may come from another tab.
  try { text = localStorage.getItem(KEY) ?? memory; } catch { /* See above. */ }
  try { const clip = JSON.parse(text ?? 'null') as Clip | null; return clip?.format === FORMAT ? clip : null; } catch { return null; }
}
export const canCopy = () => selection().size > 0;

const boxOf = (nodes: readonly CanvasNode[]) => {
  const box = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };
  for (const n of nodes) { box.left = Math.min(box.left, n.position.x); box.top = Math.min(box.top, n.position.y); box.right = Math.max(box.right, n.position.x + (n.width ?? 300)); box.bottom = Math.max(box.bottom, n.position.y + (n.height ?? 200)); }
  return box;
};

const tell = (title: string, message: string) => void useUIStore.getState().confirm({ title, message, confirmLabel: 'OK', cancelLabel: 'CLOSE', intent: 'info' });

/**
 * Pastes at the place it was copied from, or the first free place below. The copy has nothing to do with the
 * original, unless `linked`: then it also shares the machines that supply it or take what it gives.
 */
export function paste(linked = false): number {
  const clip = read();
  if (!clip) return 0;
  const { nodes, edges, setNodesAndEdges } = useFlowStore.getState();
  const version = useGlobalSettingsStore.getState().settings.gameVersion;
  let loaded: ReturnType<typeof convertGraphToGameVersion>;
  try {
    const { nodes: n, edges: e } = deserializeCanvas(clip.save);
    loaded = convertGraphToGameVersion(n, e, version);
  } catch (error) {
    tell('Paste', `This copy could not be pasted. ${error instanceof Error ? error.message : String(error)}`);
    return 0;
  }
  if (!loaded.nodes.length) { tell('Paste', `None of the copied machines exist in V${version}.`); return 0; }

  // Sizes are only known on the canvas, so the size of the original counts while it is there.
  const sized = loaded.nodes.map((n) => { const old = useFlowStore.getState().nodesMap.get(n.id); return old ? { ...n, width: old.width, height: old.height } : n; });
  const box = boxOf(sized), others = nodes.filter((n) => !n.hidden).map((n) => boxOf([n]));
  // What was cut fits back in between the others. A copy goes below all that is in its way.
  const taken = sized.some((n) => { const b = boxOf([n]); return others.some((o) => o.left < b.right && o.right > b.left && o.top < b.bottom && o.bottom > b.top); });
  let down = 0;
  for (let hit = taken; hit;) {
    hit = false;
    for (const o of others) if (o.left < box.right + GAP / 2 && o.right > box.left - GAP / 2 && o.top < box.bottom + down + GAP / 2 && o.bottom > box.top + down - GAP / 2) { down = Math.ceil((o.bottom + GAP - box.top) / GRID) * GRID; hit = true; }
  }
  // Merging moves the machines, but not the bends of their connections, by 50.
  const moved = loaded.nodes.map((n) => ({ ...n, position: { x: n.position.x - 50, y: n.position.y + down - 50 } })) as CanvasNode[];
  const bends = (points: unknown) => (Array.isArray(points) ? points.map((p: { x: number; y: number }) => ({ ...p, y: p.y + down })) : points);
  const bent = loaded.edges.map((e) => (e.data ? { ...e, data: { ...e.data, ...(e.data.controlPoints ? { controlPoints: bends(e.data.controlPoints) } : {}), ...(e.data.orthogonalTurns ? { orthogonalTurns: bends(e.data.orthogonalTurns) } : {}) } } : e));
  const before = nodes.map((n) => (n.selected || (isRecipeNode(n) && n.data.isMultiSelected) ? { ...n, selected: false, ...(isRecipeNode(n) ? { data: { ...n.data, isMultiSelected: false } } : {}) } : n)) as CanvasNode[];
  const merged = mergeSaveIntoCanvas(moved, bent, before, edges);
  const all = merged.nodes.map((n, i) => (i >= before.length && isRecipeNode(n) && !n.data.groupId ? { ...n, selected: true, data: { ...n.data, isMultiSelected: true } } : n)) as CanvasNode[];
  const added = all.slice(before.length), nextEdges = [...merged.edges];

  let missing = 0;
  if (linked) {
    const ids = new Map(loaded.nodes.map((n, i) => [n.id, added[i]!.id])), here = clip.design === design(), present = new Set(nodes.map((n) => n.id));
    for (const o of clip.outer) {
      const id = ids.get(o.inside);
      if (!id) continue;
      const [from, out, to, into] = o.side === 'input' ? [o.outside, o.outsideIndex, id, o.insideIndex] : [id, o.insideIndex, o.outside, o.outsideIndex];
      const edge = { id: nextEdgeId(), source: from, target: to, sourceHandle: buildHandleId(from, 'output', out), targetHandle: buildHandleId(to, 'input', into) };
      if (here && present.has(o.outside) && isAppConnectionValid(edge, { nodes: all, edges: nextEdges })) nextEdges.push(edge as (typeof nextEdges)[number]);
      else missing++;
    }
  }
  setNodesAndEdges(all, nextEdges);
  kept = new Set(added.map((n) => n.id));

  const canvas = getCanvasAdapter(), view = canvas?.getViewState?.();
  if (canvas && view) canvas.centerOnGraphPoint({ x: (box.left + box.right) / 2, y: (box.top + box.bottom) / 2 + down }, view.zoom);

  const notes: string[] = [];
  if (losesGraphData(loaded)) notes.push(`Not everything exists in V${version}. Left out:\n${describeGraphLosses(loaded)}`);
  const times = (n: number) => `${n} connection${n === 1 ? '' : 's'}`;
  if (linked && clip.joining) notes.push(`${times(clip.joining)} not made, because ${clip.joining === 1 ? 'it' : 'they'} would join the copy and the original into one loop. Copy the whole loop to get a separate one.`);
  if (missing) notes.push(`${times(missing)} to machines that were not copied could not be made here.`);
  if (notes.length) tell('Paste', notes.join('\n\n'));
  return added.length;
}

/** Ctrl or Cmd with C, X or V. Returns whether the key was used. */
export function clipboardKey(event: KeyboardEvent): boolean {
  const key = event.key.toLowerCase();
  if (!'cxv'.includes(key) || key.length !== 1 || event.altKey || (event.shiftKey && key !== 'v')) return false;
  // Text that is marked on the page is copied as usual.
  if (key !== 'v' && window.getSelection()?.toString()) return false;
  event.preventDefault();
  if (event.repeat) return true;
  if (key === 'v') paste(event.shiftKey); else copy(key === 'x');
  return true;
}
