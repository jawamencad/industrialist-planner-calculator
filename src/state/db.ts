import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import { parseCanvas, parseEdits, parseLayout, parseLine, type Design, type PartEdits } from '../data/designs';
import type { GameVersion } from '../data/catalog';
import { newId, type Clip } from '../engine/edit';

export interface StoredDesign extends Design { savedAt: number; revision: number }

interface Schema extends DBSchema {
  designs: { key: string; value: StoredDesign };
  values: { key: string; value: unknown };
}

let opened: Promise<IDBPDatabase<Schema>> | undefined;
const db = () => (opened ??= openDB<Schema>('industrialist-planner', 1, {
  upgrade(d) { d.createObjectStore('designs', { keyPath: 'id' }); d.createObjectStore('values'); },
}).catch((e: unknown) => { opened = undefined; throw e; }));

/** Revision of each design as this tab last read or wrote it. */
const revisions = new Map<string, number>();

/**
 * Saves a design. If another tab changed it in the meantime, neither version is lost: this one is
 * saved as a copy, which is returned.
 */
export async function saveDesign(design: Design): Promise<Design> {
  const tx = (await db()).transaction(['designs', 'values'], 'readwrite');
  const store = tx.objectStore('designs');
  const stored = await store.get(design.id);
  const known = revisions.get(design.id) ?? 0;
  const target = stored && stored.revision !== known ? { ...design, id: newId('d'), name: `${design.name} (copy)` } : design;
  const revision = target === design ? known + 1 : 1;
  await store.put({ ...target, savedAt: Date.now(), revision });
  await tx.objectStore('values').put(target.id, 'last');
  await tx.done;
  revisions.set(target.id, revision);
  return target;
}

export async function loadDesign(id: string): Promise<Design | undefined> {
  const stored = await (await db()).get('designs', id);
  if (!stored) return;
  // Checked before use, so damaged data is reported and never written back.
  const design: Design = { id: stored.id, name: stored.name, version: stored.version, layout: parseLayout(stored.layout), line: parseLine(stored.line), ...parseCanvas(stored.canvas) };
  revisions.set(id, stored.revision);
  return design;
}

export async function listDesigns() {
  const all = await (await db()).getAll('designs');
  return all.map(({ id, name, version, savedAt, layout, line }) => ({ id, name, version, savedAt, parts: layout?.parts?.length ?? 0, steps: line?.steps?.length ?? 0 })).sort((a, b) => b.savedAt - a.savedAt);
}

export const deleteDesign = async (id: string) => (await db()).delete('designs', id);
export const lastDesignId = async () => (await (await db()).get('values', 'last')) as string | undefined;
/** A finished arrangement that can be placed again and again, in any design. */
export interface Block { id: string; name: string; version: GameVersion; clip: Clip }
/** Blocks that cannot be read. They are written back unchanged. */
let damaged: unknown[] = [];
export async function loadBlocks(): Promise<Block[]> {
  const all = (await (await db()).get('values', 'blocks')) ?? [];
  if (!Array.isArray(all)) throw new Error('The list is damaged.');
  damaged = [];
  return all.flatMap((b: Partial<Block> | null) => {
    try {
      if (typeof b?.id !== 'string' || typeof b.name !== 'string' || (b.version !== '1.0' && b.version !== '1.1')) throw new Error();
      const { parts, connections, wires } = parseLayout({ ...b.clip, settings: { quantum: 'off', clipping: false } });
      return [{ id: b.id, name: b.name, version: b.version, clip: { parts, connections, wires } }];
    } catch { damaged.push(b); return []; }
  });
}
export const saveBlocks = async (blocks: Block[]) => { await (await db()).put('values', [...blocks, ...damaged], 'blocks'); };
export const loadEdits = async (): Promise<PartEdits> => parseEdits((await (await db()).get('values', 'edits')) ?? {});
export const saveEdits = async (edits: PartEdits) => { await (await db()).put('values', edits, 'edits'); };
