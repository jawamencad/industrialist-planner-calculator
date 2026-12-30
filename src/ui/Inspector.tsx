import { valveText } from '../engine/guide';
import { ArrowLeftRight, ListChecks, Sigma, TriangleAlert } from 'lucide-react';
import { useMemo } from 'react';
import type { ConnectionKind, Problem } from '../engine/checker';
import { newId, swapOutputs, swappable } from '../engine/edit';
import { RULES } from '../engine/rules';
import type { Connection, PartDef, PortRef, Wire } from '../engine/types';
import { halves, useJunctions as swapHalves } from '../generate/halves';
import { editPipe, pipesAt } from '../generate/repair';
import { connectSelf, selfPipes } from '../generate/self';
import { usePlanner } from '../state/store';
import { money, plural, power, rate, Status } from './labels';
import { LayersPanel } from './LayersPanel';
import { BORDER_PARTS, innerBox, setOut } from '../engine/border';
import { keepPaint } from '../engine/paint';
import { Panel } from './Panel';

const KIND: Record<ConnectionKind, string> = { normal: 'Normal', simple: 'Quantum, simple', extreme: 'Quantum, extreme: needs the free camera (Shift+P)' };
const portName = (def: PartDef | undefined, r: PortRef) => {
  const p = def?.ports.find((x) => x.id === r.port);
  if (!def || !p) return 'Missing';
  return p.type === 'power' ? `${def.name}, ${p.color ? `${p.color.replace('_', ' ')} node` : `${p.power_type} ${p.direction}`}` : `${def.name}, ${p.product_type === 'Item' ? 'item' : p.width > 1 ? 'large fluid' : 'fluid'} ${p.direction === 'both' ? 'end' : p.direction}`;
};

/** An optional amount. An empty field clears it. */
export function Amount({ label, unit, value, min = 0, max = Infinity, onChange }: { label: string; unit: string; value: number | undefined; min?: number | undefined; max?: number | undefined; onChange: (v: number | undefined) => void }) {
  const commit = (el: HTMLInputElement) => {
    const v = el.value.trim() === '' ? undefined : Number(el.value);
    if (v !== undefined && !(Number.isFinite(v) && v >= min && v <= max)) { el.value = value === undefined ? '' : String(value); return; }
    if (v !== value) onChange(v);
  };
  return (
    <label>{label}
      <span className="unit"><input key={value} type="number" min={min} max={Number.isFinite(max) ? max : undefined} step="any" defaultValue={value} onBlur={(e) => commit(e.target)} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} /> {unit}</span>
    </label>
  );
}

/** Every arrow at a pipe piece, with a way to take it out. */
function PipeLinks({ id }: { id: string }) {
  const layout = usePlanner((s) => s.design.layout), catalog = usePlanner((s) => s.catalog), part = layout.parts.find((p) => p.id === id), valve = /_valve_control$/.test(part?.partId ?? '');
  const links = layout.connections.filter((c) => c.from.part === id || c.to.part === id), name = (r: PortRef) => catalog.get(layout.parts.find((p) => p.id === r.part)?.partId ?? '')?.name ?? 'Missing';
  const { select, change } = usePlanner.getState();
  return <>
    <ul className="ports">{links.map((c) => {
      const out = c.from.part === id, own = out ? c.from : c.to, end = valve ? (own.port === 'in' ? 'Input from' : own.port === 'out' ? 'Output to' : 'Bypass to') : out ? 'To' : 'From';
      return <li key={c.id}><span className={`dot ${out ? 'output' : 'input'}`} /><button className="link" onClick={() => select([c.id])}>{`${end} ${name(out ? c.to : c.from)}${c.flow ? `, ${rate(c.flow, false)}` : ''}`}</button><button onClick={() => change((l) => ({ ...l, connections: l.connections.filter((x) => x.id !== c.id) }))}>Disconnect</button></li>;
    })}</ul>
    <div className="row"><button onClick={() => { select([]); usePlanner.getState().setTool('connect'); }}>Pipe by hand</button>{valve && links.length > 1 && <button title="The bypass gets what goes to the output now, and the other way round." onClick={() => change((l) => swapOutputs(l, new Set([id])))}>Swap output and bypass</button>}</div>
  </>;
}

