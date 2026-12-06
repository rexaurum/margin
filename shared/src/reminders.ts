// Which reminders a task has and when they are due. The server (push) and the
// app (while open) share this, so both agree on what fires and on its key.

import { addDays, formatDay, formatTime, instantToLocal, localToInstant, todayIn } from './dates';
import type { Reminder, Task } from './types';
import { isOpen, reminderInstant } from './views';

/** a timed task reminds at its start unless the user chose otherwise */
export const AUTO_REMINDER: Reminder = { id: 'auto', type: 'relative', minutesBefore: 0 };

export function effectiveReminders(t: Task): Reminder[] {
  return t.reminders ?? (t.date && t.time ? [AUTO_REMINDER] : []);
}

/** how late a reminder may still be delivered (server restart, phone offline) */
export const REMINDER_GRACE_MS = 6 * 3600_000;
/** a change saved this long after the reminder time means the slot was already past */
export const EDIT_SLACK_MS = 2 * 60_000;

export interface DueReminder { key: string; at: number }

export function dueReminders(t: Task, now: number, tz: string): DueReminder[] {
  if (!isOpen(t)) return [];
  const all = effectiveReminders(t).map((r) => ({ id: r.id, at: reminderInstant(t, r, tz) }));
  if (t.snoozedUntil) all.push({ id: 'snooze', at: Date.parse(t.snoozedUntil) });
  const edited = Date.parse(t.updatedAt) || 0;
  return all
    .filter((r): r is { id: string; at: number } => r.at != null && r.at <= now && now - r.at <= REMINDER_GRACE_MS && edited - r.at <= EDIT_SLACK_MS)
    .map((r) => ({ key: `${t.id}:${r.id}:${r.at}`, at: r.at }));
}

/** second line of a notification, e.g. "Today 3pm" */
export function reminderBody(t: Task, now: number, fallbackTz: string): string {
  const tz = t.tz || fallbackTz;
  const today = todayIn(tz, now);
  if (t.date) return `${formatDay(t.date, today)}${t.time ? ` ${formatTime(t.time)}` : ''}`;
  if (t.deadline) return `Deadline ${formatDay(t.deadline, today)}`;
  return 'Reminder';
}

export type SnoozeChoice = '10m' | '1h' | '3h' | 'tomorrow';
export function snoozeInstant(choice: SnoozeChoice, now: number, tz: string): string {
  const ms = choice === 'tomorrow'
    ? localToInstant(addDays(instantToLocal(now, tz).date, 1), '09:00', tz)
    : now + { '10m': 10, '1h': 60, '3h': 180 }[choice] * 60_000;
  return new Date(ms).toISOString();
}
