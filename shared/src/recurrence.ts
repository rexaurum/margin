import { addDays, addMonths, diffDays, dow, toDate, WEEKDAYS } from './dates';
import type { Recurrence } from './types';

function weekIndex(anchor: string, d: string, weekStart = 1): number {
  // whole weeks between the week containing anchor and the week containing d
  const startOf = (x: string) => addDays(x, -((dow(x) - weekStart + 7) % 7));
  return Math.round(diffDays(startOf(anchor), startOf(d)) / 7);
}

function monthIndex(anchor: string, d: string): number {
  const a = toDate(anchor), b = toDate(d);
  return (b.getUTCFullYear() - a.getUTCFullYear()) * 12 + (b.getUTCMonth() - a.getUTCMonth());
}

/** does local date d match a fixed rule? */
export function matches(rec: Recurrence, d: string): boolean {
  const anchor = rec.anchor || d;
  const n = Math.max(1, rec.interval || 1);
  if (diffDays(anchor, d) < 0) return false;
  switch (rec.freq) {
    case 'day':
      return diffDays(anchor, d) % n === 0;
    case 'week': {
      const days = rec.byDay?.length ? rec.byDay : [dow(anchor)];
      return days.includes(dow(d)) && weekIndex(anchor, d) % n === 0;
    }
    case 'month': {
      if (monthIndex(anchor, d) % n !== 0) return false;
      const want = rec.monthDay ?? toDate(anchor).getUTCDate();
      return addMonths(d.slice(0, 8) + '01', 0, want) === d;
    }
    case 'year': {
      const a = toDate(anchor);
      const b = toDate(d);
      if ((b.getUTCFullYear() - a.getUTCFullYear()) % n !== 0) return false;
      if (b.getUTCMonth() !== a.getUTCMonth()) return false;
      return addMonths(d.slice(0, 8) + '01', 0, a.getUTCDate()) === d;
    }
  }
}

/** first occurrence on or after `from` (fixed rules) */
export function firstOnOrAfter(rec: Recurrence, from: string): string {
  const r = { ...rec, anchor: rec.anchor || null };
  if (!r.anchor) {
    // pick a natural anchor: the first matching day from `from`
    if (r.freq === 'week' && r.byDay?.length) {
      for (let i = 0; i < 7; i++) {
        const d = addDays(from, i);
        if (r.byDay.includes(dow(d))) return d;
      }
    }
    if (r.freq === 'month' && r.monthDay) {
      const cand = addMonths(from.slice(0, 8) + '01', 0, r.monthDay);
      return cand >= from ? cand : addMonths(from.slice(0, 8) + '01', 1, r.monthDay);
    }
    return from;
  }
  if (from < r.anchor) return r.anchor;
  // bounded scan; years need a longer horizon
  const horizon = r.freq === 'year' ? 366 * r.interval + 400 : r.freq === 'month' ? 31 * r.interval + 62 : 7 * r.interval + 14;
  for (let i = 0; i <= horizon; i++) {
    const d = addDays(from, i);
    if (matches(r, d)) return d;
  }
  return from;
}

/**
 * Next occurrence after completing the occurrence `occ` on local date `doneOn`.
 * Fixed rules skip missed occurrences to the first one after both the
 * occurrence and the completion day, so overdue series never pile up.
 */
export function nextAfterCompletion(rec: Recurrence, occ: string, doneOn: string): string {
  const n = Math.max(1, rec.interval || 1);
  if (rec.mode === 'after') {
    switch (rec.freq) {
      case 'day': return addDays(doneOn, n);
      case 'week': return addDays(doneOn, 7 * n);
      case 'month': return addMonths(doneOn, n);
      case 'year': return addMonths(doneOn, 12 * n);
    }
  }
  const after = occ > doneOn ? occ : doneOn;
  return firstOnOrAfter({ ...rec, anchor: rec.anchor || occ }, addDays(after, 1));
}

/** upcoming occurrences for calendar projections */
export function occurrences(rec: Recurrence, start: string, from: string, to: string, limit = 200): string[] {
  const out: string[] = [];
  let d = firstOnOrAfter({ ...rec, anchor: rec.anchor || start }, from < start ? start : from);
  while (d <= to && out.length < limit) {
    out.push(d);
    if (rec.mode === 'after') break; // can't project completion-relative rules
    d = firstOnOrAfter({ ...rec, anchor: rec.anchor || start }, addDays(d, 1));
  }
  return out;
}

export function describeRecurrence(rec: Recurrence): string {
  const n = rec.interval || 1;
  const unit = { day: 'day', week: 'week', month: 'month', year: 'year' }[rec.freq];
  let s = n === 1 ? `every ${unit}` : `every ${n} ${unit}s`;
  if (rec.freq === 'week' && rec.byDay?.length) {
    const days = [...rec.byDay].sort();
    if (days.join() === '1,2,3,4,5') s = n === 1 ? 'every weekday' : s + ' on weekdays';
    else s = (n === 1 ? 'every ' : `every ${n} weeks on `) + days.map((d) => WEEKDAYS[d]).join(', ');
  }
  if (rec.freq === 'month' && rec.monthDay) s += ` on day ${rec.monthDay}`;
  if (rec.mode === 'after') s = `${n} ${unit}${n > 1 ? 's' : ''} after completion`;
  return s;
}
