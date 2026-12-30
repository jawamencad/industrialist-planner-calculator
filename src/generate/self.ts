import { over } from '../engine/checker';
import { endDistance, placedEnds } from '../engine/geometry';
import { RULES } from '../engine/rules';
import type { Connection, Layout, LayoutSettings, PartDef } from '../engine/types';
import { readLayout, type NetEnd, type Netlist, type NetPlan } from './netlist';
import { relink } from './repair';

type Catalog = ReadonlyMap<string, PartDef>;

/** What a machine gives and takes back itself, in the same amount. Ends of one machine connect at any distance, so that needs no pipe. */
function loops(list: Netlist, catalog: Catalog, settings: LayoutSettings): { net: NetPlan; from: NetEnd; to: NetEnd }[] {
  if (settings.quantum === 'off') return [];
  const parts = new Map(list.clusters.flatMap((c) => c.parts.map((p) => [p.id, p] as const))), out: { net: NetPlan; from: NetEnd; to: NetEnd }[] = [];
  for (const net of list.nets) {
    const free = new Set(net.ends);
    for (const from of net.ends) {
      const part = from.way === 'in' && from.ref ? parts.get(from.ref.part) : undefined, def = part && catalog.get(part.partId);
      if (!part || def?.kind !== 'machine') continue;
      const ends = placedEnds(part, def), at = (e: NetEnd) => ends.find((x) => x.port.id === e.ref!.port)!;
      const to = [...free].find((e) => e.way === 'out' && e.ref?.part === part.id && (net.ends.length === 2 || (net.known && Math.abs(e.amount - from.amount) <= 1e-6 * Math.max(1, e.amount)))
        // Longer ones need Extreme quantum piping.
        && (settings.quantum === 'extreme' || !over(endDistance(at(from), at(e)), RULES.simpleQuantumDistance.value)));
      if (to) { free.delete(from); free.delete(to); out.push({ net, from, to }); }
    }
  }
  return out;
}

const linkOf = (id: string, { net, from, to }: { net: NetPlan; from: NetEnd; to: NetEnd }): Connection => ({ id, from: from.ref!, to: to.ref!, ...(net.product ? { productId: net.product } : {}), ...(net.known ? { flow: from.amount } : {}) });

/** The same machines and pipes, with every machine that feeds itself connected directly. */
export function joinSelf(list: Netlist, catalog: Catalog, settings: LayoutSettings): Netlist {
  const found = loops(list, catalog, settings);
  if (!found.length) return list;
  const gone = new Set(found.flatMap((l) => [l.from, l.to])), names = new Set(list.kept.connections.map((c) => c.id));
  let n = 0;
  const id = () => { while (names.has(`self${++n}`)); return `self${n}`; };
  const nets = list.nets.map((net) => (net.ends.some((e) => gone.has(e)) ? { ...net, ends: net.ends.filter((e) => !gone.has(e)) } : net)).filter((net) => net.ends.length);
  return { ...list, nets, kept: { ...list.kept, connections: [...list.kept.connections, ...found.map((l) => linkOf(id(), l))] } };
}

/** Pipes of a finished layout that only lead from machines back to themselves, and the connections that replace them. */
export function selfPipes(layout: Layout, catalog: Catalog): Connection[][] {
  if (layout.settings.quantum === 'off') return [];
  const list = readLayout(layout, catalog), found = loops(list, catalog, layout.settings), piped = new Set(layout.connections.filter((c) => c.from.part !== c.to.part).map((c) => `${c.from.part}|${c.from.port}`));
  return list.nets.flatMap((net) => { const own = found.filter((l) => l.net === net); return own.length && own.length * 2 === net.ends.length && own.every((l) => piped.has(l.from.key)) ? [own.map((l) => linkOf('', l))] : []; });
}

/** Takes those pipes out and connects the machines directly. Nothing else changes, except that pipes they crossed go straight on. */
export function connectSelf(layout: Layout, catalog: Catalog, id: (prefix: string) => string): { layout: Layout; count: number } {
  const links = selfPipes(layout, catalog).flat().map((c) => ({ ...c, id: id('c') }));
  return links.length ? { layout: relink(layout, links, catalog, id), count: links.length } : { layout, count: 0 };
}
