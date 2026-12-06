// [[Links]] between notes go by title, so they stay readable in exports and
// assistants can write them. Renaming a note updates the links to it.

import { parseInline, plainText } from './inline';
import type { Block, Note } from './types';

/** characters that end a link can't be part of its title */
export const linkTitle = (title: string) => title.replace(/[[\]|\n]/g, ' ').replace(/\s+/g, ' ').trim();
const key = (title: string) => linkTitle(title).toLowerCase();

/** the note a link points to; the latest one if several share a title */
export function resolveNote(title: string, notes: Iterable<Note>): Note | undefined {
  const k = key(title);
  let best: Note | undefined;
  if (k) for (const n of notes) if (!n.deletedAt && key(n.title) === k && (!best || n.updatedAt > best.updatedAt)) best = n;
  return best;
}

export interface Backlink { note: Note; block: Block; snippet: string }
export function backlinksTo(note: Note, notes: Iterable<Note>): Backlink[] {
  const k = key(note.title);
  const out: Backlink[] = [];
  if (!k) return out;
  for (const n of notes) {
    if (n.deletedAt || n.id === note.id) continue;
    for (const b of n.blocks) {
      if (b.type === 'code' || !b.text.includes('[[')) continue;
      if (parseInline(b.text).some((s) => s.note && key(s.note) === k)) out.push({ note: n, block: b, snippet: b.type === 'table' ? 'In a table' : plainText(b.text).slice(0, 160) });
    }
  }
  return out.sort((a, b) => (b.note.updatedAt > a.note.updatedAt ? 1 : -1));
}

/** blocks whose links need a new title after a rename, by note */
export function renamedLinks(from: string, to: string, notes: Iterable<Note>): { note: Note; blocks: { block: Block; prev: Pick<Block, 'type' | 'text' | 'indent'> }[] }[] {
  const k = key(from), title = linkTitle(to);
  const all = [...notes];
  if (!k || !title || from === to || resolveNote(from, all)) return []; // another note still has the old title
  const out: ReturnType<typeof renamedLinks> = [];
  for (const n of all) {
    if (n.deletedAt) continue;
    const blocks = n.blocks.filter((b) => b.type !== 'code' && b.text.includes('[[')).flatMap((b) => {
      const text = b.text.replace(/\[\[([^[\]\n|]+)((?:\|[^[\]\n|]+)?)\]\]/g, (m, t, label) => (key(t) === k ? `[[${title}${label}]]` : m));
      return text === b.text ? [] : [{ block: { ...b, text }, prev: { type: b.type, text: b.text, indent: b.indent } }];
    });
    if (blocks.length) out.push({ note: n, blocks });
  }
  return out;
}

/** matches for the [[ picker, best first */
export function suggestNotes(query: string, notes: Iterable<Note>, exceptId: string, limit = 6): Note[] {
  const q = key(query);
  return [...notes].filter((n) => !n.deletedAt && n.id !== exceptId && linkTitle(n.title) && key(n.title).includes(q))
    .sort((a, b) => Number(key(b.title).startsWith(q)) - Number(key(a.title).startsWith(q)) || (b.updatedAt > a.updatedAt ? 1 : -1)).slice(0, limit);
}
