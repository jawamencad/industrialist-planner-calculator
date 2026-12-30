import { innerBox } from '../engine/border';
import { partBox } from '../engine/edit';
import { RULES } from '../engine/rules';
import type { Layout, PartDef, PlacedPart } from '../engine/types';

export type Goal = 'area' | 'balance' | 'tidy' | 'models' | 'cost';
/** Which machines should stand together: equal ones, or those with the same job in the line. */
export type Together = 'off' | 'machine' | 'job';
export interface Score {
  width: number; height: number; area: number; models: number; cost: number;
  /** Tiles that pipes cover. */
  pipes: number;
  /** How hard the pipes are to follow: their length, with extra for corners, splits and crossings. */
  tidy: number;
  /** Space and tidy pipes together. */
  balance: number;
  /** Machines that stand apart from the others of their group. Always 0 when groups do not matter. */
  stray: number;
}

/** Machines of a group are together when at most this many tiles lie between them, enough for the pipes of two rows. */
const NEAR = 8;

/** The group of a machine, or null for parts that have none. Drills that the game keeps apart have none either. */
export const groupOf = (p: PlacedPart, catalog: ReadonlyMap<string, PartDef>, together: Together): string | null => {
  const def = catalog.get(p.partId);
  return together === 'off' || def?.kind !== 'machine' || def.spacing !== undefined || def.farm ? null : together === 'job' ? (p.step ?? p.partId) : p.partId;
};

function strayOf(parts: PlacedPart[], catalog: ReadonlyMap<string, PartDef>, together: Together): number {
  const groups = new Map<string, PlacedPart[]>();
  for (const p of parts) { const k = groupOf(p, catalog, together); if (k !== null) { const g = groups.get(k); if (g) g.push(p); else groups.set(k, [p]); } }
  let stray = 0;
  for (const list of groups.values()) {
    if (list.length < 2) continue;
    const boxes = list.map((p) => partBox(p, catalog)), left = new Set(boxes.keys());
    let most = 0;
    while (left.size) {
      const todo = [left.values().next().value!];
      left.delete(todo[0]!);
      let n = 0;
      while (todo.length) {
        const a = boxes[todo.pop()!]!;
        n++;
        for (const j of left) { const b = boxes[j]!; if (a.x - b.x - b.width <= NEAR && b.x - a.x - a.width <= NEAR && a.y - b.y - b.height <= NEAR && b.y - a.y - a.height <= NEAR) { left.delete(j); todo.push(j); } }
      }
      most = Math.max(most, n);
    }
    stray += list.length - most;
  }
  return stray;
}

/** What a layout takes. Area is the smallest rectangle around it, without what sticks out past the border. */
export function scoreOf(layout: Pick<Layout, 'parts' | 'connections' | 'wires'>, catalog: ReadonlyMap<string, PartDef>, together: Together = 'off'): Score {
  const box = innerBox(layout.parts, catalog);
  let cost = 0, pipes = 0, knots = 0;
  for (const p of layout.parts) {
    const def = catalog.get(p.partId), c = def?.cost ?? 0;
    if (Number.isFinite(c)) cost += c;
    if (def?.kind !== 'pipe') continue;
    pipes += def.size.x * def.size.y;
    knots += /_intersection$/.test(p.partId) ? 4 : /_(turn|junction|section)$/.test(p.partId) ? 2 : 0;
  }
  const area = box ? box.width * box.height : 0;
  return {
    width: box?.width ?? 0, height: box?.height ?? 0, area, cost, pipes, tidy: pipes + knots, balance: area + 2 * (pipes + knots), stray: together === 'off' ? 0 : strayOf(layout.parts, catalog, together),
    models: layout.parts.length * RULES.modelsPerPart.value + layout.connections.length * RULES.modelsPerConnection.value + layout.wires.length * RULES.modelsPerWire.value,
  };
}

const ORDER: Record<Goal, (keyof Score)[]> = {
  area: ['stray', 'area', 'tidy', 'models', 'cost'], balance: ['stray', 'balance', 'area', 'models'], tidy: ['stray', 'tidy', 'area', 'models'],
  models: ['stray', 'models', 'area', 'cost'], cost: ['stray', 'cost', 'area', 'models'],
};
/** Whether `a` beats `b`. Groups come first, then the goal. When both are equal there, the others decide. */
export function isBetter(a: Score, b: Score, goal: Goal): boolean {
  for (const k of ORDER[goal]) if (a[k] !== b[k]) return a[k] < b[k];
  return false;
}
