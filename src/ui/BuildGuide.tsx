import { useEffect, useMemo, useState } from 'react';
import { buildGuide, type GuideStep } from '../engine/guide';
import type { StepResult } from '../line/model';
import { useLine } from '../state/line';
import { usePlanner } from '../state/store';
import { farmParts } from './BuildList';
import { LayersPanel } from './LayersPanel';
import { Totals } from './Inspector';

/** What to set on the machines of a step. */
function Settings({ step }: { step: string }) {
  const { engine, solved } = useLine(), { line, version } = usePlanner((s) => s.design), recipe = line.steps.find((s) => s.id === step), r: StepResult | undefined = solved?.steps[step];
  if (!recipe || !engine || !r) return null;
  if (r.whole.farm) return <p>Part of a farm with {farmParts(r.whole.settings)}.</p>;
  const values = r.whole.by === 'settings' ? r.whole.settings : recipe.settings;
  return (
    <>
      <p>Recipe: <b>{r.recipe}</b></p>
      {Object.entries(values).filter(([, v]) => typeof v === 'number').map(([k, v]) => <p key={k}>Set {engine.settingLabel(step && recipe.recipeId, k, version)}: <b>{(v as number).toLocaleString('en-US', { maximumFractionDigits: 3 })}</b></p>)}
    </>
  );
}

function Details({ step }: { step: GuideStep }) {
  return (
    <div className="guide-step">
      {step.step && <Settings step={step.step} />}
      {step.notes?.map((n) => <p key={n} className="clipped">{n}</p>)}
      <ul>{step.lines.map((l, i) => <li key={i}>{l}</li>)}</ul>
      {step.quantum && <><h3>Quantum connections</h3><ul>{step.quantum.map((q, i) => <li key={i} className={q.kind}>{q.text}</li>)}</ul></>}
      {!!step.pieces?.length && <details><summary>{step.pieces.length} place{step.pieces.length > 1 ? 's' : ''} for the pipes</summary><ul>{step.pieces.map((l, i) => <li key={i}>{l}</li>)}</ul></details>}
    </div>
  );
}

/** Numbered steps to build the layout in game. The current one is highlighted on the grid. */
export function BuildGuide() {
  const layout = usePlanner((s) => s.design.layout), catalog = usePlanner((s) => s.catalog), data = usePlanner((s) => s.data), analysis = usePlanner((s) => s.analysis);
  const [current, setCurrent] = useState<number | null>(null);
  const steps = useMemo(() => {
    const products = new Map(data?.products.map((p) => [p.id, p.name]));
    return buildGuide(layout, catalog, { product: (id) => products.get(id) ?? id, kind: (c) => analysis?.kinds.get(c.id) });
  }, [layout, catalog, data, analysis]);
  const show = (i: number | null) => {
    const step = i === null ? null : steps[i], s = usePlanner.getState();
    setCurrent(step ? i : null);
    s.select(step?.ids ?? []);
    if (step) s.zoomTo(step.ids);
  };
  useEffect(() => { if (current !== null) document.querySelector('.guide li.current')?.scrollIntoView({ block: 'nearest' }); }, [current]);
  return (
    <aside className="inspector guide" aria-label="Build guide">
      <section>
        <h2>Build guide</h2>
        {steps.length ? <>
          <p className="muted">Positions are tiles, across then down, counted from the top left corner of the layout. 1 tile is 2 studs.</p>
          <div className="row"><button disabled={!current} onClick={() => show(current! - 1)}>Previous</button><button className="primary" disabled={current === steps.length - 1} onClick={() => show(current === null ? 0 : current + 1)}>{current === null ? 'Start' : 'Next'}</button><span className="muted">{current === null ? `${steps.length} steps` : `${current + 1} of ${steps.length}`}</span></div>
        </> : <p className="muted">Nothing placed yet. Generate a layout first.</p>}
      </section>
      <Totals />
      <LayersPanel />
      {steps.length > 0 && <section><ol>{steps.map((s, i) => (
        <li key={i} className={i === current ? 'current' : undefined}>
          <button className="link" aria-expanded={i === current} onClick={() => show(i === current ? null : i)}>{i + 1}. {s.title}{s.quantum && <b className={s.quantum.some((q) => q.kind === 'extreme') ? 'extreme' : 'simple'}> quantum</b>}{s.notes && <b className="clipped"> clipped</b>}</button>
          {i === current && <Details step={s} />}
        </li>
      ))}</ol></section>}
    </aside>
  );
}
