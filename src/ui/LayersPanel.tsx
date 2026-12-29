import { Layers as Icon } from 'lucide-react';
import { setLayers, useLayers } from '../state/layers';
import { Panel } from './Panel';
import { Switch } from './Switch';

/** Hides parts of the picture, so that the rest is easier to see. */
export function LayersPanel() {
  const { wires, pipes, machines } = useLayers(), some = [wires, pipes, machines].includes('hide');
  return (
    <Panel title="Layers" Icon={Icon}>
      <div className="layers">
        <Switch label="Wires" options={[['show', 'Show'], ['hide', 'Hide']]} value={wires} onChange={(v) => setLayers({ wires: v })} />
        <Switch label="Pipes" options={[['show', 'Show'], ['hide', 'Hide']]} value={pipes} onChange={(v) => setLayers({ pipes: v })} />
        <Switch label="Machines" title="Poles belong to the machines" options={[['show', 'Show'], ['faded', 'Faded'], ['hide', 'Hide']]} value={machines} onChange={(v) => setLayers({ machines: v })} />
      </div>
      {some && <p className="muted">Hidden parts are still in the layout, and cannot be clicked.</p>}
    </Panel>
  );
}
