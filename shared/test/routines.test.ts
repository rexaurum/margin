import { describe, expect, it } from 'vitest';
import { applyOp, describeHabit, doneDates, dueHabitReminder, habitDue, habitStreak, habitWeek, localToInstant, reviewMarkdown, reviewWeek, weekLabel, weekStart, weekSummary, type FocusSession, type Habit, type Kind, type Op, type RecordOf, type Store, type Task } from '../src';

const TZ = 'Australia/Sydney';
const at = '2026-11-01T00:00:00Z';
const today = '2026-12-07'; // Monday
const H = (f: Partial<Habit> = {}): Habit => ({ id: 'h', name: 'Run', days: [0, 1, 2, 3, 4, 5, 6], order: 1, createdAt: at, updatedAt: at, ...f });
const S = (...d: string[]) => new Set(d.map((x) => `2026-${x}`));

describe('habits', () => {
  it('counts a streak over scheduled days, without punishing an unfinished today', () => {
    expect(habitStreak(H(), S('12-04', '12-05', '12-06'), today)).toEqual({ count: 3, unit: 'day' });
    expect(habitStreak(H(), S('12-04', '12-05', '12-06', '12-07'), today).count).toBe(4);
    expect(habitStreak(H(), S('12-04', '12-06'), today).count).toBe(1);
    expect(habitStreak(H(), S('12-05'), today).count).toBe(0);
    expect(habitStreak(H(), new Set(), today).count).toBe(0);
    const mwf = H({ days: [1, 3, 5] });
    expect(habitStreak(mwf, S('11-30', '12-02', '12-04'), today).count).toBe(3); // the weekend doesn't count
  });
  it('handles "times a week"', () => {
    const h = H({ timesPerWeek: 2 });
    expect(habitStreak(h, S('11-24', '11-25', '12-01', '12-06'), today)).toEqual({ count: 2, unit: 'week' });
    expect(habitStreak(h, S('11-24', '11-25', '12-01'), today).count).toBe(0);
    expect(habitWeek(h, S('12-07', '12-08'), '2026-12-09')).toEqual({ done: 2, target: 2 });
    expect(habitDue(h, S('12-07', '12-08'), '2026-12-09')).toBe(false); // met, so it rests
    expect(habitDue(h, S('12-07', '12-08'), '2026-12-08')).toBe(true); // still shown as done
    expect(habitDue(h, S('12-07'), '2026-12-09')).toBe(true);
    expect(habitDue(H({ archived: true }), S(), today)).toBe(false);
  });
  it('describes and reminds', () => {
    expect([H(), H({ days: [5, 1, 2, 3, 4] }), H({ days: [0, 6] }), H({ days: [0, 3] }), H({ timesPerWeek: 3 })].map(describeHabit)).toEqual(['Every day', 'Weekdays', 'Weekends', 'Wed, Sun', '3 times a week']);
    const h = H({ time: '07:00' }), seven = localToInstant(today, '07:00', TZ);
    expect(dueHabitReminder(h, S(), seven - 1, TZ)).toBeNull();
    expect(dueHabitReminder(h, S(), seven, TZ)).toMatchObject({ at: seven, date: today });
    expect(dueHabitReminder(h, S('12-07'), seven, TZ)).toBeNull();
    expect(dueHabitReminder(H({ time: '07:00', days: [2] }), S(), seven, TZ)).toBeNull();
    expect(dueHabitReminder(H({ time: '07:00', updatedAt: new Date(seven + 3600_000).toISOString() }), S(), seven + 3600_000, TZ)).toBeNull(); // set after the time
  });
});

describe('focus time', () => {
  it('adds to the task once, and comes off when removed', () => {
    const m = new Map<string, any>();
    const store: Store = { get: <K extends Kind>(k: K, id: string) => m.get(k + id) as RecordOf<K>, put: (k, r) => { m.set(k + r.id, r); } };
    let n = 0;
    const op = (o: object) => applyOp(store, { opId: `o${n++}`, at, ...o } as Op);
    op({ t: 'put', kind: 'task', id: 'a', fields: { title: 'A', actualMin: 10 } });
    const put = { t: 'put', kind: 'focus', id: 'f', fields: { taskId: 'a', date: today, minutes: 25 } };
    op(put); op(put); // another device or a retry
    expect(store.get('task', 'a')!.actualMin).toBe(35);
    op({ t: 'delete', kind: 'focus', id: 'f' }); op({ t: 'delete', kind: 'focus', id: 'f' });
    expect(store.get('task', 'a')!.actualMin).toBe(10);
    op({ t: 'restore', kind: 'focus', id: 'f' });
    expect(store.get('task', 'a')!.actualMin).toBe(35);
    op({ t: 'put', kind: 'focus', id: 'g', fields: { taskId: 'missing', date: today, minutes: 5 } });
    expect(store.get('focus', 'g')!.minutes).toBe(5);
  });
});

describe('weekly review', () => {
  it('picks the week, and counts in local time', () => {
    expect([today, '2026-12-09', '2026-12-10', '2026-12-13'].map(reviewWeek)).toEqual(['2026-11-30', '2026-11-30', '2026-12-07', '2026-12-07']);
    expect(weekStart('2026-12-13')).toBe('2026-12-07');
    expect([weekLabel('2026-12-07'), weekLabel('2026-11-30')]).toEqual(['7 to 13 Dec 2026', '30 Nov to 6 Dec 2026']);
    const T = (title: string, completedAt: string | null, f: Partial<Task> = {}) => ({ id: title, title, completedAt, labels: [], priority: 4, order: 0, projectId: null, createdAt: at, updatedAt: at, ...f }) as Task;
    const F = (date: string, minutes: number, f = {}) => ({ id: date + minutes, date, minutes, startedAt: at, createdAt: at, updatedAt: at, ...f }) as FocusSession;
    const s = weekSummary({
      tasks: [T('Mon 7am', '2026-12-06T20:00:00Z'), T('Sunday night', '2026-12-06T12:00:00Z'), T('open', null), T('binned', '2026-12-08T00:00:00Z', { deletedAt: at })],
      focus: [F(today, 25), F('2026-12-08', 50), F('2026-12-14', 99), F(today, 10, { deletedAt: at })],
      habits: [H(), H({ id: 'new', name: 'Later', createdAt: '2027-01-01T00:00:00Z' })],
      habitDays: [{ id: 'h@x', habitId: 'h', date: today, done: true, createdAt: at, updatedAt: at }, { id: 'h@y', habitId: 'h', date: '2026-12-08', done: false, createdAt: at, updatedAt: at }],
    }, today, TZ);
    expect(s.completed.map((t) => t.title)).toEqual(['Mon 7am']);
    expect([s.focus, s.focusTotal]).toEqual([[25, 50, 0, 0, 0, 0, 0], 75]);
    expect(s.habits.map((h) => [h.habit.name, h.done, h.target])).toEqual([['Run', 1, 7]]);
    const md = reviewMarkdown(s, [], { well: 'Rested', focusOn: ['Ship it'] });
    expect(md).toContain('- Focused for 1h 15m\n- Run: 1 of 7\n## What went well\nRested\n## What matters next week\n- Ship it\n## Finished\n### Inbox\n- Mon 7am');
    expect(md).not.toContain('What to change');
    expect(doneDates([]).size).toBe(0);
  });
});
