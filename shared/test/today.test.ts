import { describe, expect, it } from 'vitest';
import { applyOp, findSlots, fromMin, localToInstant, upNext, type Kind, type Op, type RecordOf, type SlotQuery, type Store, type Task } from '../src';

const TZ = 'Australia/Sydney', today = '2026-12-07';
const Q = (f: Partial<SlotQuery> = {}): SlotQuery => ({ duration: 60, from: today, days: 14, start: 480, end: 1260, tz: TZ, now: localToInstant(today, '09:07', TZ), count: 3, ...f });
const B = (date: string, a: string, b: string) => { const m = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3)); return { date, startMin: m(a), endMin: m(b) }; };
const show = (busy: Parameters<typeof findSlots>[0], f: Partial<SlotQuery> = {}) => findSlots(busy, Q(f)).map((s) => `${s.date.slice(8)} ${fromMin(s.startMin)}`);

describe('finding time', () => {
  it('starts after now and offers a spread on a free day', () => {
    expect(show([])).toEqual(['07 09:15', '07 11:45', '07 14:15']);
    expect(show([], { from: '2026-12-01' })[0]).toBe('07 09:15'); // never in the past
  });
  it('fits around events, overlaps and odd ends, one per gap first', () => {
    expect(show([B(today, '10:00', '11:20'), B(today, '11:00', '12:00'), B(today, '13:00', '14:05')])).toEqual(['07 12:00', '07 14:15', '07 16:45']);
    expect(show([B(today, '08:00', '09:30'), B(today, '10:15', '20:30')], { duration: 45 })).toEqual(['07 09:30', '08 08:00', '08 10:30']);
  });
  it('moves to later days, ignores all-day items, and gives up honestly', () => {
    expect(show([B(today, '00:00', '24:00'), { date: '2026-12-08', startMin: null, endMin: 0 }], { count: 1 })).toEqual(['08 08:00']);
    expect(show([], { duration: 800 })).toEqual([]);
    expect(show([], { days: 1, now: localToInstant(today, '20:30', TZ) })).toEqual([]);
    expect(show([], { end: 600, duration: 30, count: 1, now: localToInstant(today, '23:58', TZ) })).toEqual(['08 08:00']);
  });
});

describe('up next', () => {
  const at = '2026-12-07T00:00:00.000Z';
  const T = (id: string, nextAt: string | null, f: Partial<Task> = {}) => ({ id, title: id, nextAt, labels: [], priority: 4, order: 0, projectId: null, createdAt: at, updatedAt: at, ...f }) as Task;
  const pick = (...l: Task[]) => upNext(l, today, TZ, new Set(['arch']))?.id;
  it('is the latest choice that is still open', () => {
    const later = '2026-12-07T01:00:00.000Z';
    expect(pick(T('a', at), T('b', later), T('c', null))).toBe('b'); // two devices chose
    expect(pick(T('a', at), T('b', later, { completedAt: later }))).toBe('a');
    expect(pick(T('a', at, { projectId: 'arch' }), T('b', at, { deletedAt: at }))).toBeUndefined();
    expect(pick(T('a', at, { date: '2026-12-09' }))).toBeUndefined(); // moved to another day
    expect(pick(T('a', at, { date: '2026-12-01' }))).toBe('a');
  });
  it('lets go when a repeating task is done', () => {
    const m = new Map<string, any>([['taskr', T('r', at, { date: today, recurrence: { freq: 'day', interval: 1, mode: 'fixed', text: 'every day' } })]]);
    const store: Store = { get: <K extends Kind>(k: K, id: string) => m.get(k + id) as RecordOf<K>, put: (k, r) => { m.set(k + r.id, r); } };
    applyOp(store, { t: 'complete', id: 'r', occurrence: today, opId: 'o', at } as Op, { tz: TZ });
    expect([...m.values()].map((t) => t.nextAt)).toEqual([null, null]);
  });
});
