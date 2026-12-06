import crypto from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import * as webpush from 'web-push';
import { openDb, type DB } from '../src/db';
import { createApp } from '../src/app';
import { createPush, type PushPayload } from '../src/push';

const endpoint = 'https://fcm.googleapis.com/fcm/send/device-1';
const T0 = Date.parse('2026-12-07T03:00:00Z'); // 2pm in Sydney
const MIN = 60_000;

let db: DB, app: ReturnType<typeof createApp>, push: ReturnType<typeof createPush>;
let sent: { endpoint: string; payload: PushPayload }[];
let fail: number | null;
let auth: { Authorization: string };
let n = 0;

const put = (id: string, fields: object, at = T0) => request(app).post('/api/sync/push').set(auth).send({ ops: [{ t: 'put', kind: 'task', id, opId: `o${n++}`, at: new Date(at).toISOString(), fields: { tz: 'Australia/Sydney', ...fields } }] });
const task = async (id: string) => (await request(app).get('/api/sync/pull?since=0').set(auth)).body.records.find((r: any) => r.data.id === id)?.data;
const subscribe = (e = endpoint) => request(app).post('/api/push/subscribe').set(auth).send({ endpoint: e, keys: { p256dh: 'k', auth: 'a' } });
const act = (token: unknown, action: string) => request(app).post('/api/push/act').send({ token, action });