/** What can be done with a whole pipe instead of one piece of it. */
function PipeActions({ id }: { id: string }) {
  const layout = usePlanner((s) => s.design.layout), catalog = usePlanner((s) => s.catalog), data = usePlanner((s) => s.data);
  const runs = useMemo(() => pipesAt(layout, catalog, id), [layout, catalog, id]);
  const edit = (lane: string, way: 'again' | 'remove') => {
    const { change, notify } = usePlanner.getState(), { layout: next, report, loose } = editPipe(layout, catalog, lane, way, newId);
    if (report.length) notify(`Nothing was changed. ${report[0]!.message}`, true);
    else { change((l) => keepPaint(l, next, catalog), []); if (loose) notify(`The pipe was laid again. ${plural(loose, 'loose piece')} in the way ${loose === 1 ? 'was' : 'were'} removed.`); }
  };
  return <>{runs.map((r) => (
    <div className="loops" key={r.lane}>
      <p>{`${data?.products.find((p) => p.id === r.product)?.name ?? 'Pipe without a product'}: ${plural(r.parts.length, 'piece')} in this pipe`}</p>
      <div className="row">
        <button onClick={() => { const s = usePlanner.getState(); s.select(r.parts); s.zoomTo(r.parts); }}>Select all</button>
        <button title="Finds a new way for this pipe. Pipes that cross it stay as they are." onClick={() => edit(r.lane, 'again')}>Lay again</button>
        <button title="Takes out this pipe. Pipes that cross it stay as they are." onClick={() => edit(r.lane, 'remove')}>Remove pipe</button>
      </div>
    </div>
  ))}</>;
}

function PartInfo({ id }: { id: string }) {
  const s = usePlanner();
  const part = s.design.layout.parts.find((p) => p.id === id);
  const def = part && s.catalog.get(part.partId);
  if (!part) return null;
  if (!def) return <><h2>Unknown part</h2><p>"{part.partId}" does not exist in V{s.design.version}.</p></>;
  const links = [...s.design.layout.connections, ...s.design.layout.wires], setting = valveText(part, s.design.layout.connections);
  return (
    <>
      <h2>{def.name}</h2>
      <p><Status def={def} /> Tier {def.tier}, {def.size.x} x {def.size.y} tiles, {money(def.cost)}</p>
      {def.restricted && <p className="muted">{def.restricted}</p>}
      <p className="muted">Position {part.x}, {part.y}. Turned {part.rotation * 90}°.{part.locked && ' Locked.'}{def.pole && ` Range ${def.pole.range ?? 'unknown'} tiles, ${def.pole.nodeCapacity.toLocaleString('en-US')} MF/s per node.`}</p>
      {def.kind === 'machine' && <p className="muted">{def.solidCore ? 'The darker area can be clipped into the darker area of another machine.' : 'No clipping data, so it counts as fully solid.'}</p>}
      {def.spacing !== undefined && <p>{def.spacing === null ? `The game keeps ${def.name}s apart. How far is not known yet.` : `Other ${def.name}s have to stay ${def.spacing} tiles away, from middle to middle.`}</p>}
      {BORDER_PARTS[part.partId] && <label title={BORDER_PARTS[part.partId]!.why}><input type="checkbox" checked={!!part.out} onChange={(e) => { const on = e.target.checked; s.change((l) => setOut(l, new Set([id]), on)); }} />May stick out past the map edge</label>}
      {setting !== null && <p>{`Set its bypass to ${setting}. The rest goes to its output.`}</p>}
      {def.note && <p>{def.note}</p>}
      {def.reach && <p>{`Reaches ${def.reach} tiles from its middle, as the circle shows. A part counts when its edge is inside.`}</p>}
      {!!def.unconfirmed?.length && (
        <details><summary>{plural(def.unconfirmed.length, 'unconfirmed value')}</summary><ul>{def.unconfirmed.map((u) => <li key={u}>{u.replace(/^\w+_port_(\d+): /, 'End $1: ')}</li>)}</ul></details>
      )}
      {def.kind === 'machine' && def.ports.length > 0 && (
        <ul className="ports">
          {def.ports.map((p) => {
            const used = links.filter((l) => (l.from.part === id && l.from.port === p.id) || (l.to.part === id && l.to.port === p.id));
            return (
              <li key={p.id}><span className={`dot ${p.direction}`} />{portName(def, { part: id, port: p.id }).slice(def.name.length + 2)}
                {used.length ? <button className="link" onClick={() => s.select(used.map((l) => l.id))}>connected</button> : <span className="muted">open</span>}
              </li>
            );
          })}
        </ul>
      )}
      {def.kind === 'pipe' && <PipeLinks id={id} />}
      {def.kind === 'pipe' && <PipeActions id={id} />}
      {def.kind === 'machine' && <button onClick={() => usePlanner.setState({ editing: def.id })}>Edit data</button>}
    </>
  );
}

