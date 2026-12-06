import { beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { eventItems, layoutDay, localToInstant, taskItems, type Task } from '@margin/shared';
import { openDb } from '../src/db';
import { createApp } from '../src/app';
import { createCalendar } from '../src/calendar';
import { isPublicAddress, normalizeCalendarUrl, parseIcs, tasksToIcs } from '../src/ics';

const TZ = 'Australia/Sydney';
const cal = (...events: string[]) => ['BEGIN:VCALENDAR', 'VERSION:2.0', 'X-WR-CALNAME:Work', ...events.flatMap((e) => ['BEGIN:VEVENT', ...e.trim().split('\n').map((l) => l.trim()), 'END:VEVENT']), 'END:VCALENDAR'].join('\r\n');
const at = (d: string, t: string, tz = TZ) => localToInstant(d, t, tz);
const base = { labels: [], priority: 4, order: 0, projectId: null, createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z' };
const T = (f: object) => ({ id: 't', title: 'Task', tz: TZ, ...base, ...f }) as unknown as Task;

describe('reading calendars', () => {
  const read = (text: string, from = '2026-12-01', to = '2026-12-31') => parseIcs(text, from, to, TZ).events;

  it('handles UTC, named zones, floating times and all-day events', () => {
    const ev = read(cal(
      'UID:a\nSUMMARY:UTC\nDTSTART:20261207T000000Z\nDTEND:20261207T010000Z',
      'UID:b\nSUMMARY:Manila\nDTSTART;TZID=Asia/Manila:20261207T090000\nDTEND;TZID=Asia/Manila:20261207T100000',
      'UID:c\nSUMMARY:Floating\nDTSTART:20261207T090000\nDURATION:PT45M',
      'UID:d\nSUMMARY:Leave\nDTSTART;VALUE=DATE:20261224\nDTEND;VALUE=DATE:20261227',
      'UID:e\nSUMMARY:Gone\nSTATUS:CANCELLED\nDTSTART:20261207T000000Z\nDTEND:20261207T010000Z',
      'UID:f\nSUMMARY:Old\nDTSTART:20200101T000000Z\nDTEND:20200101T010000Z',
    ));
    const by = Object.fromEntries(ev.map((e) => [e.title, e]));
    expect(Object.keys(by).sort()).toEqual(['Floating', 'Leave', 'Manila', 'UTC']);
    expect(by.UTC.start).toBe(at('2026-12-07', '11:00'));
    expect(by.Manila.start).toBe(at('2026-12-07', '12:00'));
    expect([by.Floating.start, by.Floating.end]).toEqual([at('2026-12-07', '09:00'), at('2026-12-07', '09:45')]);
    expect(by.Leave).toMatchObject({ allDay: true, startDate: '2026-12-24', endDate: '2026-12-27' });
  });

  it('reads Outlook zones defined inside the file', () => {
    const tz = 'BEGIN:VTIMEZONE\r\nTZID:AUS Custom Time\r\nBEGIN:STANDARD\r\nDTSTART:16010101T000000\r\nTZOFFSETFROM:+1000\r\nTZOFFSETTO:+1000\r\nEND:STANDARD\r\nEND:VTIMEZONE\r\n';
    const text = cal('UID:a\nSUMMARY:X\nDTSTART;TZID=AUS Custom Time:20261207T090000\nDTEND;TZID=AUS Custom Time:20261207T100000').replace('BEGIN:VEVENT', tz + 'BEGIN:VEVENT');
    expect(read(text)[0].start).toBe(Date.parse('2026-12-06T23:00:00Z'));
  });

  it('expands repeats across daylight saving, with skipped, moved and cancelled occurrences', () => {
    const ev = read(cal(
      'UID:r\nSUMMARY:Standup\nDTSTART;TZID=Australia/Sydney:20260901T090000\nDTEND;TZID=Australia/Sydney:20260901T091500\nRRULE:FREQ=WEEKLY;BYDAY=TU\nEXDATE;TZID=Australia/Sydney:20261208T090000',
      'UID:r\nSUMMARY:Standup moved\nRECURRENCE-ID;TZID=Australia/Sydney:20261215T090000\nDTSTART;TZID=Australia/Sydney:20261216T140000\nDTEND;TZID=Australia/Sydney:20261216T141500',
      'UID:r\nSUMMARY:Standup\nSTATUS:CANCELLED\nRECURRENCE-ID;TZID=Australia/Sydney:20261222T090000\nDTSTART;TZID=Australia/Sydney:20261222T090000\nDTEND;TZID=Australia/Sydney:20261222T091500',
    ));
    expect(ev.map((e) => e.start).sort()).toEqual([at('2026-12-01', '09:00'), at('2026-12-16', '14:00'), at('2026-12-29', '09:00')]);
  });

  it('stays fast on an endless per-second rule and rejects non-calendars', () => {
    const t = Date.now();
    read(cal('UID:x\nSUMMARY:Evil\nDTSTART:19700101T000000Z\nRRULE:FREQ=SECONDLY'));
    expect(Date.now() - t).toBeLessThan(3000);
    expect(() => read('<html>Sign in</html>')).toThrow(/isn’t a calendar/);
  });

  it('only allows public https hosts', () => {
    expect(normalizeCalendarUrl('webcal://p1.icloud.com/x')).toBe('https://p1.icloud.com/x');
    for (const bad of ['http://a.com/x', 'https://127.0.0.1/x', 'https://[::1]/x', 'https://localhost/x', 'https://a.com:8080/x', 'file:///etc/passwd', 'hello', '']) expect(() => normalizeCalendarUrl(bad)).toThrow();
    for (const ip of ['10.0.0.1', '127.0.0.1', '169.254.169.254', '192.168.1.1', '::1', 'fdaa::3', 'fe80::1', '::ffff:10.0.0.1']) expect(isPublicAddress(ip)).toBe(false);
    for (const ip of ['142.250.1.1', '2404:6800:4006::200e']) expect(isPublicAddress(ip)).toBe(true);
  });
});

describe('placing items', () => {
  it('shows tasks in the viewer’s zone, with later repeats marked', () => {
    const items = taskItems([
      T({ id: 'a', date: '2026-12-07', time: '23:00', tz: 'Asia/Manila', durationMin: 60 }),
      T({ id: 'r', date: '2026-12-07', time: '09:00', recurrence: { freq: 'day', interval: 1, mode: 'fixed', text: 'every day' } }),
      T({ id: 'd', deadline: '2026-12-08' }), T({ id: 'n' }),
    ], '2026-12-07', '2026-12-09', TZ);
    expect(items.find((i) => i.task.id === 'a')).toMatchObject({ date: '2026-12-08', startMin: 120, endMin: 180 });
    expect(items.filter((i) => i.task.id === 'r').map((i) => [i.date, i.future])).toEqual([['2026-12-07', false], ['2026-12-08', true], ['2026-12-09', true]]);
    expect(items.find((i) => i.task.id === 'd')).toMatchObject({ date: '2026-12-08', startMin: null });
  });

  it('splits overnight events by day and keeps overlaps side by side', () => {
    const ev = eventItems([{ id: 'n', calendarId: 'c', title: 'Night shift', allDay: false, start: at('2026-12-07', '21:00'), end: at('2026-12-08', '07:30') }, { id: 'm', calendarId: 'c', title: 'Ends at midnight', allDay: false, start: at('2026-12-07', '22:00'), end: at('2026-12-08', '00:00') }], '2026-12-07', '2026-12-09', TZ);
    expect(ev.map((e) => [e.date, e.startMin, e.endMin])).toEqual([['2026-12-07', 1260, 1440], ['2026-12-08', 0, 450], ['2026-12-07', 1320, 1440]]);
    const l = layoutDay([{ key: 'a', startMin: 60, endMin: 180 }, { key: 'b', startMin: 90, endMin: 120 }, { key: 'c', startMin: 120, endMin: 150 }, { key: 'd', startMin: 180, endMin: 240 }]);
    expect([...l].map(([k, v]) => [k, v.col, v.cols])).toEqual([['a', 0, 2], ['b', 1, 2], ['c', 1, 2], ['d', 0, 1]]);
  });
});

describe('calendar API', () => {
  const GOOD = cal('UID:a\nSUMMARY:Dentist\nDTSTART:20261207T000000Z\nDTEND:20261207T010000Z');
  let reply: () => string;
  let app: ReturnType<typeof createApp>, calendar: ReturnType<typeof createCalendar>;
  let auth: { Authorization: string };
  const url = 'https://calendar.google.com/calendar/ical/me/private-SECRET/basic.ics';
  const now = new Date();
  const soon = now.toISOString().slice(0, 10).replace(/-/g, '');

  beforeEach(async () => {
    reply = () => GOOD.replace(/20261207/g, soon);
    const db = openDb(':memory:');
    calendar = createCalendar(db, { fetch: async () => reply() });
    app = createApp({ db, calendar });
    auth = { Authorization: `Bearer ${(await request(app).post('/api/auth/signup').send({ email: 'me@example.com', password: 'correct horse battery', tz: 'UTC' })).body.token}` };
  });
  const day = now.toISOString().slice(0, 10);
  const list = async () => (await request(app).get(`/api/calendars/events?from=${day}&to=${day}`).set(auth)).body;

  it('adds, hides, refreshes and removes a calendar without revealing its link', async () => {
    const r = await request(app).post('/api/calendars').set(auth).send({ url });
    expect(r.body.calendars[0]).toMatchObject({ name: 'Work', host: 'calendar.google.com' });
    expect(JSON.stringify(r.body)).not.toContain('SECRET');
    expect((await request(app).post('/api/calendars').set(auth).send({ url })).status).toBe(409);
    expect((await list()).events.map((e: any) => e.title)).toEqual(['Dentist']);
    reply = () => { throw new Error('down'); };
    await calendar.refreshAll();
    expect(await list()).toMatchObject({ events: [{ title: 'Dentist' }], calendars: [{ error: 'down' }] }); // last good copy stays
    const id = r.body.calendars[0].id;
    await request(app).put(`/api/calendars/${id}`).set(auth).send({ hidden: true });
    expect((await list()).events).toEqual([]);
    await request(app).delete(`/api/calendars/${id}`).set(auth);
    expect((await list()).calendars).toEqual([]);
  });

  it('saves nothing when a link is wrong, and needs a session', async () => {
    reply = () => '<html></html>';
    expect((await request(app).post('/api/calendars').set(auth).send({ url })).status).toBe(400);
    expect((await list()).calendars).toEqual([]);
    expect((await request(app).get('/api/calendars')).status).toBe(401);
  });

  it('publishes tasks at a private address that can be replaced', async () => {
    await request(app).post('/api/sync/push').set(auth).send({ ops: [{ t: 'put', kind: 'task', id: 't1', opId: 'o1', at: now.toISOString(), fields: { title: 'Buy milk, eggs; bread', date: day, time: '15:00', tz: 'UTC' } }] });
    const a = new URL((await request(app).post('/api/calendars/feed').set(auth)).body.url).pathname;
    const r = await request(app).get(a);
    expect(r.headers['content-type']).toContain('text/calendar');
    expect(r.text).toContain('SUMMARY:Buy milk\\, eggs\\; bread');
    const b = new URL((await request(app).post('/api/calendars/feed').set(auth)).body.url).pathname;
    expect((await request(app).get(a)).status).toBe(404);
    expect((await request(app).get(b)).status).toBe(200);
    const token = b.split('/').pop()!.replace('.ics', '');
    expect((await request(app).get('/api/sync/pull').set({ Authorization: `Bearer ${token}` })).status).toBe(401); // can't read anything else
    expect((await request(app).get('/api/tokens').set(auth)).body.tokens).toEqual([]);
  });

  it('writes a feed that reads back the same', () => {
    const text = tasksToIcs([
      T({ id: 'a', title: 'Ñandú 🌊 '.repeat(20).trim(), date: '2026-12-07', time: '15:00', durationMin: 45, description: 'one\ntwo \\ three' }),
      T({ id: 'b', title: 'All day', date: '2026-12-08' }),
      T({ id: 'c', title: 'Done', date: '2026-12-08', completedAt: '2026-12-08T00:00:00Z' }),
    ], new Set(), TZ, Date.parse('2026-12-07T00:00:00Z'), (id) => `https://x.test/?task=${id}`);
    expect(Math.max(...text.split('\r\n').map((l) => Buffer.byteLength(l)))).toBeLessThanOrEqual(75);
    const back = parseIcs(text, '2026-12-01', '2026-12-31', TZ).events;
    expect(back.map((e) => e.title)).toEqual(['Ñandú 🌊 '.repeat(20).trim(), 'All day']);
    expect([back[0].start, back[0].end]).toEqual([at('2026-12-07', '15:00'), at('2026-12-07', '15:45')]);
  });
});
