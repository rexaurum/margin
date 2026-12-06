import { describe, expect, it } from 'vitest';
import {
  applyOp, instantToLocal, localToInstant, mergeBlocks, parseQuickAdd, reminderInstant, splitUtterance,
  todayView, type Kind, type Note, type Op, type RecordOf, type Store, type Task,
} from '../src';

// 2026-12-04 is a Friday
const ctx = { today: '2026-12-04', locale: 'en-AU', projects: [{ id: 'p_clients', name: 'Clients' }] };

class Mem implements Store {
  m = new Map<string, any>();
  get<K extends Kind>(k: K, id: string) { return this.m.get(`${k}:${id}`) as RecordOf<K> | undefined; }
  put<K extends Kind>(k: K, r: RecordOf<K>) { this.m.set(`${k}:${r.id}`, structuredClone(r)); }
  all(k: Kind) { return [...this.m.entries()].filter(([key]) => key.startsWith(k + ':')).map(([, v]) => v); }
}
const at = (s: string) => new Date(s).toISOString();

describe('quick add', () => {
  it('parses the invoice example as one weekly task', () => {
    const p = parseQuickAdd('Send invoice every Friday at 9am #Clients @finance p1', ctx);
    expect(p.title).toBe('Send invoice');
    expect(p.recurrence).toMatchObject({ freq: 'week', byDay: [5], mode: 'fixed' });
    expect(p.time).toBe('09:00');
    expect(p.date).toBe('2026-12-04');
    expect(p.projectId).toBe('p_clients');
    expect(p.labels).toEqual(['finance']);
    expect(p.priority).toBe(1);
  });

  it('separates scheduled work, duration and deadline', () => {
    const p = parseQuickAdd('Block 45 min tomorrow at 2pm to edit the video, deadline Friday', ctx);
    expect(p.title).toBe('Edit the video');
    expect(p.date).toBe('2026-12-05');
    expect(p.time).toBe('14:00');
    expect(p.durationMin).toBe(45);
    expect(p.deadline).toBe('2026-12-04'); // today is Friday
  });

  it('honours self-corrections', () => {
    const p = parseQuickAdd('Call the printer Tuesday, actually Thursday', ctx);
    expect(p.title).toBe('Call the printer');
    expect(p.date).toBe('2026-12-10');
  });

  it('does not invent dates or contacts from prose', () => {
    const a = parseQuickAdd('Export a portrait cut after the photos are ready', ctx);
    expect(a.date).toBeUndefined();
    expect(a.deadline).toBeUndefined();
    expect(a.title).toBe('Export a portrait cut after the photos are ready');
    const b = parseQuickAdd('Ask Shirlyn to choose the photos by Friday', ctx);
    expect(b.title).toBe('Ask Shirlyn to choose the photos');
    expect(b.deadline).toBe('2026-12-04');
    expect(b.date).toBeUndefined();
    const c = parseQuickAdd('Use the acoustic take for the opening', ctx);
    expect(c.tokens).toHaveLength(0);
  });

  it('lets a phrase stay literal', () => {
    const p = parseQuickAdd('Watch Friday Night Lights', ctx);
    expect(p.date).toBe('2026-12-04');
    const lit = parseQuickAdd('Watch Friday Night Lights', { ...ctx, literal: [[p.tokens[0].start, p.tokens[0].end]] });
    expect(lit.date).toBeUndefined();
    expect(lit.title).toBe('Watch Friday Night Lights');
  });

  it('understands completion-relative recurrence and locale dates', () => {
    const p = parseQuickAdd('Water the ferns 3 days after I finish', ctx);
    expect(p.recurrence).toMatchObject({ freq: 'day', interval: 3, mode: 'after' });
    expect(parseQuickAdd('Dentist 5/1', ctx).date).toBe('2027-01-05');
    expect(parseQuickAdd('Dentist 5/1', { ...ctx, locale: 'en-US' }).date).toBe('2027-05-01');
    expect(parseQuickAdd('Pay rent every month on the 1st', ctx).recurrence).toMatchObject({ freq: 'month', monthDay: 1 });
  });

  it('splits a multi-task utterance', () => {
    expect(splitUtterance('Buy milk tomorrow. Call Ana on Monday and then book the venue')).toEqual([
      'Buy milk tomorrow', 'Call Ana on Monday', 'book the venue',
    ]);
  });
});