function LinkInfo({ link, wire }: { link: Connection | Wire; wire: boolean }) {
  const s = usePlanner();
  const by = useMemo(() => new Map(s.design.layout.parts.map((p) => [p.id, s.catalog.get(p.partId)])), [s.design.layout.parts, s.catalog]);
  const from = by.get(link.from.part), port = from?.ports.find((p) => p.id === link.from.port);
  const kind = s.analysis?.kinds.get(link.id);
  const products = s.data?.products.filter((p) => port?.type !== 'product' || p.type === port.product_type).filter((p) => !p.id.startsWith('any_')) ?? [];
  const flip = () => s.change((l) => ({
    ...l,
    connections: l.connections.map((c) => (c.id === link.id ? { ...c, from: c.to, to: c.from } : c)),
    wires: l.wires.map((w) => (w.id === link.id ? { ...w, from: w.to, to: w.from } : w)),
  }));
  const set = (change: Partial<Connection & Wire>) => {
    // Empty values are left out, so saved files stay small and valid.
    const apply = <T extends object>(x: T): T => Object.fromEntries(Object.entries({ ...x, ...change }).filter(([, v]) => v !== undefined)) as T;
    s.change((l) => (wire ? { ...l, wires: l.wires.map((w) => (w.id === link.id ? apply(w) : w)) } : { ...l, connections: l.connections.map((c) => (c.id === link.id ? apply(c) : c)) }));
  };
  return (
    <>
      <h2>{wire ? 'Wire' : 'Connection'}</h2>
      <p>From {portName(from, link.from)}<br />to {portName(by.get(link.to.part), link.to)}</p>
      {kind && <p>{KIND[kind]}</p>}
      {wire
        ? <Amount label="Power" unit="MF/s" value={(link as Wire).power} onChange={(power) => set({ power })} />
        : <>
          <label>Product
            <select value={(link as Connection).productId ?? ''} onChange={(e) => set({ productId: e.target.value || undefined })}>
              <option value="">Not set</option>
              {products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </label>
          <Amount label="Flow" unit={port?.type === 'product' && port.product_type === 'Item' ? 'items/s' : 'L/s'} value={(link as Connection).flow} onChange={(flow) => set({ flow })} />
        </>}
      <button onClick={flip}>Reverse direction</button>
    </>
  );
}

function Problems() {
  const analysis = usePlanner((s) => s.analysis), select = usePlanner((s) => s.select), zoomTo = usePlanner((s) => s.zoomTo);
  const layout = usePlanner((s) => s.design.layout), catalog = usePlanner((s) => s.catalog);
  const over = useMemo(() => (layout.settings.quantum === 'off' ? [] : swappable(layout, catalog)), [layout, catalog]);
  const half = useMemo(() => halves(layout, catalog), [layout, catalog]);
  const loops = useMemo(() => selfPipes(layout, catalog).flat(), [layout, catalog]);
  if (!analysis) return <p className="muted">Checking...</p>;
  const show = (p: Problem) => {
    const link = p.connection ?? p.wire;
    const there = [...layout.connections, ...layout.wires].some((l) => l.id === link);
    select(link && there ? [link] : p.parts);
    zoomTo(p.parts);
  };
  const list = (severity: Problem['severity'], title: string) => {
    const found = analysis.problems.filter((p) => p.severity === severity);
    return !!found.length && (
      <details open={severity === 'error' || undefined}>
        <summary className={severity}>{plural(found.length, title)}</summary>
        <ul className="problems">
          {found.slice(0, 100).map((p, i) => <li key={i}><button className={`problem ${severity}`} onClick={() => show(p)}>{p.message}</button></li>)}
          {found.length > 100 && <li className="muted">And {found.length - 100} more.</li>}
        </ul>
      </details>
    );
  };
  return (
    <Panel title="Checks" Icon={ListChecks}><div aria-live="polite">
      {analysis.problems.length ? <>{list('error', 'problem')}{list('warning', 'open item')}</> : <p className="ok">{layout.parts.length ? 'No problems found.' : 'Nothing placed yet.'}</p>}
      {over.length > 0 && <div className="loops">
        <p>{over.length === 1 ? 'A valve sends' : `${over.length} valves send`} more through the output than it can carry. The bypass can carry it, so the two could be swapped. That needs quantum piping.</p>
        <div className="row"><button onClick={() => { select(over); zoomTo(over); }}>Show</button><button onClick={() => usePlanner.getState().change((l) => swapOutputs(l, new Set(over)))}>Swap output and bypass</button></div>
      </div>}
      {half.length > 0 && <div className="loops">
        <p>{half.length === 1 ? 'A valve splits' : `${half.length} valves split`} the flow in half. A junction does the same without a setting, in the same place.</p>
        <div className="row"><button onClick={() => { const ids = half.map((h) => h.valve.id); select(ids); zoomTo(ids); }}>Show</button><button onClick={() => usePlanner.getState().change((l) => swapHalves(l, catalog, newId).layout)}>Use junctions</button></div>
      </div>}
      {loops.length > 0 && <div className="loops">
        <p>{loops.length === 1 ? 'A pipe leads' : `${loops.length} pipes lead`} from a machine back to itself. With quantum piping you can connect the two ends directly.</p>
        <div className="row"><button onClick={() => { const ids = loops.map((c) => c.from.part); select(ids); zoomTo(ids); }}>Show</button><button onClick={() => usePlanner.getState().change((l) => connectSelf(l, catalog, newId).layout)}>Connect directly</button></div>
      </div>}
    </div></Panel>
  );
}

/** What the generator could not do, and what the layout needs from outside. */
function Generated() {
  const layout = usePlanner((s) => s.design.layout), { select, zoomTo, change } = usePlanner.getState();
  const show = (parts: string[]) => { if (parts.length) { select(parts); zoomTo(parts); } };
  const totals = useMemo(() => {
    const all = new Map<string, { name: string; way: 'in' | 'out'; amount: number; power: boolean; parts: string[] }>();
    for (const o of layout.outside ?? []) {
      const key = `${o.way}${o.name}`, t = all.get(key) ?? { name: o.name, way: o.way, amount: 0, power: !!o.power, parts: [] };
      t.amount += o.amount; t.parts.push(o.at.part); all.set(key, t);
    }
    return [...all.values()];
  }, [layout.outside]);
  const list = (way: 'in' | 'out', title: string) => {
    const found = totals.filter((t) => t.way === way);
    return found.length > 0 && <><h3>{title}</h3><ul className="ports">{found.map((t) => <li key={t.name}><span className={`dot ${way === 'in' ? 'input' : 'output'}`} /><button className="link" onClick={() => show(t.parts)}>{t.name}</button><span>{t.power ? power(t.amount) : rate(t.amount, false)}</span></li>)}</ul></>;
  };
  return (
    <>
      {!!layout.report?.length && (
        <Panel title="Not done automatically" Icon={TriangleAlert}>
          <ul className="problems">{layout.report.map((r, i) => <li key={i}><button className="problem" onClick={() => show(r.parts)}>{r.message}</button></li>)}</ul>
          <button onClick={() => change(({ report: _, ...l }) => l)}>Hide</button>
        </Panel>
      )}
      {totals.length > 0 && <Panel title="Outside" Icon={ArrowLeftRight}>{list('in', 'Has to come in')}{list('out', 'Goes out')}</Panel>}
    </>
  );
}

export function Totals() {
  const parts = usePlanner((s) => s.design.layout.parts), catalog = usePlanner((s) => s.catalog), models = usePlanner((s) => s.analysis?.models ?? 0);
  const { cost, box, out, kinds } = useMemo(() => {
    const kinds = { machine: 0, pipe: 0, pole: 0, battery: 0 };
    let cost = 0;
    for (const p of parts) { const d = catalog.get(p.partId); if (d) { kinds[d.kind]++; if (Number.isFinite(d.cost)) cost += d.cost; } }
    return { cost, box: innerBox(parts, catalog), out: parts.filter((p) => p.out).length, kinds };
  }, [parts, catalog]);
  if (!box) return null;
  return (
    <Panel title="Totals" Icon={Sigma}>
      <dl>
        <dt>Machines</dt><dd>{kinds.machine}</dd><dt>Pipes</dt><dd>{kinds.pipe}</dd><dt>Poles</dt><dd>{kinds.pole}</dd>
        <dt>Area</dt><dd>{box.width} x {box.height} = {(box.width * box.height).toLocaleString('en-US')} tiles</dd>{out > 0 && <><dt>Past the edge</dt><dd>{plural(out, 'structure')}</dd></>}
        <dt>Cost</dt><dd>{money(cost)}</dd><dt>Models</dt><dd className={models > RULES.modelLimit.value ? 'over' : undefined}>{models.toLocaleString('en-US')} of {RULES.modelLimit.value.toLocaleString('en-US')}</dd>
      </dl>
      {models > RULES.modelLimit.value && <p className="over">This is more than one world can hold.</p>}
    </Panel>
  );
}

export function Inspector() {
  const selection = usePlanner((s) => s.selection), layout = usePlanner((s) => s.design.layout);
  const { rotate, duplicate, remove, toggleLock } = usePlanner.getState();
  const id = selection.size === 1 ? [...selection][0]! : null;
  const connection = id && layout.connections.find((c) => c.id === id), wire = id && layout.wires.find((w) => w.id === id);
  const chosen = layout.parts.filter((p) => selection.has(p.id)), parts = chosen.length > 0;
  return (
    <aside className="inspector" aria-label="Details">
      {selection.size > 0 && (
        <section>
          {connection ? <LinkInfo link={connection} wire={false} /> : wire ? <LinkInfo link={wire} wire /> : id ? <PartInfo id={id} /> : <h2>{selection.size} selected</h2>}
          <div className="row">
            {parts && <><button onClick={() => rotate()} title="R">Rotate</button><button onClick={duplicate} title="Ctrl+D">Duplicate</button><button onClick={toggleLock} title="Generate, Optimize and Reroute leave locked parts alone">{chosen.every((p) => p.locked) ? 'Unlock' : 'Lock'}</button></>}
            <button onClick={remove} title="Delete">Delete</button>
          </div>
        </section>
      )}
      <Generated />
      <Problems />
      <Totals />
      <LayersPanel />
    </aside>
  );
}
