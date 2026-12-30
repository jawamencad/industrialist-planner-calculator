import type { DataStatus, PartDef, Point, Port, Rect } from '../engine/types';
import { CONFIRMED, FARM, PORTS, SOFT_EDGES, SPACING } from './confirmed';
import solidCores from './generated/solid-cores.json';
import type { PartEdits } from './designs';
import { PARTS } from './parts';

export type GameVersion = '1.0' | '1.1';

export interface MachineData {
  id: string;
  name: string;
  cost: number | 'infinity';
  tier: number;
  size: { x: number; y: number };
  category: string;
  subcategory: string;
  limited: boolean;
  ports: Port[];
  dataStatus: DataStatus;
  unconfirmed?: string[];
  footprint?: Rect[];
  extraFootprint?: Rect[];
  notes?: string;
  modular?: boolean;
}

export interface Product {
  id: string;
  name: string;
  type: 'Item' | 'Fluid';
  sell_price: number | 'infinity';
}

export interface RecipeItem {
  product_id: string;
  quantity: number | string;
  temperature?: number;
  port_ids?: string[];
}

export interface Recipe {
  id: string;
  name: string;
  machine_id: string;
  cycle_time: number;
  power_use: number;
  power_type: string;
  pollution: number;
  inputs: RecipeItem[];
  outputs: RecipeItem[];
  /** Calculated from settings. Only its default form is stored. */
  special?: boolean;
}

export interface GameData {
  version: GameVersion;
  machines: MachineData[];
  products: Product[];
  recipes: Recipe[];
}

export type Catalog = ReadonlyMap<string, PartDef>;

/** Loaded on demand, because each version is several hundred kilobytes. */
export async function loadGameData(version: GameVersion): Promise<GameData> {
  const file = version === '1.0' ? await import('./generated/v1.0.json') : await import('./generated/v1.1.json');
  return file.default as unknown as GameData;
}

function coreOf(id: string, size: Point): Point[] | null {
  const soft = SOFT_EDGES[id];
  if (soft) return Array.from({ length: size.x * size.y }, (_, i) => ({ x: i % size.x, y: Math.floor(i / size.x) })).filter((t) => t.y >= soft[0] && t.x < size.x - soft[1] && t.y < size.y - soft[2] && t.x >= soft[3]);
  const rows = (solidCores as unknown as Record<string, [y: number, first: number, last: number][]>)[id];
  if (!rows) return null;
  return rows.flatMap(([y, first, last]) => Array.from({ length: last - first + 1 }, (_, i) => ({ x: first + i, y })));
}

/** Inputs that every recipe of a machine treats alike, so that one can stand in for another. */
function twinsOf(m: MachineData, recipes: Recipe[]): string[][] {
  const uses = new Map<string, string>();
  for (const r of recipes) if (r.machine_id === m.id) r.inputs.forEach((i, n) => i.port_ids?.forEach((p) => uses.set(p, `${uses.get(p) ?? ''}|${r.id}/${n}`)));
  const alike = new Map<string, string[]>();
  for (const p of m.ports) if (p.type === 'product' && p.direction === 'input' && uses.has(p.id)) { const k = `${uses.get(p.id)} ${p.product_type} ${p.width}`, l = alike.get(k); if (l) l.push(p.id); else alike.set(k, [p.id]); }
  return [...alike.values()].filter((l) => l.length > 1);
}

/** Every placeable part of a game version. */
export function buildCatalog(data: GameData): Catalog {
  const catalog = new Map<string, PartDef>();
  for (const m of data.machines) {
    const known = CONFIRMED[m.id], twins = twinsOf(m, data.recipes);
    catalog.set(m.id, {
      id: m.id, name: m.name, kind: 'machine', tier: m.tier, cost: m.cost === 'infinity' ? Infinity : m.cost, size: m.size, ports: PORTS[m.id] ? m.ports.map((p) => ({ ...p, ...PORTS[m.id]![p.id] })) : m.ports,
      category: m.category, dataStatus: known?.status ?? m.dataStatus, solidCore: coreOf(m.id, m.size),
      ...(twins.length ? { twins } : {}), ...FARM[m.id],
      ...(m.unconfirmed && !known?.status ? { unconfirmed: m.unconfirmed } : {}),
      ...(known ? { note: known.note } : {}),
      ...(SPACING[m.id] !== undefined ? { spacing: SPACING[m.id]! } : {}),
      ...(m.footprint ? { footprint: m.footprint } : {}),
      ...(m.extraFootprint ? { extraFootprint: m.extraFootprint } : {}),
    });
  }
  for (const part of PARTS) catalog.set(part.id, { ...part, solidCore: coreOf(part.id, part.size) });
  return catalog;
}

/** The catalog with the user's changes from the port editor. */
export function applyEdits(catalog: Catalog, edits: PartEdits): Catalog {
  const result = new Map(catalog);
  for (const [id, edit] of Object.entries(edits)) {
    const def = result.get(id);
    if (!def) continue;
    const { unconfirmed: _u, note: _n, ...rest } = def;
    result.set(id, { ...rest, ...edit });
  }
  return result;
}
