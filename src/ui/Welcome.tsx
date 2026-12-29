import { dismissWelcome, useWelcome } from '../state/welcome';
import { Link, ME, ORIGINAL } from './Credits';

export function Welcome() {
  const shown = useWelcome((s) => s.shown);
  return shown && (
    <aside className="welcome" aria-label="Credits and warnings">
      <div>
        <p>The Industrialist Calculator was created by <Link to={ORIGINAL}>Pollywrath</Link>. This version, with V1.1 and the 2D planner, is by <Link to={ME}>jawamencad</Link> on GitHub, <strong>jawam</strong> on Discord.</p>
        <p><strong className="warning">V1.1 is experimental.</strong> Check newer machines and recipes in the game before you rely on them.</p>
        <p><strong className="warning">The planner is very experimental.</strong> Its designs, optimizations, clipping and quantum piping may not work in the game. Try a small part first. It works best on a computer with a mouse.</p>
      </div>
      <button className="primary" onClick={dismissWelcome}>Got it</button>
    </aside>
  );
}
