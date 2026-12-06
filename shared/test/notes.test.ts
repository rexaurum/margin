import { describe, expect, it } from 'vitest';
import { applyNotePatch, applyOp, backlinksTo, blocksToMarkdown, diffNote, formatTable, hasInline, listNumbers, markdownToBlocks, parseInline, parseTable, plainText, renamedLinks, resolveNote, suggestNotes, toggleMark, type Block, type Kind, type Note, type Op, type RecordOf, type Store } from '../src';

const at = '2026-12-01T00:00:00Z';
const N = (id: string, title: string, ...lines: string[]): Note => ({ id, title, blocks: lines.map((text, i) => ({ id: `${id}${i}`, type: 'p', text })), tags: [], createdAt: at, updatedAt: at });
/** compact view of the parse: b(x) i(x) s(x) c(x) a(text>href) n(text>title) */
const show = (s: string) => parseInline(s).map((x) => {
  let t = x.code ? `c(${x.text})` : x.text;
  for (const m of [...x.marks].reverse()) t = `${m}(${t})`;
  return x.href ? `a(${t}>${x.href})` : x.note ? `n(${t}>${x.note})` : t;
}).join('');

describe('inline formatting', () => {
  it('reads marks, nesting, code and links', () => {
    expect(show('a **b** *c* _d_ ~~e~~ `f*g*`')).toBe('a b(b) i(c) i(d) s(e) c(f*g*)');
    expect(show('**bold *and italic* x**')).toBe('b(bold )b(i(and italic))b( x)');
    expect(show('***both***')).toBe('b(i(both))');
    expect(show('*it **b** x*')).toBe('i(it )i(b(b))i( x)');
    expect(show('[site](https://a.com/x_(y)) see https://b.com/q?a=1.')).toBe('a(site>https://a.com/x_(y)) see a(https://b.com/q?a=1>https://b.com/q?a=1).');
    expect(show('go to [[My Trip]] or [[My Trip|that one]]')).toBe('go to n(My Trip>My Trip) or n(that one>My Trip)');
  });
  it('leaves ordinary text alone', () => {
    for (const t of ['2*3*4 = 24', 'snake_case_name', '5 * 3 * 2', '** nope **', 'a * b', '[ ] todo', '[[]]', '~5 minutes~', 'unclosed **bold', '[x](javascript:alert(1))', '[[a\nb]]']) { expect(plainText(t)).toBe(t); expect(hasInline(t)).toBe(false); }
    expect(plainText('\\*not italic\\*')).toBe('*not italic*');
  });
  it('keeps source positions, so taps land in the right place', () => {
    const src = 'x **bold** [l](https://a.com) [[T|lab]] `c`';
    for (const s of parseInline(src)) expect(src.slice(s.start, s.start + s.text.length)).toBe(s.text);
  });
  it('stays fast on hostile input', () => {
    const t = Date.now();
    for (const c of ['*', '**a', '[[', '[', '_a ', '`', '~~']) parseInline(c.repeat(5000));
    expect(Date.now() - t).toBeLessThan(3000);
  });
  it('toggles marks on a selection or the word at the caret', () => {
    const on = toggleMark('say hello now', 4, 9, 'b');
    expect(on).toEqual({ text: 'say **hello** now', start: 6, end: 11 });
    expect(toggleMark(on.text, on.start, on.end, 'b')).toEqual({ text: 'say hello now', start: 4, end: 9 });
    expect(toggleMark('say **hello** now', 4, 13, 'b').text).toBe('say hello now');
    expect(toggleMark('say hello now', 6, 6, 'i').text).toBe('say *hello* now');
    const both = toggleMark(on.text, on.start, on.end, 'i');
    expect(both.text).toBe('say ***hello*** now');
    expect(toggleMark(both.text, both.start, both.end, 'b').text).toBe('say *hello* now');
    expect(toggleMark(both.text, both.start, both.end, 'i').text).toBe('say **hello** now');
    expect(toggleMark('a  ', 3, 3, 's')).toEqual({ text: 'a  ~~~~', start: 5, end: 5 });
  });
});

