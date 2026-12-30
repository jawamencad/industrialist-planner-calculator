/** The site code at GoatCounter, as in CODE.goatcounter.com. Without one, nothing is counted, shown or sent. */
const CODE = 'jawamencad';
/** Only the public site counts, not a copy on somebody's own computer or site. */
const HOST = 'jawamencad.github.io';

export const counts = (host: string) => host === HOST;
/** Where the number comes from. The user's own computer shows it too, without counting. */
export const counterFor = (host: string, code = CODE) => (code && (counts(host) || host === 'localhost') ? `https://${code}.goatcounter.com` : null);

const HOUR = 3_600_000;
/**
 * A day long before the site existed, another one each hour. GoatCounter keeps its answer for each start day, and the one
 * without a day stayed at 0 for hours after the first visits. All of these days give every visit there is.
 */
export const since = (now: number) => new Date(Date.UTC(2010, 0, 1 + (Math.floor(now / HOUR) % 3650))).toISOString().slice(0, 10);

/** The number of visits so far, as text like "1,234". Null when it cannot be had, for example before the first visit. */
export async function readVisits(counter: string, get: typeof fetch = fetch, now = Date.now()): Promise<string | null> {
  try {
    const answer = await get(`${counter}/counter/TOTAL.json?start=${since(now)}`);
    if (!answer.ok) return null;
    const { count } = (await answer.json()) as { count?: unknown };
    // Thousands may be separated by a comma, a point or a space.
    return typeof count === 'string' && /^\d[\d.,\s]*$/.test(count) ? count : null;
  } catch { return null; }
}

let counted = false;
/** Counts this visit once. This version of the script never changes, and the browser refuses it if it does. */
export function countVisit(counter: string) {
  if (counted) return;
  counted = true;
  // The designs have no address of their own, so everything is one page.
  Object.assign(window, { goatcounter: { path: '/', no_events: true } });
  const script = Object.assign(document.createElement('script'), { async: true, src: 'https://gc.zgo.at/count.v5.js', crossOrigin: 'anonymous', integrity: 'sha384-atnOLvQb9t+jTSipvd75X2yginT4PjVbqDdlJAmxMm+wYElFmeR6EmLP5bYeoRVQ' });
  script.dataset.goatcounter = `${counter}/count`;
  document.head.append(script);
}
