// Reading and writing iCalendar (.ics): fetch a subscribed calendar safely,
// expand its events for a window of time, and publish tasks as a feed.

import dns from 'node:dns';
import https from 'node:https';
import net from 'node:net';
import ICAL from 'ical.js';
import { addDays, instantToLocal, localToInstant, taskItems, type CalEvent, type Task } from '@margin/shared';

const MAX_BYTES = 15 * 1024 * 1024;
const MAX_STEPS = 20_000; // per repeating event, so a hostile rule can't spin

// --- fetching ---------------------------------------------------------------
const blocked = new net.BlockList();
for (const [a, n] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 3]] as const) blocked.addSubnet(a, n);
const publicV6 = new net.BlockList();
publicV6.addSubnet('2000::', 3, 'ipv6');
export const isPublicAddress = (ip: string) => net.isIPv4(ip) ? !blocked.check(ip) : publicV6.check(ip, 'ipv6') && !/^2002:|^2001:0?:/i.test(ip);

/** webcal:// and https:// links to a named public host; throws a readable error */
export function normalizeCalendarUrl(raw: unknown): string {
  let u: URL;
  try { u = new URL(String(raw || '').trim().replace(/^webcals?:/i, 'https:')); } catch { throw new Error('That isn’t a web address. Copy the whole link, starting with https://'); }
  if (u.protocol !== 'https:' || u.port || u.username || u.href.length > 2000 || net.isIP(u.hostname.replace(/[[\]]/g, '')) || !u.hostname.includes('.')) throw new Error('Use a calendar link that starts with https://');
  return u.href;
}

export type FetchIcs = (url: string) => Promise<string>;

export const fetchIcs: FetchIcs = async (url) => {
  for (let hop = 0; hop < 5; hop++) {
    const r = await get(normalizeCalendarUrl(url));
    if (typeof r === 'string') return r;
    url = new URL(r.redirect, url).href;
  }
  throw new Error('The calendar link redirects too many times.');
};

function get(url: string): Promise<string | { redirect: string }> {
  return new Promise((resolve, reject) => {
    const req = https.get(url, {
      headers: { 'User-Agent': 'Margin calendar', Accept: 'text/calendar, text/plain;q=0.5' },
      signal: AbortSignal.timeout(20_000),
      // check the address actually connected to, so a name can't point inside the host's network
      lookup: (host, opts, cb) => dns.lookup(host, { ...opts, all: true }, (err, addrs) => {
        if (err) return cb(err, '', 0);
        const ok = addrs.filter((a) => isPublicAddress(a.address));
        if (!ok.length) return cb(new Error('That address isn’t public.') as NodeJS.ErrnoException, '', 0);
        if (opts.all) (cb as unknown as (e: null, a: dns.LookupAddress[]) => void)(null, ok);
        else cb(null, ok[0].address, ok[0].family);
      }),
    }, (res) => {
      const code = res.statusCode || 0;
      if (code >= 300 && code < 400 && res.headers.location) { res.resume(); return resolve({ redirect: res.headers.location }); }
      if (code !== 200) { res.resume(); return reject(new Error(code === 404 || code === 403 || code === 401 ? 'The calendar link was refused. It may have been reset, so copy it again.' : `The calendar service answered with error ${code}.`)); }
      const parts: Buffer[] = [];
      let size = 0;
      res.on('data', (d: Buffer) => {
        size += d.length;
        if (size > MAX_BYTES) req.destroy(new Error('That calendar is too large.'));
        else parts.push(d);
      });
      res.on('end', () => resolve(Buffer.concat(parts).toString('utf8')));
      res.on('error', reject);
    });
    req.on('error', (e) => reject(/ENOTFOUND|EAI_AGAIN/.test(e.message) ? new Error('Couldn’t find that address.') : e.name === 'AbortError' || e.name === 'TimeoutError' ? new Error('The calendar service took too long to answer.') : e));
  });
}

// --- reading ----------------------------------------------------------------
const validZone = new Map<string, boolean>();
function isIana(tz: string): boolean {
  if (!validZone.has(tz)) {
    let ok = true;
    try { new Intl.DateTimeFormat('en', { timeZone: tz }); } catch { ok = false; }
    validZone.set(tz, ok);
  }
  return validZone.get(tz)!;
}
const p2 = (n: number) => String(n).padStart(2, '0');
const dateOf = (t: ICAL.Time) => `${t.year}-${p2(t.month)}-${p2(t.day)}`;

/** drop old one-off events before the full parse, which is slow on long histories */
function trim(text: string, from: string): string {
  const cutoff = addDays(from, -31).replace(/-/g, '');
  return text.replace(/BEGIN:VEVENT[\s\S]*?END:VEVENT\r?\n?/g, (ev) => {
    if (/^(RRULE|RDATE|RECURRENCE-ID)/m.test(ev)) return ev;
    const end = /^DTEND[^:\r\n]*:(\d{8})/m.exec(ev) || /^DTSTART[^:\r\n]*:(\d{8})/m.exec(ev);
    return end && end[1] < cutoff ? '' : ev;
  });
}

export interface ParsedCalendar { name?: string; events: (Omit<CalEvent, 'calendarId'> & { from: number; to: number })[] }

