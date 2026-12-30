import type { Box } from './edit';

/** Machines that are placed in one step. */
export interface Group { box: Box; /** Parts of a farm that no pipe leads to come after the rest of their farm. */ farm?: string }
/** A pipe with everything it joins. */
export interface Line { box: Box; from: readonly number[]; to: readonly number[] }
export type Stop = { group: number } | { line: number };

/** Tiles between two boxes, and 0 when they touch. */
export const gap = (a: Box, b: Box) => Math.max(0, b.x - (a.x + a.width), a.x - (b.x + b.width), b.y - (a.y + a.height), a.y - (b.y + b.height));
const apart = (a: Box, b: Box) => Math.abs(a.x + a.width / 2 - b.x - b.width / 2) + Math.abs(a.y + a.height / 2 - b.y - b.height / 2);

/** Up to this many tiles away, the next machines are easy to find. Beyond it, the pipe is built first and leads there. */
export const NEAR = 10;

/**
 * The order in which to build, so that each step is next to something that is already there: machines,
 * the machines nearby that they feed, and a pipe as soon as all of its machines stand.
 * It starts where a line begins, or with `start` at the machines for which that is lowest.
 */
export function inOrder(groups: readonly Group[], lines: readonly Line[], start?: (box: Box) => number): Stop[] {
  const out: Stop[] = [], here = new Set<number>(), laid = new Set<number>(), standing: Box[] = [];
  let last: Box | null = null;
  const of = groups.map((): number[] => []), fed = new Set<number>();
  lines.forEach((l, i) => { for (const g of new Set([...l.from, ...l.to])) of[g]!.push(i); for (const g of l.to) if (!l.from.includes(g)) fed.add(g); });
  const ends = lines.map((l) => [...new Set([...l.from, ...l.to])]);
  const add = (stop: Stop, box: Box) => { out.push(stop); standing.push(box); last = box; };
  const lay = (i: number) => { laid.add(i); add({ line: i }, lines[i]!.box); };
  const place = (i: number) => { here.add(i); add({ group: i }, groups[i]!.box); };
  const far = (g: number) => standing.reduce((n, b) => Math.min(n, gap(b, groups[g]!.box)), Infinity);
  const least = (l: readonly number[], cost: (i: number) => number) => { let best = -1, low = Infinity; for (const i of l) { const c = cost(i); if (c < low) { low = c; best = i; } } return best; };
  while (here.size < groups.length) {
    // Pipes whose machines all stand.
    for (;;) {
      const ready = least(lines.map((_, i) => i).filter((i) => !laid.has(i) && ends[i]!.length > 0 && ends[i]!.every((g) => here.has(g))), (i) => (last ? apart(last, lines[i]!.box) : 0));
      if (ready < 0) break;
      lay(ready);
    }
    const open = groups.map((_, i) => i).filter((i) => !here.has(i));
    const farm = open.filter((g) => groups[g]!.farm && !of[g]!.length && [...here].some((h) => groups[h]!.farm === groups[g]!.farm));
    if (farm.length) { place(least(farm, far)); continue; }
    // Machines at a pipe that has begun, best where that completes it and close to the last step.
    const started = (g: number) => of[g]!.filter((i) => laid.has(i) || ends[i]!.some((h) => here.has(h)));
    const next = least(open.filter((g) => started(g).length), (g) => {
      const missing = Math.min(...started(g).map((i) => ends[i]!.filter((h) => !here.has(h)).length)), feeds = started(g).every((i) => !lines[i]!.to.includes(g));
      return far(g) + 0.25 * apart(last!, groups[g]!.box) + 4 * (missing - 1) + (feeds ? 6 : 0);
    });
    if (next >= 0) {
      const lead = far(next) > NEAR ? least(started(next).filter((i) => !laid.has(i)), (i) => gap(lines[i]!.box, groups[next]!.box) + ends[i]!.length) : -1;
      if (lead >= 0) lay(lead);
      place(next);
      continue;
    }
    // A new start: where a line begins, next to what stands, or else in the top left corner.
    if (start && !standing.length) { place(least(open, (g) => start(groups[g]!.box))); continue; }
    const first = open.filter((g) => !fed.has(g) && of[g]!.length);
    place(least(first.length ? first : open, (g) => (standing.length ? far(g) : groups[g]!.box.x + groups[g]!.box.y)));
  }
  for (let rest = lines.map((_, i) => i).filter((i) => !laid.has(i)); rest.length; rest = rest.filter((i) => !laid.has(i))) lay(least(rest, (i) => (ends[i]!.length ? 0 : 1e6) + (last ? apart(last, lines[i]!.box) : lines[i]!.box.x)));
  return out;
}
