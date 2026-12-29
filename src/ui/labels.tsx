import type { DataStatus, PartDef } from '../engine/types';

const STATUS: Record<DataStatus, [label: string, help: string]> = {
  verified: ['Verified', 'Measured or confirmed in game.'],
  'from-wiki': ['From wiki', 'Taken from the wiki or the calculator. Not measured in game.'],
  incomplete: ['Incomplete', 'Its connections are not mapped yet, so it cannot be connected. Use Edit data to add them.'],
  edited: ['Edited', 'Changed by you.'],
};

export const Status = ({ def }: { def: PartDef }) => {
  const [label, help] = STATUS[def.dataStatus];
  return <span className={`status ${def.dataStatus}`} title={help}>{label}</span>;
};

export const money = (n: number) => (Number.isFinite(n) ? `$${n.toLocaleString('en-US')}` : 'Not for sale');
export const plural = (n: number, word: string) => `${n.toLocaleString('en-US')} ${word}${n === 1 ? '' : 's'}`;

const short = (n: number, units: string[]) => { let i = 0; while (Math.abs(n) >= 1000 && i < units.length - 1) { n /= 1000; i++; } return `${n.toLocaleString('en-US', { maximumFractionDigits: 2 })}${units[i]}`; };
/** Power per second, in the units the game shows. */
export const power = (n: number) => short(n, [' MF/s', ' kMF/s', ' MMF/s', ' GMF/s']);
export const rate = (perSecond: number, perMinute: boolean) => { const n = perSecond * (perMinute ? 60 : 1); return `${n.toLocaleString('en-US', n !== 0 && Math.abs(n) < 0.01 ? { maximumSignificantDigits: 2 } : { maximumFractionDigits: 2 })}/${perMinute ? 'min' : 's'}`; };
export const temperature = (t: number) => `${t.toLocaleString('en-US', { maximumFractionDigits: 1 })} °C`;
