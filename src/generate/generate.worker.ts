import { applyEdits, buildCatalog, loadGameData, type GameVersion } from '../data/catalog';
import type { PartEdits } from '../data/designs';
import type { Layout } from '../engine/types';
import { ready, solve } from '../line/engine';
import type { Line } from '../line/model';
import { generate, type Options } from './generate';
import { planOf } from './plan';
import { connectSelf } from './self';

export interface GenerateRequest { version: GameVersion; line: Line; edits: PartEdits; options: Options }
export type GenerateReply = { layout: Layout } | { error: string };

self.onmessage = async ({ data: { version, line, edits, options } }: MessageEvent<GenerateRequest>) => {
  let reply: GenerateReply;
  try {
    const [data] = await Promise.all([loadGameData(version), ready()]);
    const solved = solve(line, version), catalog = applyEdits(buildCatalog(data), edits);
    let n = 0;
    // With quantum piping, a machine that feeds itself needs no pipe for that.
    const { layout } = connectSelf(generate(planOf(line, solved), catalog, options), catalog, (p) => `s${p}${(n++).toString(36)}`);
    // What is wrong in the line itself also explains gaps in the layout.
    const wrong = solved.problems.filter((p) => p.severity === 'error').map((p) => ({ message: `In the calculator: ${p.message}`, parts: [] }));
    const report = [...wrong.slice(0, 10), ...(layout.report ?? [])];
    reply = { layout: { ...layout, ...(report.length ? { report } : {}) } };
  } catch (e) { reply = { error: e instanceof Error ? e.message : String(e) }; }
  self.postMessage(reply);
};
