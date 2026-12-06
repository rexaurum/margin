// Formatting inside a line, stored as Markdown: **bold**, *italic*, ~~struck~~,
// `code`, [text](link) and [[note title]].

export type Mark = 'b' | 'i' | 's';
export interface Seg {
  /** where this text starts in the source, so a tap can place the caret */
  start: number;
  text: string;
  marks: Mark[];
  code?: boolean;
  href?: string;
  /** title of a linked note */
  note?: string;
}

const MAX = 20_000; // longer lines stay plain
const word = /[\p{L}\p{N}]/u;

export function safeHref(u: string): string | null {
  return /^(https?:\/\/|mailto:|tel:)\S+$/i.test(u) ? u : null;
}

export function parseInline(src: string): Seg[] {
  const out: Seg[] = [];
  const plain = (start: number, text: string, marks: Mark[], extra: Partial<Seg> = {}) => { if (text) out.push({ start, text, marks, ...extra }); };
  const walk = (s: string, base: number, marks: Mark[], link?: string) => {
    let from = 0;
    let i = 0;
    const take = (len: number, fn: () => void) => { plain(base + from, s.slice(from, i), marks, link ? { href: link } : {}); fn(); i += len; from = i; };
    while (i < s.length) {
      const c = s[i];
      let m: RegExpExecArray | null;
      if (!'\\`[*_~h'.includes(c)) { i++; continue; }
      const rest = s.slice(i);
      const prev = i ? s[i - 1] : '';
      if (c === '\\' && /^\\[\\`*_~[\]]/.test(rest)) { take(1, () => {}); i++; continue; }
      if (c === '`' && (m = /^`([^`\n]+)`/.exec(rest))) { const t = m[1]; take(m[0].length, () => plain(base + i + 1, t, marks, { code: true })); continue; }
      if (c === '[' && !link) {
        if ((m = /^\[\[([^[\]\n|]+)(?:\|([^[\]\n|]+))?\]\]/.exec(rest)) && m[1].trim()) {
          const [all, title, label] = m;
          take(all.length, () => plain(base + i + 2 + (label ? title.length + 1 : 0), label || title, marks, { note: title.trim() }));
          continue;
        }
        if ((m = /^\[([^\]\n]+)\]\(([^()\s]+(?:\([^()\s]*\)[^()\s]*)?)\)/.exec(rest)) && safeHref(m[2])) { const [all, label, href] = m; take(all.length, () => walk(label, base + i + 1, marks, href)); continue; }
      }
      if (c === '*' && !marks.includes('b') && (m = /^\*\*(\S(?:[^\n]*?\S)?)\*\*(?!\*)/.exec(rest))) { const t = m[1]; take(m[0].length, () => walk(t, base + i + 2, [...marks, 'b'], link)); continue; }
      if (c === '~' && !marks.includes('s') && (m = /^~~(\S(?:[^\n]*?\S)?)~~/.exec(rest))) { const t = m[1]; take(m[0].length, () => walk(t, base + i + 2, [...marks, 's'], link)); continue; }
      // single marks only between words, so 2*3*4 and snake_case stay as typed
      if ((c === '*' || c === '_') && !marks.includes('i') && !word.test(prev) && prev !== c
        && (m = (c === '*' ? /^\*([^\s*](?:(?:[^*\n]|\*\*)*?[^\s*])?)\*(?![*\p{L}\p{N}])/u : /^_([^\s_](?:[^_\n]*?[^\s_])?)_(?![_\p{L}\p{N}])/u).exec(rest))) { const t = m[1]; take(m[0].length, () => walk(t, base + i + 1, [...marks, 'i'], link)); continue; }
      if (c === 'h' && !link && !word.test(prev) && (m = /^https?:\/\/[^\s<>]+/.exec(rest))) {
        let u = m[0].replace(/[.,;:!?'"*_~]+$/, '');
        if (u.endsWith(')') && !u.includes('(')) u = u.slice(0, -1);
        if (u.length > 10) { take(u.length, () => plain(base + i, u, marks, { href: u })); continue; }
      }
      i++;
    }
    plain(base + from, s.slice(from), marks, link ? { href: link } : {});
  };
  if (src.length > MAX) return src ? [{ start: 0, text: src, marks: [] }] : [];
  walk(src, 0, []);
  return out;
}

/** the words without the formatting; used for task titles and previews */
export const plainText = (src: string) => parseInline(src).map((s) => s.text).join('');
export const hasInline = (src: string) => { const p = parseInline(src); return p.length > 1 || (p.length === 1 && (p[0].text !== src || !!p[0].href)); };

export const MARKS = { b: '**', i: '*', s: '~~', code: '`' } as const;

/** add or remove a mark around the selection, or the word at the caret */
export function toggleMark(text: string, start: number, end: number, kind: keyof typeof MARKS): { text: string; start: number; end: number } {
  const m = MARKS[kind], n = m.length;
  if (start === end) {
    while (start > 0 && word.test(text[start - 1])) start--;
    while (end < text.length && word.test(text[end])) end++;
  }
  while (start < end && /\s/.test(text[start])) start++;
  while (end > start && /\s/.test(text[end - 1])) end--;
  const run = (s: string) => s.length - s.replace(/^\*+/, '').length;
  const before = text.slice(0, start), after = text.slice(end), inner = text.slice(start, end);
  // "*" also appears inside "**", so count the stars instead of matching one
  const stars = Math.min(run([...before].reverse().join('')), run(after));
  const outside = m[0] === '*' ? (kind === 'b' ? stars >= 2 : stars === 1 || stars === 3) : before.endsWith(m) && after.startsWith(m);
  if (inner && outside) return { text: before.slice(0, -n) + inner + after.slice(n), start: start - n, end: end - n };
  const lead = run(inner), trail = run([...inner].reverse().join(''));
  const inStars = Math.min(lead, trail);
  const inside = inner.length > 2 * n && (m[0] === '*' ? (kind === 'b' ? inStars >= 2 : inStars === 1 || inStars === 3) : inner.startsWith(m) && inner.endsWith(m));
  if (inside) return { text: before + inner.slice(n, -n) + after, start, end: end - 2 * n };
  return { text: before + m + inner + m + after, start: start + n, end: end + n };
}

// --- tables -------------------------------------------------------------------
export function parseTable(text: string): string[][] {
  const rows = text.split('\n').filter((l) => l.trim()).map((l) => l.trim().replace(/^\|/, '').replace(/(^|[^\\])\|$/, '$1').split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|')));
  const body = rows.filter((r, i) => !(i === 1 && r.every((c) => /^:?-+:?$/.test(c))));
  const w = Math.max(1, ...body.map((r) => r.length));
  return (body.length ? body : [['']]).map((r) => [...r, ...Array(w - r.length).fill('')]);
}
export function formatTable(rows: string[][]): string {
  const line = (r: string[]) => `| ${r.map((c) => c.replace(/\s*\n\s*/g, ' ').replace(/\|/g, '\\|')).join(' | ')} |`;
  return [line(rows[0]), line(rows[0].map(() => '---')), ...rows.slice(1).map(line)].join('\n');
}
export const EMPTY_TABLE = formatTable([['', ''], ['', '']]);
