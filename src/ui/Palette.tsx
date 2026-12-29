import { Boxes } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { GameVersion } from '../data/catalog';
import type { PartDef } from '../engine/types';
import { switchVersion } from '../state/line';
import { usePlanner } from '../state/store';
import { money, plural } from './labels';
import { Switch } from './Switch';

const TABS = [['machine', 'Machines'], ['pipe', 'Pipes'], ['power', 'Power'], ['block', 'Blocks']] as const;
type Tab = (typeof TABS)[number][0];
/** Saved arrangements, to place again and again. */
function Blocks() {
  const blocks = usePlanner((s) => s.blocks), { pickBlock, deleteBlock, saveBlock } = usePlanner.getState(), chosen = usePlanner((s) => s.selection.size);
  const [name, setName] = useState('');
  return (
    <div className="list">
      <form className="row" onSubmit={(e) => { e.preventDefault(); void saveBlock(name); setName(''); }}>
        <input placeholder="Name" aria-label="Name of the block" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />
        <button disabled={!chosen}>Save selection</button>
      </form>
      <p className="muted">Select an arrangement with Shift + drag and save it here. Then click it to place it as often as you like, in any design.</p>
      {blocks.map((b) => (
        <div key={b.id} className="block">
          <button className="part" onClick={(e) => { pickBlock(b.id); e.currentTarget.blur(); }}><span>{b.name}</span><small>{plural(b.clip.parts.length, 'part')}</small></button>
          <button onClick={() => { if (confirm(`Delete the block "${b.name}"? What you already placed stays.`)) void deleteBlock(b.id); }} aria-label={`Delete ${b.name}`}>✕</button>
        </div>
      ))}
    </div>
  );
}

const tabOf = (p: PartDef): Tab => (p.kind === 'machine' ? 'machine' : p.kind === 'pipe' ? 'pipe' : 'power');

export function Palette() {
  const catalog = usePlanner((s) => s.catalog), pick = usePlanner((s) => s.pickPart);
  const placing = usePlanner((s) => (s.placing?.parts.length === 1 ? s.placing.parts[0]!.partId : null));
  const version = usePlanner((s) => s.design.version);
  const [tab, setTab] = useState<Tab>('machine');
  const [text, setText] = useState('');
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  const groups = useMemo(() => {
    const all = [...catalog.values()].sort((a, b) => (a.kind === 'machine' ? a.name.localeCompare(b.name, 'en', { numeric: true }) : 0));
    const out = new Map<string, PartDef[]>();
    for (const p of all) {
      const group = p.kind === 'machine' ? p.category || 'Other' : p.kind === 'pipe' ? `Tier ${p.tier}` : p.kind === 'pole' ? 'Poles' : 'Batteries';
      // Searching looks through everything, whatever tab is open.
      if (words.length ? !words.every((w) => `${p.name} ${group}`.toLowerCase().includes(w)) : tabOf(p) !== tab) continue;
      const list = out.get(group);
      if (list) list.push(p); else out.set(group, [p]);
    }
    return [...out].sort(([a], [b]) => a.localeCompare(b));
  }, [catalog, tab, words.join(' ')]);
  return (
    <aside className="palette" aria-label="Parts">
      <Switch<GameVersion> label="Game version" options={[['1.0', 'V1.0'], ['1.1', 'V1.1']]} value={version} onChange={(v) => void switchVersion(v)} />
      <h2 className="heading"><Boxes size={14} />Parts</h2>
      <input type="search" placeholder="Search all parts" aria-label="Search all parts" value={text} onChange={(e) => setText(e.target.value)} />
      {!words.length && (
        <div className="tabs" role="tablist">
          {TABS.map(([id, label]) => <button key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)}>{label}</button>)}
        </div>
      )}
      {tab === 'block' && !words.length ? <Blocks /> : <div className="list">
        {groups.map(([group, parts]) => (
          <section key={group}>
            <h3>{group}</h3>
            {parts.map((p) => (
              <button key={p.id} className={p.id === placing ? 'part active' : 'part'} onClick={(e) => { pick(p.id); e.currentTarget.blur(); }}
                title={`${p.name}\n${p.size.x} x ${p.size.y} tiles, ${money(p.cost)}${p.restricted ? `\n${p.restricted}` : ''}`}>
                <span>{p.name}</span>
                <small>{p.dataStatus === 'incomplete' && <b title="Connections not mapped">!</b>}{p.size.x}x{p.size.y}</small>
              </button>
            ))}
          </section>
        ))}
        {!groups.length && <p className="muted">Nothing found.</p>}
      </div>}
    </aside>
  );
}
