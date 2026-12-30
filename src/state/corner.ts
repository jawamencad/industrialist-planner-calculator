import { create } from 'zustand';
import { CORNERS, type Corner } from '../engine/guide';

/** Where the build guide starts. Null: where a production line begins. It belongs to this browser, not to the design. */
const KEY = 'industrialist-planner-corner';
const saved = (): Corner | null => { try { return CORNERS.find((c) => c === localStorage.getItem(KEY)) ?? null; } catch { return null; } };
export const useCorner = create<{ corner: Corner | null }>(() => ({ corner: saved() }));
export function setCorner(corner: Corner | null) {
  useCorner.setState({ corner });
  try { localStorage.setItem(KEY, corner ?? ''); } catch { /* Then it lasts until the page closes. */ }
}