describe('background reminders', () => {
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: T0 });
    sent = []; fail = null;
    db = openDb(':memory:');
    push = createPush(db, { send: async (s, payload) => { if (fail) throw Object.assign(new Error('x'), { statusCode: fail }); sent.push({ endpoint: s.endpoint, payload }); } });
    app = createApp({ db, push });
    const r = await request(app).post('/api/auth/signup').send({ email: 'me@example.com', password: 'correct horse battery', tz: 'Australia/Sydney' });
    auth = { Authorization: `Bearer ${r.body.token}` };
    expect((await subscribe()).status).toBe(200);
    return () => { vi.useRealTimers(); };
  });

  it('reminds once at the start of a timed task, on every device', async () => {
    await subscribe(endpoint + 'b');
    await put('t1', { title: 'Call Ana', date: '2026-12-07', time: '15:00' });
    await put('t2', { title: 'No time', date: '2026-12-07' });
    await put('t3', { title: 'Opted out', date: '2026-12-07', time: '15:00', reminders: [] });
    await push.tick(T0 + 59 * MIN);
    expect(sent).toHaveLength(0);
    await push.tick(T0 + 60 * MIN);
    await push.tick(T0 + 61 * MIN);
    expect(sent.map((s) => s.payload.title)).toEqual(['Call Ana', 'Call Ana']);
    expect(sent[0].payload.body).toBe('Today 3pm');
  });

  it('stays quiet about times that had passed when the task was saved, or before the device joined', async () => {
    await put('late', { title: 'Moved to today', date: '2026-12-07', time: '09:00' });
    await put('old', { title: 'Before this device', date: '2026-12-07', time: '13:00' }, T0 - 120 * MIN);
    await push.tick(T0 + MIN);
    expect(sent).toHaveLength(0);
  });

  it('retries a failed send, gives up eventually, and forgets expired devices', async () => {
    await put('t1', { title: 'Call Ana', date: '2026-12-07', time: '14:30' });
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    fail = 503;
    await push.tick(T0 + 30 * MIN);
    fail = null;
    await push.tick(T0 + 31 * MIN);
    expect(sent).toHaveLength(1);
    await put('t2', { title: 'B', date: '2026-12-07', time: '15:00' });
    fail = 410;
    await push.tick(T0 + 60 * MIN);
    expect(db.prepare('SELECT COUNT(*) AS n FROM push_subs').get()).toEqual({ n: 0 });
    err.mockRestore();
  });

  it('Done completes only the occurrence it was sent for', async () => {
    await put('rep', { title: 'Meds', date: '2026-12-07', time: '15:00', recurrence: { freq: 'day', interval: 1, mode: 'fixed', text: 'every day' } });
    vi.setSystemTime(T0 + 60 * MIN);
    await push.tick();
    const token = sent[0].payload.act;
    expect((await act(token, 'done')).body).toEqual({ ok: true });
    expect((await task('rep')).date).toBe('2026-12-08');
    expect((await act(token, 'done')).body.unchanged).toBe(true);
    expect((await act(token, 'snooze')).body.unchanged).toBe(true);
    expect((await task('rep')).date).toBe('2026-12-08');
  });

  it('Snooze reminds again in 10 minutes, and moving the task cancels it', async () => {
    await put('t1', { title: 'Call Ana', date: '2026-12-07', time: '15:00' });
    vi.setSystemTime(T0 + 60 * MIN);
    await push.tick();
    await act(sent[0].payload.act, 'snooze');
    await push.tick(T0 + 69 * MIN);
    expect(sent).toHaveLength(1);
    vi.setSystemTime(T0 + 70 * MIN);
    await push.tick();
    expect(sent).toHaveLength(2);
    await act(sent[1].payload.act, 'snooze'); // can be snoozed again
    expect((await task('t1')).snoozedUntil).toBe(new Date(T0 + 80 * MIN).toISOString());
    await put('t1', { date: '2026-12-09' }, T0 + 71 * MIN);
    expect((await task('t1')).snoozedUntil).toBeNull();
    await push.tick(T0 + 80 * MIN);
    expect(sent).toHaveLength(2);
  });

  it('rejects forged or expired buttons, unknown push hosts, and signed-out devices', async () => {
    await put('t1', { title: 'Call Ana', date: '2026-12-07', time: '15:00' });
    await push.tick(T0 + 60 * MIN);
    const [body, sig] = sent[0].payload.act!.split('.');
    const forged = Buffer.from(Buffer.from(body, 'base64url').toString().replace('t1', 't2')).toString('base64url');
    expect((await act(`${forged}.${sig}`, 'done')).status).toBe(401);
    expect((await act('junk', 'done')).status).toBe(401);
    vi.setSystemTime(T0 + 5 * 86400_000);
    expect((await act(`${body}.${sig}`, 'done')).status).toBe(401);
    for (const bad of ['http://fcm.googleapis.com/x', 'https://localhost/x', 'https://evil.com/?fcm.googleapis.com', 'https://fcm.googleapis.com.evil.com/x']) expect((await subscribe(bad)).status).toBe(400);
    await request(app).post('/api/auth/logout').set(auth);
    expect(db.prepare('SELECT COUNT(*) AS n FROM push_subs').get()).toEqual({ n: 0 });
  });

  it('reminds about a habit until it is ticked, and Done ticks it', async () => {
    const push1 = (kind: string, id: string, fields: object) => request(app).post('/api/sync/push').set(auth).send({ ops: [{ t: 'put', kind, id, opId: `o${n++}`, at: new Date(T0).toISOString(), fields }] });
    await push1('habit', 'h1', { name: 'Run', time: '15:00' });
    await push1('habit', 'h2', { name: 'Stretch', time: '15:00' });
    await push1('habitDay', 'h2@2026-12-07', { habitId: 'h2', date: '2026-12-07', done: true });
    vi.setSystemTime(T0 + 60 * MIN);
    await push.tick(); await push.tick();
    expect(sent.map((s) => [s.payload.title, s.payload.actions])).toEqual([['Run', ['done']]]);
    expect((await act(sent[0].payload.act, 'snooze')).body.unchanged).toBe(true);
    expect((await act(sent[0].payload.act, 'done')).body).toEqual({ ok: true });
    expect(await task('h1@2026-12-07')).toMatchObject({ habitId: 'h1', done: true });
  });

  it('sends a focus timer alert on time, unless cancelled or too late', async () => {
    const timer = (id: string, min: number) => request(app).post('/api/push/timer').set(auth).send({ id, at: T0 + min * MIN, title: 'Focus session done', body: 'Break' });
    expect((await timer('a', 25)).status).toBe(200);
    await timer('b', 30); await timer('c', 5);
    await request(app).delete('/api/push/timer/b').set(auth);
    for (const bad of [timer('x y', 5), timer('d', -5), timer('d', 9999)]) expect((await bad).status).toBe(400);
    await push.tick(T0 + 24 * MIN); // "c" ended 19 minutes ago: no use now
    expect(sent).toHaveLength(0);
    await push.tick(T0 + 25 * MIN); await push.tick(T0 + 31 * MIN);
    expect(sent.map((s) => [s.payload.title, s.payload.act])).toEqual([['Focus session done', undefined]]);
  });

  it('builds an encrypted, signed request with the stored keys', () => {
    const { publicKey, privateKey } = JSON.parse((db.prepare(`SELECT value FROM meta WHERE key='vapid'`).get() as any).value);
    const ecdh = crypto.createECDH('prime256v1');
    ecdh.generateKeys();
    const r = webpush.generateRequestDetails({ endpoint, keys: { p256dh: ecdh.getPublicKey('base64url'), auth: crypto.randomBytes(16).toString('base64url') } }, 'secret title', { vapidDetails: { subject: 'https://margin.example.com', publicKey, privateKey } });
    expect(String((r.headers as any).Authorization)).toMatch(/^vapid t=.+, ?k=/);
    expect(r.body!.includes('secret title')).toBe(false);
    createPush(db); // a restart keeps the same keys, so devices stay registered
    expect(JSON.parse((db.prepare(`SELECT value FROM meta WHERE key='vapid'`).get() as any).value).publicKey).toBe(publicKey);
  });
});
