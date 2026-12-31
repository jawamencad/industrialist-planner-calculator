import type { Effort } from '../generate/optimize';
import type { Goal, Together } from '../generate/score';
import { BORDER_PARTS } from '../engine/border';
import { applyOptimize, mayStick, startOptimize, stopOptimize, useOptimize } from '../state/optimize';
import { usePlanner } from '../state/store';
import { money } from './labels';

const TOGETHER: [Together, string, string][] = [
  ['off', 'Anywhere', 'Machines stand wherever they save the most.'],
  ['machine', 'Group equal machines', 'All drills stand together, all furnaces together, and so on.'],
  ['job', 'Group by step of the line', 'Machines with the same recipe step stand together. Equal machines with other jobs may stand elsewhere.'],
];
const EFFORT: [Effort, string][] = [['quick', 'Quick'], ['normal', 'Normal'], ['thorough', 'Thorough, about 3 times as long']];
const GOALS: [Goal, string][] = [['balance', 'Compact with tidy pipes'], ['area', 'Smallest area'], ['tidy', 'Shortest and simplest pipes'], ['models', 'Fewest models'], ['cost', 'Lowest cost']];
const less = (a: number, b: number) => { const p = a ? Math.round((1 - b / a) * 100) : 0; return p > 0 ? `-${p}%` : p < 0 ? `+${-p}%` : 'same'; };

