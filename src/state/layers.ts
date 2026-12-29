import { create } from 'zustand';

/** What the grid shows. This only changes the view, never the layout. */
export interface Layers { wires: 'show' | 'hide'; pipes: 'show' | 'hide'; machines: 'show' | 'faded' | 'hide' }

const KEY = 'planner-layers', all: Layers = { wires: 'show', pipes: 'show', machines: 'show' };
const read = (): Layers => {
  try {
    const l = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Layers>;
    return { wires: l.wires === 'hide' ? 'hide' : 'show', pipes: l.pipes === 'hide' ? 'hide' : 'show', machines: l.machines === 'hide' || l.machines === 'faded' ? l.machines : 'show' };
  } catch { return all; }
};

export const useLayers = create<Layers>()(read);
export function setLayers(change: Partial<Layers>) {
  useLayers.setState(change);
  try { localStorage.setItem(KEY, JSON.stringify(useLayers.getState())); } catch { /* Then it lasts until the page closes. */ }
}
