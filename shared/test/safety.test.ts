import { describe, expect, it } from 'vitest';
import { applyNotePatch, applyOp, diffNote, mergeBlocks, todayView, type Block, type Kind, type Note, type Op, type RecordOf, type Store, type Task } from '../src';

const at = '2026-12-07T00:00:00.000Z';
const B = (id: string, text: string): Block => ({ id, type: 'p', text });
const N = (...blocks: Block[]): Note => ({ id: 'n', title: 'T', blocks, tags: [], createdAt: at, updatedAt: at });
const edit = (base: Note, ...blocks: Block[]) => diffNote(base, { title: 'T', blocks })!;
const texts = (n: Note) => n.blocks.map((b) => b.text);

describe('notes never drop an edit', () => {
  it('keeps every version when three devices change one line', () => {
    const base = N(B('a', 'base'), B('z', 'end'));
    const patches = ['one', 'two', 'three'].map((t) => edit(base, B('a', t), B('z', 'end')));
    let n = base;
    for (const p of patches) n = applyNotePatch(n, p).note;
    expect(texts(n)).toEqual(['one', 'two', 'three', 'end']);
    for (const p of patches) n = applyNotePatch(n, p).note; // all sent again
    expect(texts(n)).toEqual(['one', 'two', 'three', 'end']);
    expect(new Set(n.blocks.map((b) => b.id)).size).toBe(4);
  });
  it('carries on in one copy while someone keeps typing in a clash', () => {
    const base = N(B('a', 'base'));
    let n = applyNotePatch(base, edit(base, B('a', 'theirs'))).note;
    const mine = edit(base, B('a', 'mi')), more = edit(N(B('a', 'mi')), B('a', 'mine'));
    n = applyNotePatch(n, mine).note; n = applyNotePatch(n, more).note; n = applyNotePatch(n, more).note;
    expect(texts(n)).toEqual(['theirs', 'mine']);
  });
  it('sends only what was typed, so lines added meanwhile survive', () => {
    const base = N(B('a', 'A'), B('b', 'B'));
    const now = N(B('a', 'A'), B('b', 'B changed'), B('c', 'C added'));
    expect(texts(applyNotePatch(now, edit(base, B('a', 'A typed'), B('b', 'B'))).note)).toEqual(['A typed', 'B changed', 'C added']);
  });
  it('gives an emptied note the same line everywhere, and distinct merge copies', () => {
    const one = N(B('a', 'x')), p = { remove: [{ id: 'a', prev: B('a', 'x') }] };
    expect(applyNotePatch(one, p).note.blocks).toEqual(applyNotePatch(one, p).note.blocks);
    const m1 = mergeBlocks([B('a', '0')], [B('a', '1')], [B('a', '2')]).blocks, m2 = mergeBlocks([B('a', '0')], [B('a', '3')], [B('a', '2')]).blocks;
    expect(m1[1].id).not.toBe(m2[1].id);
  });
});

describe('repeating tasks', () => {
  it('can be ticked again after undo, but not by a late copy of the first tick', () => {
    const m = new Map<string, any>();
    const store: Store = { get: <K extends Kind>(k: K, id: string) => m.get(k + id) as RecordOf<K>, put: (k, r) => { m.set(k + r.id, r); } };
    let n = 0;
    const op = (min: number, o: object) => applyOp(store, { opId: `o${n++}`, at: new Date(Date.parse(at) + min * 60_000).toISOString(), ...o } as Op, { tz: 'UTC' });
    const date = () => store.get('task', 'd')!.date;
    const done = { t: 'complete', id: 'd', occurrence: '2026-12-07' }, undo = { t: 'reopen', id: 'd@2026-12-07' };
    op(0, { t: 'put', kind: 'task', id: 'd', fields: { title: 'D', date: '2026-12-07', recurrence: { freq: 'day', interval: 1, mode: 'fixed', text: 'every day' } } });
    op(1, done); op(5, undo); op(6, undo);
    expect(date()).toBe('2026-12-07');
    op(2, done); // made before the undo, arrived after
    expect(date()).toBe('2026-12-07');
    op(9, done); op(10, done);
    expect(date()).toBe('2026-12-08');
    expect(store.get('task', 'd@2026-12-07')).toMatchObject({ deletedAt: null, completedAt: new Date(Date.parse(at) + 9 * 60_000).toISOString() });
    op(11, undo);
    expect(date()).toBe('2026-12-07');
  });
});

it('shows a missed deadline even when the work is planned for later', () => {
  const T = (id: string, date: string | null, deadline: string | null) => ({ id, title: id, date, deadline, labels: [], priority: 4, order: 0, projectId: null, createdAt: at, updatedAt: at }) as Task;
  const v = todayView([T('late', '2026-12-08', '2026-12-06'), T('today', '2026-12-07', '2026-12-06'), T('old', null, '2026-12-06'), T('fine', '2026-12-08', '2026-12-09')], '2026-12-07');
  expect([v.missed, v.due, v.overdue].map((l) => l.map((t) => t.id))).toEqual([['late'], ['today'], ['old']]);
});
