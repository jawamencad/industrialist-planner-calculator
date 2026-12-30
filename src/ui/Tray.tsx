import { Cable, ChevronDown, ChevronUp, CircleX, Hammer, Link, Link2, LockKeyhole, Maximize, MousePointer2, Redo, RotateCw, Route, Shrink, Spline, Trash2, Undo, Paintbrush, Waypoints, Workflow, type LucideIcon } from 'lucide-react';
import { useState } from 'react';
import type { LayoutSettings } from '../engine/types';
import { cancelGenerate, generateLayout, useGenerate } from '../state/generate';
import { stopOptimize, useOptimize } from '../state/optimize';
import { usePlanner, type Tool } from '../state/store';
import { Switch } from './Switch';

const TOOLS: [Tool, string, string, LucideIcon][] = [['select', 'Select', 'V', MousePointer2], ['pipe', 'Draw pipe', 'P', Waypoints], ['connect', 'Pipe', 'C', Spline], ['wire', 'Wire', 'W', Cable], ['lock', 'Lock area', 'L', LockKeyhole]];

const TITLES: Partial<Record<Tool, string>> = { pipe: 'Places new pipe pieces', connect: 'Connects pipes with arrows, moves arrows and removes them', wire: 'Connects power nodes' };

interface ButtonProps { label: string; title: string; Icon: LucideIcon; on?: boolean; disabled?: boolean; end?: boolean; onClick: () => void }
const Button = ({ label, title, Icon, on, disabled, end, onClick }: ButtonProps) => (
  <button className={end ? 'end' : undefined} data-tour={label} title={title} disabled={disabled} aria-pressed={on} onClick={(e) => { onClick(); e.currentTarget.blur(); }}><Icon size={16} /><span>{label}</span></button>
);

/** The planner's controls, in the place and style of the calculator's. */
export function Tray() {
  const s = usePlanner(), busy = useGenerate((g) => g.busy), optimizing = useOptimize((o) => o.open), [open, setOpen] = useState(true);
  const { settings, parts } = s.design.layout, chosen = s.selection.size > 0;
  const setting = (change: Partial<LayoutSettings>) => s.change((l) => ({ ...l, settings: { ...l.settings, ...change } }));
  return (
    <div className="tray">
      <button className="tray-bar" aria-expanded={open} onClick={(e) => { setOpen(!open); e.currentTarget.blur(); }}>{open ? <ChevronDown size={12} /> : <ChevronUp size={12} />}{open ? 'Hide controls' : 'Show controls'}</button>
      {open && <div className="tray-grid" role="toolbar" aria-label="Controls">
        {busy
          ? <Button label="Cancel" title="Stop generating and keep the old layout" Icon={CircleX} on onClick={cancelGenerate} />
          : <Button label="Generate" title="Builds a layout for everything in the calculator. It replaces the current one" Icon={Workflow} onClick={generateLayout} />}
        <Button label="Optimize" title="Makes the layout smaller or tidier" Icon={Shrink} on={optimizing} onClick={() => { if (optimizing) stopOptimize(); useOptimize.setState({ open: !optimizing }); usePlanner.setState({ guide: false }); }} />
        <Button label="Build guide" title="Lists what to place and connect, step by step" Icon={Hammer} on={s.guide} end onClick={() => { if (optimizing) stopOptimize(); useOptimize.setState({ open: false }); usePlanner.setState({ guide: !s.guide }); }} />
        {TOOLS.map(([id, label, key, Icon]) => <Button key={id} label={label} title={`${TITLES[id] ?? label} (${key})`} Icon={Icon} on={s.tool === id} onClick={() => s.setTool(id)} />)}
        <Button label="Undo" title="Undo (Ctrl+Z)" Icon={Undo} disabled={!s.past.length} onClick={s.undo} />
        <Button label="Redo" title="Redo (Ctrl+Y)" Icon={Redo} disabled={!s.future.length} onClick={s.redo} />
        <Button label="Show all" title="Shows the whole layout" Icon={Maximize} disabled={!parts.length} end onClick={() => s.zoomTo()} />
        <Button label="Auto-connect" title="Connects pipe ends that face each other when you place something" Icon={Link2} on={s.autoConnect} onClick={() => usePlanner.setState({ autoConnect: !s.autoConnect })} />
        <Button label="Reroute" title="Lays pipes and wires again when you move a machine away from them" Icon={Route} on={s.reroute} onClick={() => usePlanner.setState({ reroute: !s.reroute })} />
        <Button label="Join ends" title="Connects every pair of facing pipe ends" Icon={Link} onClick={s.connectAll} />
        <Button label="Rotate" title="Turns the selection (R)" Icon={RotateCw} disabled={!chosen} onClick={() => s.rotate()} />
        <Button label="Delete" title="Deletes the selection (Delete)" Icon={Trash2} disabled={!chosen} onClick={s.remove} />
        <Button label="Paint" title="Colors pipes, to tell them apart (B)" Icon={Paintbrush} on={s.tool === 'paint'} onClick={() => s.setTool(s.tool === 'paint' ? 'select' : 'paint')} />
      </div>}
      <div className="tray-switches">
        <Switch label="Clipping" title="Lets machines overlap where the game allows it" options={[['off', 'Off'], ['on', 'On']]} value={settings.clipping ? 'on' : 'off'} onChange={(v) => setting({ clipping: v === 'on' })} />
        <Switch label="Quantum piping" title="Lets pipe ends connect at a distance. Extreme needs the free camera" options={[['off', 'Off'], ['simple', 'Simple'], ['extreme', 'Extreme']]} value={settings.quantum} onChange={(quantum) => setting({ quantum })} />
      </div>
    </div>
  );
}
