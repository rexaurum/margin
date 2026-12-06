// Habits, focus time and the numbers behind the weekly review.

import { addDays, diffDays, dow, formatDuration, instantToLocal, localToInstant, MONTHS, toDate, todayIn } from './dates';
import { groupTasks } from './filters';
import { EDIT_SLACK_MS, REMINDER_GRACE_MS, type DueReminder } from './reminders';
import type { FocusSession, Habit, HabitDay, Project, Task } from './types';

/** weeks run Monday to Sunday */
export const weekStart = (d: string) => addDays(d, -((dow(d) + 6) % 7));

export const habitDayId = (habitId: string, date: string) => `${habitId}@${date}`;
export function doneDates(days: Iterable<HabitDay>): Map<string, Set<string>> {
  const m = new Map<string, Set<string>>();
  for (const d of days) {
    if (!d.done || d.deletedAt) continue;
    const s = m.get(d.habitId) || new Set();
    s.add(d.date);
    m.set(d.habitId, s);
  }
  return m;
}
const NONE: ReadonlySet<string> = new Set();

export const isActive = (h: Habit) => !h.deletedAt && !h.archived;
export const onDay = (h: Habit, date: string) => !!h.timesPerWeek || !h.days.length || h.days.includes(dow(date));

/** done and wanted in the week holding `date` */
export function habitWeek(h: Habit, done: ReadonlySet<string> = NONE, date: string): { done: number; target: number } {
  const week = Array.from({ length: 7 }, (_, i) => addDays(weekStart(date), i));
  if (h.timesPerWeek) return { done: week.filter((d) => done.has(d)).length, target: h.timesPerWeek };
  const want = week.filter((d) => onDay(h, d));
  return { done: want.filter((d) => done.has(d)).length, target: want.length };
}

/** should it show today? a "3 times a week" habit rests once it's met */
export function habitDue(h: Habit, done: ReadonlySet<string> = NONE, today: string): boolean {
  if (!isActive(h)) return false;
  if (done.has(today)) return true;
  if (!h.timesPerWeek) return onDay(h, today);
  return habitWeek(h, done, today).done < h.timesPerWeek;
}

/** days (or weeks, for "times a week") in a row; today still open doesn't break it */
export function habitStreak(h: Habit, done: ReadonlySet<string> = NONE, today: string): { count: number; unit: 'day' | 'week' } {
  const first = [...done].sort()[0];
  let count = 0;
  if (h.timesPerWeek) {
    for (let w = weekStart(today); first && addDays(w, 6) >= first; w = addDays(w, -7)) {
      if (habitWeek(h, done, w).done >= h.timesPerWeek) count++;
      else if (w !== weekStart(today)) break;
    }
    return { count, unit: 'week' };
  }
  for (let d = today; first && d >= first; d = addDays(d, -1)) {
    if (!onDay(h, d)) continue;
    if (done.has(d)) count++;
    else if (d !== today) break;
  }
  return { count, unit: 'day' };
}

const DAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export function describeHabit(h: Habit): string {
  if (h.timesPerWeek) return h.timesPerWeek === 1 ? 'Once a week' : `${h.timesPerWeek} times a week`;
  const d = [...new Set(h.days)].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7));
  if (!d.length || d.length === 7) return 'Every day';
  if (d.join() === '1,2,3,4,5') return 'Weekdays';
  if (d.join() === '6,0') return 'Weekends';
  return d.map((x) => DAY[x]).join(', ');
}

export function dueHabitReminder(h: Habit, done: ReadonlySet<string> = NONE, now: number, tz: string): (DueReminder & { date: string }) | null {
  const date = todayIn(tz, now);
  if (!h.time || done.has(date) || !habitDue(h, done, date)) return null;
  const at = localToInstant(date, h.time, tz);
  if (at > now || now - at > REMINDER_GRACE_MS || (Date.parse(h.updatedAt) || 0) - at > EDIT_SLACK_MS) return null;
  return { key: `habit:${h.id}:${at}`, at, date };
}

// --- weekly review -------------------------------------------------------------
export interface WeekSummary {
  from: string; to: string;
  completed: Task[];
  /** minutes for each of the seven days */
  focus: number[];
  focusTotal: number;
  habits: { habit: Habit; done: number; target: number }[];
}

export function weekSummary(data: { tasks: Task[]; habits: Habit[]; habitDays: HabitDay[]; focus: FocusSession[] }, from: string, tz: string): WeekSummary {
  const to = addDays(from, 6);
  const focus = Array(7).fill(0) as number[];
  for (const f of data.focus) if (!f.deletedAt && f.date >= from && f.date <= to) focus[diffDays(from, f.date)] += f.minutes;
  const done = doneDates(data.habitDays);
  return {
    from, to, focus, focusTotal: focus.reduce((a, b) => a + b, 0),
    completed: data.tasks.filter((t) => {
      if (!t.completedAt || t.deletedAt) return false;
      const d = instantToLocal(Date.parse(t.completedAt), tz).date;
      return d >= from && d <= to;
    }).sort((a, b) => (a.completedAt! < b.completedAt! ? -1 : 1)),
    // a habit started after this week has nothing to answer for
    habits: data.habits.filter((h) => isActive(h) && (instantToLocal(Date.parse(h.createdAt), tz).date <= to || habitWeek(h, done.get(h.id), from).done > 0)).sort((a, b) => a.order - b.order).map((h) => ({ habit: h, ...habitWeek(h, done.get(h.id), from) })),
  };
}

/** the week worth reviewing: last week until Wednesday, this week after that */
export const reviewWeek = (today: string) => { const w = weekStart(today); return diffDays(w, today) < 3 ? addDays(w, -7) : w; };

export function weekLabel(from: string): string {
  const a = toDate(from), b = toDate(addDays(from, 6));
  const m = (d: Date) => MONTHS[d.getUTCMonth()].slice(0, 3);
  return `${a.getUTCDate()}${a.getUTCMonth() === b.getUTCMonth() ? '' : ` ${m(a)}`} to ${b.getUTCDate()} ${m(b)} ${b.getUTCFullYear()}`;
}

export function reviewMarkdown(s: WeekSummary, projects: Project[], extra: { well?: string; change?: string; focusOn?: string[] } = {}): string {
  const out = ['## The week in numbers', `- Finished ${s.completed.length} task${s.completed.length === 1 ? '' : 's'}`, `- Focused for ${s.focusTotal ? formatDuration(s.focusTotal) : 'no tracked time'}`];
  for (const h of s.habits) out.push(`- ${h.habit.name}: ${h.done} of ${h.target}`);
  if (extra.well?.trim()) out.push('## What went well', extra.well.trim());
  if (extra.change?.trim()) out.push('## What to change', extra.change.trim());
  if (extra.focusOn?.length) out.push('## What matters next week', ...extra.focusOn.map((t) => `- ${t}`));
  if (s.completed.length) {
    out.push('## Finished');
    for (const g of groupTasks(s.completed, 'project', s.to, projects)) out.push(`### ${g.title}`, ...g.tasks.map((t) => `- ${t.title}`));
  }
  return out.join('\n');
}