describe('Markdown', () => {
  it('round-trips lists, tables, rules and code', () => {
    const md = ['# Trip', '', 'Intro **bold** [[Other]]', '', '---', '', '1. One', '    - inner', '        - [x] deep', '    - back', '2. Two', '- b', '', '| A | B \\| C |', '| --- | --- |', '| 1 |  |', '', 'after', '```', '| not | table |', '```', ''].join('\n');
    const a = markdownToBlocks(md);
    expect(a.blocks.map((b) => [b.type, b.indent || 0])).toEqual([['p', 0], ['divider', 0], ['number', 0], ['bullet', 1], ['check', 2], ['bullet', 1], ['number', 0], ['bullet', 0], ['table', 0], ['p', 0], ['code', 0]]);
    expect(listNumbers(a.blocks).filter(Boolean)).toEqual([1, 2]);
    expect(blocksToMarkdown(a)).toBe(md);
  });
  it('reads two-space and tab nesting, and pads uneven tables', () => {
    expect(markdownToBlocks('- a\n  - b\n\t- c\n- d').blocks.map((b) => b.indent || 0)).toEqual([0, 1, 2, 0]);
    expect(parseTable('| a | b |\n|---|:-:|\n| 1 |')).toEqual([['a', 'b'], ['1', '']]);
    expect(parseTable(formatTable([['x|y', 'z'], ['', 'q']]))).toEqual([['x|y', 'z'], ['', 'q']]);
  });
});

describe('links between notes', () => {
  const notes = [N('a', 'Court plan', 'See [[budget]] and **[[Budget|the money]]**'), N('b', 'Budget', 'Back to [[Court plan]]'), N('c', 'Other', '`[[Budget]]`', 'none')];
  it('resolves, lists backlinks and suggests', () => {
    expect(resolveNote(' BUDGET ', notes)?.id).toBe('b');
    expect(resolveNote('nope', notes)).toBeUndefined();
    expect(backlinksTo(notes[1], notes).map((l) => [l.note.id, l.snippet])).toEqual([['a', 'See budget and the money']]);
    expect(suggestNotes('bud', notes, 'a').map((n) => n.id)).toEqual(['b']);
    expect(backlinksTo(N('z', ''), notes)).toEqual([]);
  });
  it('follows a rename, unless another note still has the old name', () => {
    const after = notes.map((n) => (n.id === 'b' ? { ...n, title: 'Costs [2027]' } : n));
    expect(renamedLinks('Budget', 'Costs [2027]', after).map((r) => r.blocks.map((b) => b.block.text))).toEqual([['See [[Costs 2027]] and **[[Costs 2027|the money]]**'], ['`[[Costs 2027]]`']]);
    expect(resolveNote('Costs 2027', after)?.id).toBe('b');
    expect(renamedLinks('Budget', 'Costs', [...after, N('d', 'budget')])).toEqual([]);
    expect(renamedLinks('Budget', '', after)).toEqual([]);
  });
});

describe('syncing new line types', () => {
  const note = { ...N('n', 'T'), blocks: [{ id: 'x', type: 'bullet', text: 'a' }, { id: 'y', type: 'bullet', text: 'b' }] as Block[] };
  it('syncs nesting and keeps both sides of a clash', () => {
    const mine = diffNote(note, { title: 'T', blocks: [note.blocks[0], { ...note.blocks[1], indent: 1 }] })!;
    const one = applyNotePatch(note, mine);
    expect([one.note.blocks[1].indent, one.conflicts]).toEqual([1, 0]);
    expect(applyNotePatch(one.note, mine).changed).toBe(false); // retry
    const theirs = diffNote(note, { title: 'T', blocks: [note.blocks[0], { ...note.blocks[1], text: 'B' }] })!;
    expect(applyNotePatch(one.note, theirs)).toMatchObject({ conflicts: 1 });
  });
  it('makes clean task titles from formatted lines', () => {
    const m = new Map<string, any>([['noten', { ...note, blocks: [{ id: 'x', type: 'p', text: 'Call **Ana** about [[Budget]]' }] }]]);
    const store: Store = { get: <K extends Kind>(k: K, id: string) => m.get(k + id) as RecordOf<K>, put: (k, r) => { m.set(k + r.id, r); } };
    applyOp(store, { t: 'convert', opId: 'o', at, noteId: 'n', items: [{ blockId: 'x', fields: {} }] } as Op);
    expect(store.get('task', 'tb_x')).toMatchObject({ title: 'Call Ana about Budget', source: { excerpt: 'Call Ana about Budget' } });
  });
});
