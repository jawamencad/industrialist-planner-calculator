import { useRef, useState } from 'react';
import { PIPE_STYLES, type PipeStyle } from '../engine/edit';
import { useLine } from '../state/line';
import { usePlanner } from '../state/store';
import { DesignsDialog } from './DesignsDialog';
import { Help } from './Help';
import { Info } from './Info';
import { Visits } from './Visits';

/** Choices for the current tool. They sit on top of the grid, so the grid never moves. */
export function ToolOptions() {
  const s = usePlanner();
  if (s.tool !== 'pipe' && s.tool !== 'wire') return null;
  return (
    <div className="tool-options">
      {s.tool === 'pipe' && (
        <select aria-label="Pipe type" value={s.pipeStyle} onChange={(e) => { usePlanner.setState({ pipeStyle: e.target.value as PipeStyle }); e.currentTarget.blur(); }}>
          {Object.entries(PIPE_STYLES).map(([id, p]) => <option key={id} value={id}>{p.label}</option>)}
        </select>
      )}
      {s.tool === 'wire' && (
        <label>Pole node
          <select value={s.wireNode} onChange={(e) => { usePlanner.setState({ wireNode: Number(e.target.value) }); e.currentTarget.blur(); }}>
            <option value={0}>All matching</option>{[1, 2, 3, 4, 5, 6, 7, 8].map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
        </label>
      )}
    </div>
  );
}

export function Toolbar() {
  const s = usePlanner(), listing = useLine((l) => l.listing);
  const [dialog, setDialog] = useState<'designs' | 'help' | 'info' | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const download = () => {
    const url = URL.createObjectURL(new Blob([s.exportText()], { type: 'application/json' }));
    const a = Object.assign(document.createElement('a'), { href: url, download: `${s.design.name.replace(/[^\p{L}\p{N} _-]/gu, '').trim() || 'design'}.json` });
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  };
  return (
    <header className="toolbar">
      <div className="bar">
        <input className="name" aria-label="Design name" key={s.design.id + s.design.name} defaultValue={s.design.name} maxLength={200} onBlur={(e) => { if (e.target.value !== s.design.name) s.rename(e.target.value); }} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} />
        <button onClick={() => void s.create()}>New</button>
        <button onClick={() => setDialog('designs')}>Open</button>
        <button onClick={download}>Export</button>
        <button onClick={() => file.current!.click()}>Import</button>
        <input ref={file} type="file" accept=".json,application/json" hidden aria-label="Import a design file" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void f.text().then((t) => s.importText(t, f.name)); }} />
        <span className={`saving ${s.saving}`}>{{ saved: 'Saved', pending: 'Saving...', failed: 'Not saved' }[s.saving]}</span>
        <span className="space" />
        <div className="tools" role="group" aria-label="View">
          {([['calculator', 'Calculator'], ['planner', <>Planner <small className="experimental">{'\u26A0\uFE0E'} EXPERIMENTAL</small></>]] as const).map(([id, label]) => <button key={id} aria-pressed={s.view === id} onClick={(e) => { usePlanner.setState({ view: id }); e.currentTarget.blur(); }}>{label}</button>)}
        </div>
        <span className="space" />
        {s.view === 'calculator' && <button aria-pressed={listing} onClick={(e) => { useLine.setState({ listing: !listing }); e.currentTarget.blur(); }} title="Whole machines to build, with their settings">Build list</button>}
        <Visits />
        <button onClick={() => setDialog('help')}>Help</button>
        <button onClick={() => setDialog('info')}>Info</button>
      </div>
      {dialog === 'designs' && <DesignsDialog onClose={() => setDialog(null)} />}
      {dialog === 'info' && <Info onClose={() => setDialog(null)} />}
      {dialog === 'help' && <Help onClose={() => setDialog(null)} />}
    </header>
  );
}
