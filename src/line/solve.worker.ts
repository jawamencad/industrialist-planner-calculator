import { ready, solve } from './engine';
import type { SolveReply, SolveRequest } from './model';

self.onmessage = async ({ data }: MessageEvent<SolveRequest>) => {
  let reply: SolveReply;
  try { await ready(); reply = { id: data.id, solved: solve(data.line, data.version) }; } catch (e) { reply = { id: data.id, error: e instanceof Error ? e.message : String(e) }; }
  self.postMessage(reply);
};
