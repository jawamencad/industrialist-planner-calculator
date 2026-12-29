import { useEffect, useState } from 'react';
import { deleteDesign, listDesigns } from '../state/db';
import { flushSave, usePlanner } from '../state/store';
import { Dialog } from './Dialog';
import { plural } from './labels';

type Entry = Awaited<ReturnType<typeof listDesigns>>[number];

export function DesignsDialog({ onClose }: { onClose: () => void }) {
  const [list, setList] = useState<Entry[] | null>(null);
  const [asking, setAsking] = useState<string | null>(null);
  const current = usePlanner((s) => s.design.id);
  const { openStored, notify } = usePlanner.getState();
  const load = () => flushSave().then(listDesigns).then(setList, (e: Error) => { setList([]); notify(`Your designs could not be read. ${e.message}`, true); });
  useEffect(() => { void load(); }, []);
  return (
    <Dialog title="Designs" onClose={onClose}>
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
