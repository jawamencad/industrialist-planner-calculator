import { applyEdits, buildCatalog, loadGameData, type Catalog, type GameVersion } from '../data/catalog';
import type { PartEdits } from '../data/designs';
import { analyse, type Analysis } from '../engine/checker';
import type { Layout } from '../engine/types';

export interface CheckRequest { id: number; version: GameVersion; edits: PartEdits; layout: Layout }
export interface CheckReply { id: number; analysis?: Analysis; error?: string }

const catalogs = new Map<GameVersion, Promise<Catalog>>();
const catalogOf = (v: GameVersion) => {
  let c = catalogs.get(v);
  if (!c) catalogs.set(v, (c = loadGameData(v).then(buildCatalog)));
  return c;
};

self.onmessage = async ({ data }: MessageEvent<CheckRequest>) => {
  let reply: CheckReply;
  try {
    reply = { id: data.id, analysis: analyse(data.layout, applyEdits(await catalogOf(data.version), data.edits)) };
  } catch (e) {
    reply = { id: data.id, error: e instanceof Error ? e.message : String(e) };
  }
  self.postMessage(reply);
};