describe('recurrence and completion', () => {
  it('completing the invoice twice yields one completion and one next Friday', () => {
    const s = new Mem();
    const p = parseQuickAdd('Send invoice every Friday at 9am #Clients @finance p1', ctx);
    applyOp(s, { t: 'put', kind: 'task', id: 't1', opId: 'o1', at: at('2026-12-03T22:00:00Z'), fields: { title: p.title, date: p.date, time: p.time, tz: 'Australia/Sydney', recurrence: p.recurrence, projectId: p.projectId, labels: p.labels, priority: p.priority } });
    const done: Op = { t: 'complete', id: 't1', occurrence: '2026-12-04', opId: 'o2', at: at('2026-12-03T23:00:00Z') };
    applyOp(s, done);
    applyOp(s, done); // retried save
    applyOp(s, { ...done, opId: 'o3' }); // even a fresh op for the same occurrence
    const tasks = s.all('task') as Task[];
    expect(tasks.filter((t) => t.completedAt)).toHaveLength(1);
    const series = s.get('task', 't1')!;
    expect(series.date).toBe('2026-12-11');
    expect(series.projectId).toBe('p_clients');
    expect(series.priority).toBe(1);
  });

  it('keeps 9am Sydney at 9am local across a DST change', () => {
    // Sydney DST ends 5 April 2026 (AEDT +11 → AEST +10)
    const before = localToInstant('2026-04-03', '09:00', 'Australia/Sydney');
    const after = localToInstant('2026-04-10', '09:00', 'Australia/Sydney');
    expect(new Date(before).toISOString()).toBe('2026-04-02T22:00:00.000Z');
    expect(new Date(after).toISOString()).toBe('2026-04-09T23:00:00.000Z');
    expect(instantToLocal(after, 'Australia/Sydney').time).toBe('09:00');
  });

  it('skips missed fixed occurrences and supports undo', () => {
    const s = new Mem();
    applyOp(s, { t: 'put', kind: 'task', id: 't', opId: 'a', at: at('2026-11-01T00:00:00Z'), fields: { title: 'Weekly review', date: '2026-11-13', tz: 'Australia/Sydney', recurrence: { freq: 'week', interval: 1, byDay: [5], mode: 'fixed', anchor: '2026-11-13', text: 'every friday' } } });
    applyOp(s, { t: 'complete', id: 't', occurrence: '2026-11-13', opId: 'b', at: at('2026-12-02T01:00:00Z') });
    expect(s.get('task', 't')!.date).toBe('2026-12-04');
    applyOp(s, { t: 'reopen', id: 't@2026-11-13', opId: 'c', at: at('2026-12-02T01:01:00Z') });
    expect(s.get('task', 't')!.date).toBe('2026-11-13');
  });

  it('relative reminders follow the task, absolute ones stay', () => {
    const t = { date: '2026-12-07', time: '09:00', tz: 'Australia/Sydney' } as Task;
    const rel = { id: 'r1', type: 'relative' as const, minutesBefore: 15 };
    const abs = { id: 'r2', type: 'absolute' as const, at: new Date(localToInstant('2026-12-07', '08:00', 'Australia/Sydney')).toISOString() };
    const moved = { ...t, time: '10:00' };
    expect(instantToLocal(reminderInstant(moved, rel, 'UTC')!, 'Australia/Sydney').time).toBe('09:45');
    expect(instantToLocal(reminderInstant(moved, abs, 'UTC')!, 'Australia/Sydney').time).toBe('08:00');
  });
});

describe('notes ↔ tasks', () => {
  function anniversary() {
    const s = new Mem();
    const note: Partial<Note> = {
      title: 'Anniversary video',
      blocks: [
        { id: 'b1', type: 'p', text: 'Use the acoustic take for the opening' },
        { id: 'b2', type: 'p', text: 'Ask Shirlyn to choose the photos by Friday' },
        { id: 'b3', type: 'p', text: 'Export a portrait cut after the photos are ready' },
      ],
    };
    applyOp(s, { t: 'put', kind: 'note', id: 'n1', opId: 'x', at: at('2026-12-01T00:00:00Z'), fields: note });
    return s;
  }
  const convertOp = (opId: string): Op => ({
    t: 'convert', noteId: 'n1', opId, at: at('2026-12-01T00:01:00Z'),
    items: [
      { blockId: 'b2', fields: { title: 'Ask Shirlyn to choose the photos', deadline: '2026-12-04' } },
      { blockId: 'b3', fields: { title: 'Export a portrait cut after the photos are ready' } },
    ],
  });

  it('converts two lines once, links them, and keeps prose intact', () => {
    const s = anniversary();
    applyOp(s, convertOp('c1'));
    applyOp(s, convertOp('c1'));
    applyOp(s, convertOp('c2')); // reopening the preview and accepting again
    const tasks = s.all('task') as Task[];
    expect(tasks).toHaveLength(2);
    const n = s.get('note', 'n1')!;
    expect(n.blocks[0]).toMatchObject({ type: 'p', text: 'Use the acoustic take for the opening' });
    expect(n.blocks[1]).toMatchObject({ type: 'check', taskId: 'tb_b2', checked: false });
    expect(s.get('task', 'tb_b3')!.date ?? null).toBeNull();
    expect(s.get('task', 'tb_b2')!.source).toMatchObject({ noteId: 'n1', blockId: 'b2' });
    const { due } = todayView(tasks, '2026-12-04');
    expect(due.map((t) => t.id)).toEqual(['tb_b2']);
  });

  it('completing the task ticks the note, ticking the note completes the task', () => {
    const s = anniversary();
    applyOp(s, convertOp('c1'));
    applyOp(s, { t: 'complete', id: 'tb_b2', opId: 'd', at: at('2026-12-04T01:00:00Z') });
    expect(s.get('note', 'n1')!.blocks[1].checked).toBe(true);
    applyOp(s, { t: 'checkBlock', noteId: 'n1', blockId: 'b3', checked: true, opId: 'e', at: at('2026-12-04T01:01:00Z') });
    expect(s.get('task', 'tb_b3')!.completedAt).toBeTruthy();
    applyOp(s, { t: 'reopen', id: 'tb_b2', opId: 'f', at: at('2026-12-04T01:02:00Z') });
    expect(s.get('note', 'n1')!.blocks[1].checked).toBe(false);
  });

  it('deleting the source paragraph keeps the task and its excerpt', () => {
    const s = anniversary();
    applyOp(s, convertOp('c1'));
    const n = s.get('note', 'n1')!;
    applyOp(s, { t: 'put', kind: 'note', id: 'n1', opId: 'g', at: at('2026-12-02T00:00:00Z'), fields: { blocks: n.blocks.filter((b) => b.id !== 'b2') } });
    expect(s.get('task', 'tb_b2')!.source!.excerpt).toBe('Ask Shirlyn to choose the photos by Friday');
  });
});

