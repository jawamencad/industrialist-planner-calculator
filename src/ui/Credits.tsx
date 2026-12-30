import type { ReactNode } from 'react';
import { VERSION } from '../version';

export const ORIGINAL = 'https://github.com/Pollywrath/Industrialist-Production-Calculator', ME = 'https://github.com/jawamencad';
export const Link = ({ to, children }: { to: string; children: ReactNode }) => <a href={to} target="_blank" rel="noopener noreferrer">{children}</a>;

export const Credits = () => (
  <>
    <h3>Version {VERSION}</h3>
    <p>See <Link to={`${ME}/industrialist-planner-calculator/blob/main/CHANGELOG.md`}>what is new</Link>.</p>
    <h3>Credits</h3>
    <p><strong>The Industrialist Calculator was created by Pollywrath.</strong> The calculator, its interface, its calculations and its tutorials are Pollywrath's work, shared under the MIT licence. Without it, this site would not exist. Thank you! See the <Link to={ORIGINAL}>original calculator</Link>.</p>
    <p>This version is by <Link to={ME}>jawamencad</Link> on GitHub, <strong>jawam</strong> on Discord, who added the V1.1 machines and recipes and the 2D planner, because there was no good planner for Industrialist to be found, and no good calculator that was up to date.</p>
    <p>Found a problem? Tell jawamencad or jawam, not Pollywrath, who did not make the changes in this version.</p>
    <p className="muted">The public site counts visits with <Link to="https://www.goatcounter.com">GoatCounter</Link>, without cookies. It learns such things as the site you came from, your browser, country and screen size, never your designs.</p>
    <p className="muted">
      Unofficial, non-commercial fan tool, not affiliated with Mamytema Studios. Game names, recipes and values belong to them. Pictures and some
      values come from the <Link to="https://industrialist.miraheze.org">Industrialist Wiki</Link> (<Link to="https://creativecommons.org/licenses/by-nc-sa/4.0/">CC BY-NC-SA 4.0</Link>).
      The coal plant setup follows a <Link to="https://www.youtube.com/watch?v=eeT-B0NexpM">tutorial by Fizzy Gamer</Link>.
      Licences: <Link to="./LICENSE-calculator.txt">calculator</Link>, <Link to="./scip/THIRD_PARTY_LICENSES.txt">solver</Link>, <Link to="./licenses.md">other software</Link>.
    </p>
  </>
);
