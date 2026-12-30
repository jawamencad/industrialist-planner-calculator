import { useEffect, useState } from 'react';
import { newDesign } from '../data/designs';
import { emptyLine } from '../line/model';
import { lineOf, SETUPS, type Setup } from '../plants/setups';
import { deleteDesign, listDesigns } from '../state/db';
import { flushSave, usePlanner } from '../state/store';
import { Dialog } from './Dialog';
import { plural } from './labels';

type Entry = Awaited<ReturnType<typeof listDesigns>>[number];

export function DesignsDialog({ onClose }: { onClose: () => void }) {
  const [list, setList] = useState<Entry[] | null>(null);
  const [asking, setAsking] = useState<string | null>(null);
  const current = usePlanner((s) => s.design.id);
  const { openStored, openDesign, notify } = usePlanner.getState();
  const begin = async (s: Setup) => {
    await openDesign({ ...newDesign(s.version, s.name), line: { ...emptyLine(), ...lineOf(s) } });
    notify(`${s.name} is open as a new design. In the planner, Generate builds it and Optimize makes it compact.`);
    onClose();
  };
  const load = () => flushSave().then(listDesigns).then(setList, (e: Error) => { setList([]); notify(`Your designs could not be read. ${e.message}`, true); });
  useEffect(() => { void load(); }, []);
  return (
    <Dialog title="Designs" onClose={onClose}>
      <h3>Ready power plants</h3>
      <ul className="designs">
        {SETUPS.map((s) => <li key={s.id}><span><b>{s.name}</b><small>V{s.version}. {s.summary}</small></span><button onClick={() => void begin(s)}>Use</button></li>)}
      </ul>
      <h3>Your designs</h3>
      <p className="muted">Designs are kept in this browser. Export one to keep a copy as a file.</p>
      {list && !list.length && <p>No saved designs yet. A design is saved from its first change.</p>}
      <ul className="designs">
        {list?.map((d) => (
          <li key={d.id}>
            <span><b>{d.name}</b><small>V{d.version}, {plural(d.steps, 'step')}, {plural(d.parts, 'placed part')}, {new Date(d.savedAt).toLocaleString()}</small></span>
            {d.id === current ? <span className="muted">Open now</span> : asking === d.id
              ? <><button className="danger" onClick={() => void deleteDesign(d.id).then(load)}>Delete for good</button><button onClick={() => setAsking(null)}>Keep</button></>
              : <><button onClick={() => void openStored(d.id).then(onClose)}>Open</button><button onClick={() => setAsking(d.id)}>Delete</button></>}
          </li>
        ))}
      </ul>
    </Dialog>
  );
}
