import { ArrowDownToLine, ArrowUpFromLine, Hammer, ListChecks, type LucideIcon } from 'lucide-react';
import type { ProductTotal, StepResult } from '../line/model';
import { useLine } from '../state/line';
import { usePlanner } from '../state/store';
import { money, plural, power, rate } from './labels';
import { Panel } from './Panel';

const Products = ({ title, Icon, list }: { title: string; Icon: LucideIcon; list: ProductTotal[] }) => !!list.length && (
  <Panel title={title} Icon={Icon}><dl>{list.map((p) => [<dt key={p.product}>{p.name}</dt>, <dd key={`${p.product}r`}>{rate(p.rate, false)}</dd>])}</dl></Panel>
);

/** The parts of a tree farm in words. */
export const farmParts = (s: Record<string, number>) => [['tree_count', 'tree'], ['harvester_count', 'harvester'], ['sprinkler_count', 'sprinkler'], ['outputs_count', 'output']].map(([k, name]) => plural(s[k!]!, name!)).join(', ');

/** What to build: the line of the calculator with whole machines. */
export function BuildList() {
  const { listing, engine, solved } = useLine(), { line, version } = usePlanner((s) => s.design);
  if (!listing) return null;
  if (!line.steps.length) return <aside className="inspector build-list" aria-label="Build list"><section><h2>Build list</h2><p className="muted">Add recipes in the calculator first.</p></section></aside>;
  if (!engine || !solved) return <aside className="inspector build-list" aria-label="Build list"><section><p>Calculating...</p></section></aside>;
  const t = solved.totals, errors = solved.problems.filter((p) => p.severity === 'error').length;
  // Steps that are built the same way share one entry.
  const builds = new Map<string, { id: string; recipeId: string; times: number; r: StepResult }>();
  for (const { id, recipeId } of line.steps) {
    const r = solved.steps[id];
    if (!r) continue;
    const key = JSON.stringify([recipeId, r.whole.machines, r.whole.by, r.whole.used.toFixed(3), Object.values(r.whole.settings).map((v) => v.toFixed(3))]), same = builds.get(key);
    if (same) same.times++; else builds.set(key, { id, recipeId, times: 1, r });
  }
  const steps = [...builds.values()].sort((a, b) => a.r.machine.localeCompare(b.r.machine));
  return (
    <aside className="inspector build-list" aria-label="Build list">
      {solved.problems.length > 0 && (
        <Panel title="Checks" Icon={ListChecks}><details open={errors > 0 || solved.problems.length < 4}>
          <summary className={errors ? 'error' : 'warning'}>{errors ? plural(errors, 'problem') : plural(solved.problems.length, 'warning')}</summary>
          <ul>{solved.problems.slice(0, 50).map((p, i) => <li key={i}><p className={`problem ${p.severity}`}>{p.message}</p></li>)}{solved.problems.length > 50 && <li className="muted">And {solved.problems.length - 50} more.</li>}</ul>
        </details></Panel>
      )}
      <Panel title={`Build ${plural(t.machines, 'machine')}`} Icon={Hammer}>
        <ul className="builds">{steps.map(({ id, recipeId, times, r: { machine, recipe, whole } }) => (
          <li key={id}>
            <b>{times > 1 && `${times} × `}{whole.machines.toLocaleString('en-US')}x {machine}</b><small>{whole.farm?.name ?? whole.turbine?.name ?? recipe}{times > 1 && `, in ${times} places`}</small>
            {whole.by === 'settings' && Object.entries(whole.settings).map(([k, v]) => <div key={k}>Set {engine.settingLabel(recipeId, k, version)}: <b>{v.toLocaleString('en-US', { maximumFractionDigits: 3 })}</b></div>)}
            {whole.by === 'farm' && <div>{farmParts(whole.settings)}{whole.machines > 1 && ' each'}</div>}
            {whole.by !== 'exact' && whole.machines > 0 && whole.used < 0.9995 && <small>{(100 * (1 - whole.used)).toLocaleString('en-US', { maximumFractionDigits: 1 })}% spare{whole.by === 'idle' && ', waits part of the time'}</small>}
            {whole.turbine && <small>Makes {power(whole.turbine.hvOutput)} with this steam{times > 1 && ', in each place'}</small>}
            {!!whole.extraPower && <small>Uses {power(whole.extraPower)} more than the calculator shows{times > 1 && ', in each place'}</small>}
          </li>
        ))}</ul>
        <dl><dt>Machine cost</dt><dd>{money(Math.round(t.cost))}</dd></dl>
      </Panel>
      <Products title="Needed from outside" Icon={ArrowDownToLine} list={solved.needed} />
      <Products title="Made and left over" Icon={ArrowUpFromLine} list={solved.made} />
    </aside>
  );
}