export function Optimize() {
  const { goal, together, effort, even, border, changed, phase, done, text, before, best } = useOptimize(), running = phase === 'running', now = best?.score ?? before;
  const locked = usePlanner((s) => s.design.layout.parts.some((p) => p.locked) || !!s.design.layout.areas?.length);
  const parts = usePlanner((s) => s.design.layout.parts), valves = (l: readonly { partId: string }[]) => l.filter((p) => /_valve_control$/.test(p.partId)).length, old = valves(parts), fresh = valves(best?.layout.parts ?? parts);
  const { clipping, quantum } = usePlanner((s) => s.design.layout.settings);
  const catalog = usePlanner((s) => s.catalog), large = [...new Set(parts.map((p) => p.partId))].filter((id) => BORDER_PARTS[id]);
  const rows = before && now ? [
    ['Area', `${before.area.toLocaleString('en-US')}`, `${now.area.toLocaleString('en-US')}`, less(before.area, now.area)],
    ['Size', `${before.width} x ${before.height}`, `${now.width} x ${now.height}`, ''],
    ['Pipe tiles', before.pipes.toLocaleString('en-US'), now.pipes.toLocaleString('en-US'), less(before.pipes, now.pipes)],
    ...(together === 'off' ? [] : [['Scattered', String(before.stray), String(now.stray), less(before.stray, now.stray)]]),
    ['Models', before.models.toLocaleString('en-US'), now.models.toLocaleString('en-US'), less(before.models, now.models)],
    ...(even || old || fresh ? [['Valves', String(old), String(fresh), '']] : []),
    ['Cost', money(before.cost), money(now.cost), less(before.cost, now.cost)],
  ] : [];
  return (
    <aside className="inspector" aria-label="Optimize">
      <section>
        <div className="title"><h2>Optimize</h2><button onClick={() => { stopOptimize(); useOptimize.setState({ open: false }); }} aria-label="Close">✕</button></div>
        <p>Moves and turns the machines and lays all pipes, poles and wires again. The machines and what flows between them stay the same.</p>
        <label>Goal
          <select value={goal} disabled={running} onChange={(e) => { useOptimize.setState({ goal: e.target.value as Goal }); e.currentTarget.blur(); }}>
            {GOALS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select>
        </label>
        <label>Machines
          <select value={together} disabled={running} onChange={(e) => { useOptimize.setState({ together: e.target.value as Together }); e.currentTarget.blur(); }}>
            {TOGETHER.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select>
        </label>
        <p className="muted">{TOGETHER.find(([id]) => id === together)![2]}</p>
        <label>Search
          <select value={effort} disabled={running} onChange={(e) => { useOptimize.setState({ effort: e.target.value as Effort }); e.currentTarget.blur(); }}>
            {EFFORT.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select>
        </label>
        <label>Past the map edge
          <select value={border} disabled={running} onChange={(e) => { useOptimize.setState({ border: e.target.value as typeof border }); e.currentTarget.blur(); }}>
            <option value="off">Nothing</option><option value="side">Over one side</option><option value="corner">Over a corner, two sides</option>
          </select>
        </label>
        {border !== 'off' && (large.length ? <>
          <div className="sticks">{large.map((id) => (
            <label key={id} title={BORDER_PARTS[id]!.why}><input type="checkbox" checked={mayStick(id, changed)} disabled={running} onChange={() => useOptimize.setState({ changed: changed.includes(id) ? changed.filter((x) => x !== id) : [...changed, id] })} />{catalog.get(id)?.name}</label>
          ))}</div>
          <p className="muted">These may hang over the {border === 'corner' ? 'right side and the bottom' : 'right side'}, with their pipes and wires inside. The part outside does not count as area. Turn the whole layout to use another side of the map. How far the game lets them out is assumed, so try one there first.</p>
        </> : <p className="muted">Nothing in this layout can hang over the edge. Cooling Towers, Exhaust Stacks, Underground Waste Facilities, HV Poles and Coal Power Plants can.</p>)}
        <label>Even split
          <select value={even || 'off'} disabled={running} onChange={(e) => { const v = e.target.value; useOptimize.setState({ even: v === 'junctions' || v === 'valves' ? v : false }); e.currentTarget.blur(); }}>
            <option value="off">Off</option><option value="junctions">Junctions first</option><option value="valves">Valves, junctions for halves</option>
          </select>
        </label>
        <p className="muted">{even === 'junctions' ? 'Pipes split into equal parts with junctions and 4-way pipes where the number of machines can be divided by 2 and 3. Where it cannot, each machine gets a valve, except where that would only split in half.' : even ? 'Each machine on a shared pipe gets a valve ($5,000) that sends it exactly what it needs. The last one takes the rest. Where a valve would only split in half, a junction takes its place.' : 'Machines hang on shared pipes one after the other, and nothing divides evenly.'}{even && ' The build guide gives the setting of each valve. A valve for items sends at most 60/s straight on and 120/s to its side. Fluids get 120/s both ways.'}</p>
        <div className="row">
          {running ? <button onClick={stopOptimize}>Stop</button> : <button data-tour="optimize-start" className={best ? undefined : 'primary'} onClick={() => startOptimize(phase !== 'idle')} title={phase === 'idle' ? undefined : 'Tries other arrangements, from the layout on the grid'}>{phase === 'idle' ? 'Start' : 'Try again'}</button>}
          {best && <button data-tour="optimize-apply" className="primary" onClick={applyOptimize}>{running ? 'Stop and apply' : 'Apply'}</button>}
        </div>
        {phase !== 'idle' && <>
          <progress value={done} max={1} aria-label="Progress" />
          <p className="muted" aria-live="polite">{running ? `${text}...` : phase === 'stopped' ? 'Stopped.' : best ? 'Finished.' : 'Finished. Nothing better was found.'}</p>
        </>}
        {rows.length > 0 && (
          <table className="compare">
            <thead><tr><th /><th>Now</th><th>{best ? 'Best so far' : 'Nothing yet'}</th><th /></tr></thead>
            <tbody>{rows.map(([name, a, b, d]) => <tr key={name}><th>{name}</th><td>{a}</td><td>{best ? b : ''}</td><td className={d?.startsWith('-') ? 'ok' : 'muted'}>{best ? d : ''}</td></tr>)}</tbody>
          </table>
        )}
        <p className="muted">The result is a good one, but not proven to be the best there is. It never breaks a rule that the layout did not break before.</p>
        <p className="muted">{locked ? 'Locked machines and areas stay as they are.' : 'Lock machines or areas that have to stay where they are.'}</p>
        <p className="muted">{clipping && quantum !== 'off' ? 'It may clip machines into each other and use quantum piping and dual piping.' : clipping ? 'It may clip machines into each other. Switch on Quantum piping for more, such as dual piping.' : quantum !== 'off' ? 'It may use quantum piping and dual piping. Switch on Clipping for more.' : 'Switch on Clipping or Quantum piping at the top to save more space.'} The build guide marks these places.</p>
      </section>
    </aside>
  );
}
