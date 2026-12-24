// What the calendar shows: tasks and outside events placed on local days, and
// side-by-side columns for anything that overlaps.

import { addDays, instantToLocal, localToInstant } from './dates';
import { occurrences } from './recurrence';
import type { Task } from './types';

/** an event from a subscribed calendar; read-only */
export interface CalEvent {
  id: string;
  calendarId: string;
  title: string;
  location?: string;
  allDay: boolean;
  /** all-day: local dates, end exclusive */
  startDate?: string;
  endDate?: string;
  /** timed: instants in ms */
  start?: number;
  end?: number;
}

export const DEFAULT_BLOCK_MIN = 30;

export interface TaskItem {
  kind: 'task';
  key: string;
  task: Task;
  date: string;
  /** minutes after local midnight; null = all day */
  startMin: number | null;
  endMin: number;
  /** a later occurrence of a repeating task; only the current one can move */
  future: boolean;
}
export interface EventItem { kind: 'event'; key: string; event: CalEvent; date: string; startMin: number | null; endMin: number }
export type CalItem = TaskItem | EventItem;

const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
export const fromMin = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

/** tasks on local days from..to (inclusive) as seen in zone tz */
export function taskItems(tasks: Task[], from: string, to: string, tz: string, archived: Set<string> = new Set()): TaskItem[] {
  const out: TaskItem[] = [];
  for (const t of tasks) {
    if (t.deletedAt || t.archivedAt || (t.projectId && archived.has(t.projectId))) continue;
    const base = t.date || t.deadline;
    if (!base) continue;
    const add = (day: string, future: boolean) => {
      let date = day;
      let startMin: number | null = null;
      if (t.date && t.time) {
        const l = t.tz && t.tz !== tz ? instantToLocal(localToInstant(day, t.time, t.tz), tz) : { date: day, time: t.time };
        date = l.date;
        startMin = toMin(l.time);
      }
      if (date < from || date > to) return;
      out.push({ kind: 'task', key: `${t.id}:${day}`, task: t, date, startMin, endMin: startMin == null ? 0 : Math.min(1440, startMin + Math.max(15, t.durationMin || DEFAULT_BLOCK_MIN)), future });
    };
    add(base, false);
    if (t.recurrence && t.date && !t.completedAt) for (const d of occurrences(t.recurrence, t.date, addDays(from, -1), addDays(to, 1))) if (d > t.date) add(d, true);
  }
  return out;
}

/** events split into one piece per local day they touch */
export function eventItems(events: CalEvent[], from: string, to: string, tz: string): EventItem[] {
  const out: EventItem[] = [];
  for (const e of events) {
    const push = (date: string, startMin: number | null, endMin: number) => {
      if (date >= from && date <= to) out.push({ kind: 'event', key: `${e.calendarId}:${e.id}:${date}`, event: e, date, startMin, endMin });
    };
    if (e.allDay) {
      for (let d = e.startDate! < from ? from : e.startDate!; d < e.endDate! && d <= to; d = addDays(d, 1)) push(d, null, 0);
      continue;
    }
    const s = instantToLocal(e.start!, tz);
    const f = instantToLocal(Math.max(e.start!, e.end! - 1), tz); // ending at midnight isn't the next day
    for (let d = s.date < from ? from : s.date; d <= f.date && d <= to; d = addDays(d, 1)) {
      const a = d === s.date ? toMin(s.time) : 0;
      const b = d === f.date ? toMin(f.time) + 1 : 1440;
      if (a === 0 && b === 1440) push(d, null, 0);
      else push(d, a, Math.max(a + 15, b));
    }
  }
  return out;
}

/** give overlapping blocks their own columns; returns column and column count per key */
export function layoutDay(items: { key: string; startMin: number | null; endMin: number }[]): Map<string, { col: number; cols: number }> {
  const timed = items.filter((i): i is { key: string; startMin: number; endMin: number } => i.startMin != null).sort((a, b) => a.startMin - b.startMin || b.endMin - a.endMin);
  const out = new Map<string, { col: number; cols: number }>();
  let cluster: string[] = [];
  let ends: number[] = [];
  const close = () => {
    for (const k of cluster) out.get(k)!.cols = ends.length;
    cluster = [];
    ends = [];
  };
  for (const i of timed) {
    if (cluster.length && i.startMin >= Math.max(...ends)) close();
    let col = ends.findIndex((e) => e <= i.startMin);
    if (col < 0) col = ends.length;
    ends[col] = i.endMin;
    out.set(i.key, { col, cols: 1 });
    cluster.push(i.key);
  }
  close();
  return out;
}

// --- finding time ---------------------------------------------------------------
export interface Slot { date: string; startMin: number; endMin: number }
export interface SlotQuery {
  /** minutes needed */
  duration: number;
  from: string;
  /** days to look through */
  days: number;
  /** only between these minutes of the day */
  start: number;
  end: number;
  tz: string;
  now: number;
  count: number;
}

/** free slots around timed events and tasks; all-day items don't block a day */
export function findSlots(busy: { date: string; startMin: number | null; endMin: number }[], q: SlotQuery): Slot[] {
  const up = (m: number) => Math.ceil(m / 15) * 15;
  const now = instantToLocal(q.now, q.tz);
  const out: Slot[] = [];
  for (let i = 0; i < q.days && out.length < q.count; i++) {
    const date = addDays(q.from, i);
    if (date < now.date) continue;
    let at = up(date === now.date ? Math.max(q.start, toMin(now.time) + 5) : q.start);
    const gaps: [number, number][] = [];
    for (const b of busy.filter((x) => x.date === date && x.startMin != null && x.endMin > at && x.startMin < q.end).sort((a, c) => a.startMin! - c.startMin!)) {
      if (b.startMin! > at) gaps.push([at, b.startMin!]);
      at = Math.max(at, up(b.endMin));
    }
    if (at < q.end) gaps.push([at, q.end]);
    const fit = gaps.filter(([a, b]) => b - a >= q.duration);
    // one from each gap first; then later starts in long gaps, so a free day still offers a choice
    const starts = fit.map(([a]) => a);
    const apart = Math.max(150, q.duration);
    for (const [a, b] of fit) for (let s = a + apart; s + q.duration <= b; s += apart) starts.push(s);
    for (const s of starts.slice(0, q.count - out.length).sort((a, b) => a - b)) out.push({ date, startMin: s, endMin: s + q.duration });
  }
  return out;
}
