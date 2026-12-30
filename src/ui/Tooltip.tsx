import { usePlanner } from '../state/store';

/** Says what is under the pointer on the grid. */
export function Tooltip() {
  const tip = usePlanner((s) => s.tip);
  if (!tip) return null;
  // It opens towards the middle, so that it never leaves the grid.
  const right = tip.x > window.innerWidth * 0.4, low = tip.y > window.innerHeight * 0.5;
  return (
    <div className="tip" style={tip.docked ? { top: 12, ...(tip.x < 460 && tip.y < 260 ? { right: 12 } : { left: 12 }) } : { left: tip.x + (right ? -16 : 16), top: tip.y + (low ? -16 : 16), transform: `translate(${right ? '-100%' : '0'}, ${low ? '-100%' : '0'})` }}>
      <strong>{tip.title}</strong>
      {tip.text?.split('\n').map((t) => <p key={t}>{t}</p>)}
      {tip.rows.length > 0 && <table><tbody>{tip.rows.map((r, i) => <tr key={i} className={r.way}><td>{r.way === 'input' ? 'In' : r.way === 'output' ? 'Out' : ''}</td><td>{r.text}{r.note && r.note !== 'unused' && <em> {r.note}</em>}</td><td>{r.amount}</td></tr>)}</tbody></table>}
    </div>
  );
}
