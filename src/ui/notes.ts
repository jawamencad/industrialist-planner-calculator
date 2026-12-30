export interface Item { text: string; items: Item[] }
export type Block = { kind: 'heading' | 'text'; text: string } | { kind: 'list'; items: Item[] };
export interface Release { title: string; blocks: Block[] }

/** Reads CHANGELOG.md: versions with headings, paragraphs and lists, where a line can go on in the next one. */
export function readNotes(source: string): Release[] {
  const releases: Release[] = [];
  let text: { text: string } | null = null;
  for (const line of source.split(/\r?\n/)) {
    const release = releases.at(-1), last = release?.blocks.at(-1), item = /^( *)- (.*)$/.exec(line);
    if (line.startsWith('## ')) { releases.push({ title: line.slice(3), blocks: [] }); text = null; }
    else if (!release) continue;
    else if (!line.trim()) text = null;
    else if (line.startsWith('### ')) { release.blocks.push({ kind: 'heading', text: line.slice(4) }); text = null; }
    else if (item) {
      const entry: Item = { text: item[2]!, items: [] }, parent = item[1] && last?.kind === 'list' ? last.items.at(-1) : undefined;
      if (parent) parent.items.push(entry); else if (last?.kind === 'list') last.items.push(entry); else release.blocks.push({ kind: 'list', items: [entry] });
      text = entry;
    } else if (text) text.text += ` ${line.trim()}`;
    else { const block = { kind: 'text' as const, text: line.trim() }; release.blocks.push(block); text = block; }
  }
  return releases;
}

/** A time as in CHANGELOG.md, for example "29 December 2026, 6:24 PM PST". In summer it says PDT. */
export const pacific = (time: string): string => {
  const at = new Date(time), zone = { timeZone: 'America/Los_Angeles' };
  return `${at.toLocaleDateString('en-GB', { ...zone, day: 'numeric', month: 'long', year: 'numeric' })}, ${at.toLocaleTimeString('en-US', { ...zone, hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }).replace(/\s/g, ' ')}`;
};
