import type { PartDef, ProductPort } from '../engine/types';
import type { GameData, Recipe } from './catalog';

export interface Expected { products: string[]; /** Per second for one machine at full speed, when it is one known product. */ rate: number | null; more: number }

/** What belongs at an end of a machine. With a recipe that is exact, without one it is anything its recipes use there. */
export function expectedAt(def: PartDef, port: ProductPort, data: GameData, recipeId?: string): Expected {
  const names = new Map(data.products.map((p) => [p.id, p])), own = data.recipes.filter((r) => r.machine_id === def.id), one = recipeId ? own.filter((r) => r.id === recipeId) : [];
  const found = new Map<string, number | null>();
  const add = (r: Recipe, exact: boolean) => {
    for (const i of port.direction === 'output' ? r.outputs : r.inputs) {
      const p = names.get(i.product_id);
      if (i.port_ids?.length ? !i.port_ids.includes(port.id) : p?.type !== port.product_type) continue;
      const rate = exact && !r.special && typeof i.quantity === 'number' && r.cycle_time > 0 ? i.quantity / r.cycle_time : null;
      if (p && !found.has(p.name)) found.set(p.name, rate);
    }
  };
  for (const r of one.length ? one : own) add(r, one.length > 0);
  const products = [...found.keys()];
  return { products: products.slice(0, 4), rate: products.length === 1 ? found.get(products[0]!)! : null, more: Math.max(0, products.length - 4) };
}
