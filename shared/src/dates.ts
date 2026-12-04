// Calendar math on local dates (YYYY-MM-DD) is done in UTC so it never drifts
// with the host clock's zone. Instants are only computed for display/reminders.

const pad = (n: number) => String(n).padStart(2, '0');

export function toDate(d: string): Date {
  const [y, m, day] = d.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, day));
}
export function fromDate(dt: Date): string {
  return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
}
export function ymd(y: number, m: number, d: number): string {
  return `${y}-${pad(m)}-${pad(d)}`;
}
export function addDays(d: string, n: number): string {
  const dt = toDate(d);
  dt.setUTCDate(dt.getUTCDate() + n);
  return fromDate(dt);
}
export function daysInMonth(y: number, m: number): number {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}
export function addMonths(d: string, n: number, day?: number): string {
  const dt = toDate(d);
  const total = dt.getUTCFullYear() * 12 + dt.getUTCMonth() + n;
  const y = Math.floor(total / 12);
  const m = (total % 12) + 1;
  const want = day ?? dt.getUTCDate();
  return ymd(y, m, Math.min(want, daysInMonth(y, m)));
}
export function dow(d: string): number {
  return toDate(d).getUTCDay();
}
export function diffDays(a: string, b: string): number {
  return Math.round((toDate(b).getTime() - toDate(a).getTime()) / 86400000);
}
export function isValidDate(d: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return false;
  return fromDate(toDate(d)) === d;
}

const fmtCache = new Map<string, Intl.DateTimeFormat>();
function partsIn(ms: number, tz: string) {
  let f = fmtCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit',
    });
    fmtCache.set(tz, f);
  }
  const p: Record<string, number> = {};
  for (const x of f.formatToParts(new Date(ms))) if (x.type !== 'literal') p[x.type] = Number(x.value);
  return p;
}

/** offset of tz from UTC at an instant, in ms */
export function tzOffset(ms: number, tz: string): number {
  const p = partsIn(ms, tz);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour % 24, p.minute, p.second);
  return asUtc - Math.floor(ms / 1000) * 1000;
}

/** the instant at which the wall clock in tz shows date + time */
export function localToInstant(date: string, time: string | null | undefined, tz: string): number {
  const [y, m, d] = date.split('-').map(Number);
  const [hh, mm] = (time || '00:00').split(':').map(Number);
  const guess = Date.UTC(y, m - 1, d, hh, mm);
  let ms = guess - tzOffset(guess, tz);
  const off2 = tzOffset(ms, tz);
  ms = guess - off2;
  return ms;
}

export function instantToLocal(ms: number, tz: string): { date: string; time: string } {
  const p = partsIn(ms, tz);
  return { date: ymd(p.year, p.month, p.day), time: `${pad(p.hour % 24)}:${pad(p.minute)}` };
}

export function todayIn(tz: string, now = Date.now()): string {
  return instantToLocal(now, tz).date;
}

export function deviceTz(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

export const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export function formatDay(d: string, today: string, opts: { long?: boolean } = {}): string {
  const delta = diffDays(today, d);
  if (delta === 0) return 'Today';
  if (delta === 1) return 'Tomorrow';
  if (delta === -1) return 'Yesterday';
  const dt = toDate(d);
  const wd = WEEKDAYS[dt.getUTCDay()];
  const mon = MONTHS[dt.getUTCMonth()];
  if (delta > 1 && delta < 7 && !opts.long) return wd;
  const sameYear = d.slice(0, 4) === today.slice(0, 4);
  return `${opts.long ? wd + ' ' : wd.slice(0, 3) + ' '}${dt.getUTCDate()} ${opts.long ? mon : mon.slice(0, 3)}${sameYear ? '' : ' ' + dt.getUTCFullYear()}`;
}

export function formatTime(t: string): string {
  const [h, m] = t.split(':').map(Number);
  const suffix = h >= 12 ? 'pm' : 'am';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return m ? `${h12}:${pad(m)}${suffix}` : `${h12}${suffix}`;
}

export function formatDuration(min: number): string {
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  return m ? `${h}h ${m}m` : `${h}h`;
}
