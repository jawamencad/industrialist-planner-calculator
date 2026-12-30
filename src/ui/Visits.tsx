import { useEffect, useState } from 'react';
import { countVisit, counterFor, counts, readVisits } from '../state/visits';

/** How often the public site was visited. Nothing shows when the counter cannot be reached. */
export function Visits() {
  const [count, setCount] = useState<string | null>(null);
  useEffect(() => {
    const counter = counterFor(location.hostname);
    if (!counter) return;
    let gone = false;
    if (counts(location.hostname)) countVisit(counter);
    void readVisits(counter).then((n) => { if (!gone) setCount(n); });
    return () => { gone = true; };
  }, []);
  return count && <span className="visits" title="Visits to this site, counted by GoatCounter without cookies. The number can be a few hours old.">{count} {count === '1' ? 'visit' : 'visits'}</span>;
}