describe('note merge', () => {
  const b = (id: string, text: string) => ({ id, type: 'p' as const, text });
  it('merges edits to different blocks and preserves conflicting ones', () => {
    const base = [b('1', 'alpha'), b('2', 'beta'), b('3', 'gamma')];
    const ours = [b('1', 'alpha ONE'), b('2', 'beta'), b('3', 'gamma mine')];
    const theirs = [b('1', 'alpha'), b('2', 'beta TWO'), b('3', 'gamma theirs'), b('4', 'delta')];
    const m = mergeBlocks(base, ours, theirs);
    expect(m.blocks.map((x) => x.text)).toEqual(['alpha ONE', 'beta TWO', 'gamma theirs', 'gamma mine', 'delta']);
    expect(m.conflicts).toBe(1);
  });
});

describe('block patches', () => {
  it('two offline devices editing different and same blocks lose nothing', async () => {
    const { applyNotePatch, diffNote } = await import('../src');
    const base: Note = { id: 'n', title: 'Plan', tags: [], createdAt: '', updatedAt: '', blocks: [
      { id: 'a', type: 'p', text: 'one' }, { id: 'b', type: 'p', text: 'two' }] };
    const devA = diffNote(base, { title: 'Plan', blocks: [{ id: 'a', type: 'p', text: 'one A' }, base.blocks[1]] })!;
    const devB = diffNote(base, { title: 'Plan', blocks: [{ id: 'a', type: 'p', text: 'one B' }, { id: 'b', type: 'p', text: 'two B' }, { id: 'c', type: 'p', text: 'three B' }] })!;
    let s = applyNotePatch(base, devA).note;
    const r = applyNotePatch(s, devB);
    s = r.note;
    expect(s.blocks.map((b) => b.text)).toEqual(['one A', 'one B', 'two B', 'three B']);
    expect(s.blocks[1].conflictOf).toBe('a');
    expect(r.conflicts).toBe(1);
    // replaying an already-applied patch is a no-op
    expect(applyNotePatch(s, devB).changed).toBe(false);
    // consecutive edits from one device never conflict with themselves
    const e1 = diffNote(base, { title: 'Plan', blocks: [{ id: 'a', type: 'p', text: 'on' }, base.blocks[1]] })!;
    const mid = applyNotePatch(base, e1).note;
    const e2 = diffNote(mid, { title: 'Plan', blocks: [{ id: 'a', type: 'p', text: 'one more' }, base.blocks[1]] })!;
    expect(applyNotePatch(applyNotePatch(base, e1).note, e2).conflicts).toBe(0);
  });
});

describe('today view', () => {
  it('counts a task finished early in the morning as done today in the local zone', () => {
    const t = { id: 'a', title: 'Run', date: '2026-12-07', labels: [], priority: 4, order: 0, projectId: null, createdAt: '', updatedAt: '', completedAt: '2026-12-06T19:48:00Z' } as Task;
    expect(todayView([t], '2026-12-07', undefined, 'Australia/Sydney').doneToday).toHaveLength(1);
    expect(todayView([t], '2026-12-08', undefined, 'Australia/Sydney').doneToday).toHaveLength(0);
  });
});
