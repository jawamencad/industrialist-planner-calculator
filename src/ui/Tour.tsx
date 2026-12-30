import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useGenerate } from '../state/generate';
import { usePlanner } from '../state/store';
import { endTour, goTo, TOUR, useTour } from '../state/tour';

const GAP = 12;
interface Spot { left: number; top: number; width: number; height: number; /** Where the controls around it begin, so that the card covers none of them. */ above: number; before: number }

/** The card of the planner's tutorial, beside what it talks about. Everything on the page stays usable. */
export function Tour() {
  const at = useTour((s) => s.step), view = usePlanner((s) => s.view), busy = useGenerate((s) => s.busy);
  const card = useRef<HTMLDivElement>(null), [spot, setSpot] = useState<Spot | null>(null), [place, setPlace] = useState({ left: 0, top: 0 });
  const away = at !== null && at > 0 && view === 'calculator', step = at === null ? null : TOUR[at]!, target = away ? TOUR[0]!.target : step?.target;
  useEffect(() => {
    if (at === null) return;
    // Panels open, scroll and change size, so the place is looked up again and again.
    const find = () => {
      const found = target ? document.querySelector(target) : null, r = found?.getBoundingClientRect(), above = found?.closest('.tray')?.getBoundingClientRect().top ?? r?.top ?? 0, before = found?.closest('aside')?.getBoundingClientRect().left ?? r?.left ?? 0, next = r && r.width ? { left: r.left, top: r.top, width: r.width, height: r.height, above, before } : null;
      setSpot((old) => (JSON.stringify(old) === JSON.stringify(next) ? old : next));
    };
    if (target) document.querySelector(target)?.scrollIntoView({ block: 'nearest' });
    find();
    const timer = setInterval(find, 150);
    return () => clearInterval(timer);
  }, [at, target]);
  useLayoutEffect(() => {
    const c = card.current;
    if (!c) return;
    const w = c.offsetWidth, h = c.offsetHeight, W = window.innerWidth, H = window.innerHeight, clamp = (v: number, max: number) => Math.max(GAP, Math.min(v, max - GAP));
    let next = { left: W - w - 290, top: 70 };
    if (spot) {
      const middle = clamp(spot.left + spot.width / 2 - w / 2, W - w);
      if (spot.height > H / 2) next = { left: spot.left > W / 2 ? spot.left - w - GAP : spot.left + spot.width + GAP, top: 70 };
      else if (spot.left > W * 0.7 && spot.top > 60) next = { left: spot.before - w - GAP, top: clamp(spot.top, H - h) };
      else next = { left: middle, top: spot.top > H / 2 ? spot.above - h - GAP : spot.top + spot.height + GAP };
    }
    next = { left: clamp(next.left, W - w), top: clamp(next.top, H - h) };
    setPlace((old) => (old.left === next.left && old.top === next.top ? old : next));
  }, [spot, at, away, busy]);
  if (at === null || !step) return null;
  return <>
    {spot && <div className="tour-frame" style={{ left: spot.left - 3, top: spot.top - 3, width: spot.width + 6, height: spot.height + 6 }} />}
    <div className="tour" ref={card} role="dialog" aria-label="Planner tutorial" style={place}>
      <div className="title"><h2>{away ? 'Back To The Planner' : step.title}</h2><button onClick={endTour} aria-label="End the tutorial">✕</button></div>
      <p aria-live="polite">{away ? 'Click Planner to go on with the tutorial.' : busy && step.id === 'generate' ? 'Building the layout. This can take a moment.' : step.text}</p>
      <div className="row">
        <span className="muted">{at + 1} of {TOUR.length}</span>
        <button disabled={at <= 1} onClick={() => goTo(at - 1)}>Back</button>
        {!away && at > 0 && <button className={step.done ? undefined : 'primary'} disabled={busy} onClick={() => goTo(at + 1)}>{at === TOUR.length - 1 ? 'Finish' : step.done ? 'Skip step' : 'Next'}</button>}
      </div>
    </div>
  </>;
}