/** every event touching local days from..to; times without a zone use tz */
export function parseIcs(text: string, from: string, to: string, tz: string): ParsedCalendar {
  if (!/BEGIN:VCALENDAR/.test(text)) throw new Error('That link isn’t a calendar. For Google, copy “Secret address in iCal format”.');
  let root: ICAL.Component;
  try { root = new ICAL.Component(ICAL.parse(trim(text, from)) as any); } catch { throw new Error('That calendar couldn’t be read.'); }
  if (root.name !== 'vcalendar') throw new Error('That calendar couldn’t be read.');
  const name = root.getFirstPropertyValue('x-wr-calname');
  const lo = localToInstant(from, '00:00', tz), hi = localToInstant(addDays(to, 1), '00:00', tz);
  const out: ParsedCalendar['events'] = [];

  const ms = (t: ICAL.Time, zone?: string): number => {
    const id = t.zone?.tzid;
    if (id === 'UTC') return t.toUnixTime() * 1000;
    const named = id && id !== 'floating' ? id : zone;
    if (!t.isDate && named && !isIana(named) && id && id !== 'floating') return t.toUnixTime() * 1000; // zone defined in the file
    return localToInstant(dateOf(t), t.isDate ? '00:00' : `${p2(t.hour)}:${p2(t.minute)}`, !t.isDate && named && isIana(named) ? named : tz);
  };
  const emit = (ev: ICAL.Event, start: ICAL.Time, end: ICAL.Time, zone?: string) => {
    const a = ms(start, zone);
    const b = Math.max(a, ms(end, zone));
    if (a >= hi || (b <= lo && !(a === b && a >= lo))) return;
    const base = { id: `${ev.uid}:${a}`, title: String(ev.summary || 'Busy').slice(0, 300), location: ev.location ? String(ev.location).slice(0, 300) : undefined };
    if (start.isDate) {
      const s = dateOf(start), e = dateOf(end);
      out.push({ ...base, allDay: true, startDate: s, endDate: e > s ? e : addDays(s, 1), from: a, to: Math.max(b, a + 1) });
    } else out.push({ ...base, allDay: false, start: a, end: b, from: a, to: Math.max(b, a + 1) });
  };
  const zoneOf = (c: ICAL.Component) => c.getFirstProperty('dtstart')?.getParameter('tzid') as string | undefined;

  const byUid = new Map<string, ICAL.Component[]>();
  for (const c of root.getAllSubcomponents('vevent')) {
    const uid = String(c.getFirstPropertyValue('uid') || `none-${byUid.size}`);
    byUid.set(uid, [...(byUid.get(uid) || []), c]);
  }
  for (const comps of byUid.values()) {
    // changed or cancelled single occurrences replace the ones the rule makes
    const replaced = new Set<number>();
    for (const c of comps) {
      const rid = c.getFirstProperty('recurrence-id');
      if (rid) replaced.add(ms(rid.getFirstValue() as ICAL.Time, rid.getParameter('tzid') as string | undefined));
    }
    for (const c of comps) {
      if (String(c.getFirstPropertyValue('status') || '').toUpperCase() === 'CANCELLED') continue;
      try {
        const ev = new ICAL.Event(c, { exceptions: [] } as any);
        if (!ev.startDate) continue;
        const zone = zoneOf(c);
        if (c.hasProperty('recurrence-id') || !ev.isRecurring()) { emit(ev, ev.startDate, ev.endDate, zone); continue; }
        const it = ev.iterator();
        for (let n = 0, t = it.next(); t && n < MAX_STEPS; n++, t = it.next()) {
          const at = ms(t, zone);
          if (at >= hi) break;
          if (replaced.has(at)) continue;
          const d = ev.getOccurrenceDetails(t);
          emit(ev, d.startDate, d.endDate, zone);
        }
      } catch { /* one malformed event shouldn't hide the rest */ }
    }
  }
  return { name: name ? String(name).slice(0, 60) : undefined, events: out };
}

// --- writing ----------------------------------------------------------------
const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
/** lines are limited to 75 bytes; never split a character */
function fold(line: string): string {
  let out = '', len = 0;
  for (const ch of line) {
    const n = Buffer.byteLength(ch);
    if (len + n > 73) { out += '\r\n '; len = 1; }
    out += ch;
    len += n;
  }
  return out;
}
const utc = (msv: number) => new Date(msv).toISOString().replace(/[-:]|\.\d{3}/g, '');

/** open, scheduled tasks as events; repeats are written out so no zone rules are needed */
export function tasksToIcs(tasks: Task[], archived: Set<string>, tz: string, now: number, link: (id: string) => string): string {
  const today = instantToLocal(now, tz).date;
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Margin//Tasks//EN', 'CALSCALE:GREGORIAN', 'X-WR-CALNAME:Margin tasks', 'REFRESH-INTERVAL;VALUE=DURATION:PT1H', 'X-PUBLISHED-TTL:PT1H'];
  for (const i of taskItems(tasks.filter((t) => !t.completedAt && t.date), addDays(today, -30), addDays(today, 120), tz, archived)) {
    const t = i.task;
    lines.push('BEGIN:VEVENT', `UID:${esc(t.recurrence ? i.key : t.id)}@margin`, `DTSTAMP:${utc(Date.parse(t.updatedAt) || now)}`);
    if (i.startMin == null) lines.push(`DTSTART;VALUE=DATE:${i.date.replace(/-/g, '')}`, `DTEND;VALUE=DATE:${addDays(i.date, 1).replace(/-/g, '')}`, 'TRANSP:TRANSPARENT');
    else {
      const start = localToInstant(i.date, `${p2(Math.floor(i.startMin / 60))}:${p2(i.startMin % 60)}`, tz);
      lines.push(`DTSTART:${utc(start)}`, `DTEND:${utc(start + Math.max(15, t.durationMin || 30) * 60_000)}`);
    }
    lines.push(`SUMMARY:${esc(t.title)}`);
    if (t.description) lines.push(`DESCRIPTION:${esc(t.description.slice(0, 2000))}`);
    lines.push(`URL:${link(t.id)}`, 'END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return lines.map(fold).join('\r\n') + '\r\n';
}
