import { useState, type MouseEvent } from 'react';
import { portTiles } from '../engine/geometry';
import type { PartDef, Point, Port, PowerType, ProductPort, Side } from '../engine/types';
import { usePlanner } from '../state/store';
import { Dialog } from './Dialog';
import { Status } from './labels';

type Mode = 'item' | 'fluid' | 'large' | 'power' | 'solid';
const MODES: [Mode, string][] = [['item', 'Add item end'], ['fluid', 'Add fluid end'], ['large', 'Add large fluid end'], ['power', 'Add power node'], ['solid', 'Paint solid area']];
const COLOR = { input: '#f2c230', output: '#b565e0', both: '#c9d1da' };
const key = (p: Point) => `${p.x},${p.y}`;

/** Ends have to be on the edge they face, and fit along it. */
function wrong(p: Port, size: { x: number; y: number }, stepped: boolean): boolean {
  if (p.type === 'power') return !(p.x >= -3 && p.y >= -3 && p.x <= size.x + 2 && p.y <= size.y + 2);
  if (portTiles(p).some((t) => t.x < 0 || t.y < 0 || t.x >= size.x || t.y >= size.y)) return true;
  return !stepped && !{ top: p.y === 0, left: p.x === 0, bottom: p.y === size.y - 1, right: p.x === size.x - 1 }[p.side];
}

