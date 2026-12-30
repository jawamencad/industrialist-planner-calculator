import type { ReactNode } from 'react';
import changelog from '../../CHANGELOG.md?raw';
import { BUILT, VERSION } from '../version';
import { Dialog } from './Dialog';
import { pacific, readNotes, type Item } from './notes';

/** Text with **bold** parts. */
const rich = (text: string): ReactNode[] => text.split('**').map((t, i) => (i % 2 ? <b key={i}>{t}</b> : t));
const List = ({ items }: { items: Item[] }) => <ul>{items.map((x, i) => <li key={i}>{rich(x.text)}{x.items.length > 0 && <List items={x.items} />}</li>)}</ul>;
const notes = readNotes(changelog);

/** Which version this is, from when, and what is new. */
export const Info = ({ onClose }: { onClose: () => void }) => (
  <Dialog title="Info" onClose={onClose}>
    <dl className="about">
      <dt>Version</dt><dd>{VERSION}</dd>
      <dt>Last updated</dt><dd><time dateTime={BUILT}>{pacific(BUILT)}</time></dd>
    </dl>
    <h3>Changelog</h3>
    {notes.map((v, i) => (
      <details className="release" key={v.title} open={i === 0}>
        <summary>{v.title}</summary>
        {v.blocks.map((b, k) => (b.kind === 'list' ? <List key={k} items={b.items} /> : b.kind === 'heading' ? <h3 key={k}>{b.text}</h3> : <p key={k}>{rich(b.text)}</p>))}
      </details>
    ))}
  </Dialog>
);
