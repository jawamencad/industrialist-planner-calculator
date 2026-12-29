import { useEffect, useState } from 'react';
import { usePlanner } from '../state/store';

/** The calculator, opened on first use. Each design gets a fresh page, so nothing carries over. */
export function Calculator() {
  const shown = usePlanner((s) => s.view === 'calculator'), id = usePlanner((s) => s.design.id);
  const [used, setUsed] = useState(shown);
  useEffect(() => { if (shown) setUsed(true); }, [shown]);
  return used && <main className={shown ? 'calculator' : 'calculator hidden'}><iframe key={id} title="Industrialist Calculator" src={`./calculator.html#${encodeURIComponent(id)}`} /></main>;
}