function Editor({ def, edited }: { def: PartDef; edited: boolean }) {
  const [ports, setPorts] = useState<Port[]>(def.ports);
  const [core, setCore] = useState<Set<string> | null>(def.solidCore && new Set(def.solidCore.map(key)));
  const [mode, setMode] = useState<Mode>('fluid');
  const [chosen, setChosen] = useState<string | null>(null);
  const [brush, setBrush] = useState<{ on: boolean; last: Point } | null>(null);
  const [complete, setComplete] = useState(def.dataStatus !== 'incomplete');
  const { setEdit } = usePlanner.getState();
  const close = () => usePlanner.setState({ editing: null });
  const { x: w, y: h } = def.size, stepped = !!def.footprint;
  const change = (id: string, with_: Partial<Port>) => setPorts((l) => l.map((p) => (p.id === id ? ({ ...p, ...with_ } as Port) : p)));
  const bad = ports.filter((p) => wrong(p, def.size, stepped));

  const point = (e: MouseEvent<SVGSVGElement>): Point => {
    const m = e.currentTarget.getScreenCTM()!.inverse();
    return { x: m.a * e.clientX + m.e, y: m.d * e.clientY + m.f };
  };
  /** Paints every tile on the way, so a quick stroke leaves no gaps. */
  const paint = (from: Point, to: Point, on: boolean) => {
    const steps = Math.max(1, Math.ceil(Math.hypot(to.x - from.x, to.y - from.y) * 4));
    setCore((c) => {
      const next = new Set(c ?? []);
      for (let i = 0; i <= steps; i++) {
        const t = { x: Math.floor(from.x + ((to.x - from.x) * i) / steps), y: Math.floor(from.y + ((to.y - from.y) * i) / steps) };
        if (t.x < 0 || t.y < 0 || t.x >= w || t.y >= h) continue;
        if (on) next.add(key(t)); else next.delete(key(t));
      }
      return next;
    });
    setBrush({ on, last: to });
  };
  const down = (e: MouseEvent<SVGSVGElement>) => {
    const p = point(e), t = { x: Math.floor(p.x), y: Math.floor(p.y) };
    if (mode === 'solid') { paint(p, p, !core?.has(key(t))); return; }
    // Ids stay unique and never reuse one, so existing connections do not jump to a new end.
    const id = `${def.id}_own_${Date.now().toString(36)}`;
    if (mode === 'power') {
      setPorts((l) => [...l, { id, type: 'power', direction: 'input', power_type: 'MV', x: Math.round((p.x - 0.5) * 4) / 4, y: Math.round((p.y - 0.5) * 4) / 4 }]);
    } else {
      if (t.x < 0 || t.y < 0 || t.x >= w || t.y >= h) return;
      const near: [number, Side][] = [[p.y, 'top'], [w - p.x, 'right'], [h - p.y, 'bottom'], [p.x, 'left']];
      const side = near.sort((a, b) => a[0] - b[0])[0]![1], flat = side === 'top' || side === 'bottom', width = mode === 'large' ? 2 : 1;
      if ((flat ? w : h) < width) return;
      const port: ProductPort = {
        id, type: 'product', direction: 'input', width, side, product_type: mode === 'item' ? 'Item' : 'Fluid',
        x: side === 'left' ? 0 : side === 'right' ? w - 1 : Math.min(t.x, w - width), y: side === 'top' ? 0 : side === 'bottom' ? h - 1 : Math.min(t.y, h - width),
      };
      setPorts((l) => [...l, port]);
    }
    setChosen(id);
  };
  const save = () => void setEdit(def.id, {
    ports, dataStatus: complete ? 'edited' : 'incomplete',
    solidCore: core && [...core].map((k) => { const [x, y] = k.split(',').map(Number) as [number, number]; return { x, y }; }),
  });
  const box = (p: ProductPort) => { const t = portTiles(p); return { x: t[0]!.x + 0.12, y: t[0]!.y + 0.12, width: t.at(-1)!.x - t[0]!.x + 0.76, height: t.at(-1)!.y - t[0]!.y + 0.76 }; };
  const edge = (p: ProductPort) => { const t = portTiles(p), a = t[0]!, b = t.at(-1)!; return { x1: a.x + (p.side === 'right' ? 1 : 0), y1: a.y + (p.side === 'bottom' ? 1 : 0), x2: b.x + (p.side === 'left' ? 0 : 1), y2: b.y + (p.side === 'top' ? 0 : 1) }; };

  return (
    <>
      <p><Status def={def} /> Drawn from above, {w} x {h} tiles, before turning. Click the grid to add or paint. Changes apply to every design.</p>
      {def.note && <p>{def.note}</p>}
      <div className="row">{MODES.map(([id, label]) => <button key={id} aria-pressed={mode === id} onClick={() => setMode(id)}>{label}</button>)}</div>
      <div className="port-editor">
        <svg viewBox={`-2.2 -2.2 ${w + 4.4} ${h + 4.4}`} role="img" aria-label={`Ends of ${def.name}`} onMouseDown={down}
          onMouseMove={(e) => { if (brush) paint(brush.last, point(e), brush.on); }} onMouseUp={() => setBrush(null)} onMouseLeave={() => setBrush(null)}>
          <rect x={0} y={0} width={w} height={h} fill={core ? '#2f4a3a' : '#5d4a38'} />
          {core && [...core].map((k) => { const [x, y] = k.split(',').map(Number) as [number, number]; return <rect key={k} x={x} y={y} width={1.01} height={1.01} fill="#5d4a38" />; })}
          <g stroke="#ffffff22" strokeWidth={0.03}>
            {Array.from({ length: w + 1 }, (_, i) => <line key={`x${i}`} x1={i} x2={i} y1={0} y2={h} />)}
            {Array.from({ length: h + 1 }, (_, i) => <line key={`y${i}`} y1={i} y2={i} x1={0} x2={w} />)}
          </g>
          {ports.map((p) => (p.type === 'product'
            ? <g key={p.id}><rect {...box(p)} rx={p.product_type === 'Fluid' ? 0.3 : 0} fill={chosen === p.id ? 'var(--accent)' : 'var(--bg)'} stroke={COLOR[p.direction]} strokeWidth={0.1} /><line {...edge(p)} stroke={COLOR[p.direction]} strokeWidth={0.18} /></g>
            : <circle key={p.id} cx={p.x + 0.5} cy={p.y + 0.5} r={0.28} fill={chosen === p.id ? 'var(--accent)' : '#4dd0e1'} stroke="var(--bg)" strokeWidth={0.08} />))}
        </svg>
        <div className="port-list">
          {ports.map((p) => (
            <fieldset key={p.id} className={chosen === p.id ? 'chosen' : undefined} onFocus={() => setChosen(p.id)}>
              <select aria-label="Direction" value={p.direction} onChange={(e) => change(p.id, { direction: e.target.value as Port['direction'] })}>
                <option value="input">Input</option><option value="output">Output</option><option value="both">Both</option>
              </select>
              {p.type === 'product' ? <>
                <select aria-label="Type" value={p.product_type === 'Item' ? 'item' : p.width > 1 ? 'large' : 'fluid'} onChange={(e) => change(p.id, { product_type: e.target.value === 'item' ? 'Item' : 'Fluid', width: e.target.value === 'large' ? 2 : 1 })}>
                  <option value="item">Item</option><option value="fluid">Fluid</option><option value="large">Large fluid</option>
                </select>
                <select aria-label="Side" value={p.side} onChange={(e) => {
                  const side = e.target.value as Side;
                  change(p.id, { side, ...(side === 'top' ? { y: 0 } : side === 'left' ? { x: 0 } : side === 'bottom' ? { y: h - 1 } : { x: w - 1 }) });
                }}><option value="top">Top</option><option value="right">Right</option><option value="bottom">Bottom</option><option value="left">Left</option></select>
              </> : (
                <select aria-label="Voltage" value={p.power_type} onChange={(e) => change(p.id, { power_type: e.target.value as PowerType })}>
                  <option>MV</option><option>HV</option><option>Logic</option><option>Data</option>
                </select>
              )}
              {(['x', 'y'] as const).map((k) => (
                <label key={k}>{k}<input type="number" step={p.type === 'power' ? 0.25 : 1} value={p[k]} onChange={(e) => { const v = Number(e.target.value); if (Number.isFinite(v)) change(p.id, { [k]: p.type === 'power' ? v : Math.round(v) }); }} /></label>
              ))}
              <button aria-label="Remove" title="Remove" onClick={() => setPorts((l) => l.filter((x) => x.id !== p.id))}>✕</button>
              {bad.includes(p) && <em>This does not fit on that side.</em>}
            </fieldset>
          ))}
          {!ports.length && <p className="muted">No connections yet.</p>}
        </div>
      </div>
      <div className="row">
        <label className="check"><input type="checkbox" checked={!!core} onChange={(e) => setCore(e.target.checked ? new Set(Array.from({ length: w * h }, (_, i) => `${i % w},${Math.floor(i / w)}`)) : null)} /> Clipping is known (brown is solid, green can be clipped)</label>
        <label className="check"><input type="checkbox" checked={complete} onChange={(e) => setComplete(e.target.checked)} /> All connections are mapped</label>
      </div>
      <footer>
        {edited && <button className="danger" onClick={() => void setEdit(def.id, null)}>Go back to the original</button>}
        <button onClick={close}>Cancel</button>
        <button className="primary" disabled={bad.length > 0} onClick={save}>Save</button>
      </footer>
    </>
  );
}

export function PortEditor() {
  const id = usePlanner((s) => s.editing), def = usePlanner((s) => (s.editing ? s.catalog.get(s.editing) : undefined));
  const edited = usePlanner((s) => !!s.editing && !!s.edits[s.editing]);
  if (!id || !def) return null;
  return <Dialog title={`Edit data: ${def.name}`} wide onClose={() => usePlanner.setState({ editing: null })}><Editor key={id} def={def} edited={edited} /></Dialog>;
}
