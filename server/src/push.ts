// Background reminders over Web Push. The scheduler checks for due reminders,
// sends each one once per device, and the notification's Done/Snooze buttons
// come back through /api/push/act with a signed, single-reminder token.

import crypto from 'node:crypto';
import { Router, json as jsonBody } from 'express';
import * as webpush from 'web-push';
import { doneDates, dueHabitReminder, dueReminders, habitDayId, habitStreak, isActive, isOpen, reminderBody, snoozeInstant, type Op, type Project, type Task } from '@margin/shared';
import { allRecords, applyOps, applyWithRules, getRecord, type DB } from './db';
import { rateLimit, requireAuth, type AuthedRequest } from './auth';

interface Sub { id: string; user_id: string; endpoint: string; p256dh: string; auth: string; created_at: string }
export interface PushPayload { title: string; body: string; tag: string; url: string; act?: string; api?: string; /** which buttons; both when left out */ actions?: string[] }
/** resolves when the push service accepts it; rejects with statusCode otherwise */
export type PushSender = (sub: Sub, payload: PushPayload) => Promise<unknown>;

/** what a notification button may do: one task (t) or habit (h) of user u, on day o */
interface Act { u: string; t?: string; h?: string; o: string | null; k: string; x: number }

const MAX_ATTEMPTS = 5;
const TIMER_GRACE_MS = 10 * 60_000; // "time's up" is no use much later
const ACT_TTL_MS = 3 * 86400_000;

// The server POSTs to whatever address a device registers, so only accept the
// browsers' own push services.
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /^([\w-]+\.)*push\.services\.mozilla\.com$/, /^([\w-]+\.)+notify\.windows\.com$/, /^([\w-]+\.)*push\.apple\.com$/];
function validEndpoint(e: unknown): e is string {
  if (typeof e !== 'string' || e.length > 2000) return false;
  try {
    const u = new URL(e);
    return u.protocol === 'https:' && !u.port && PUSH_HOSTS.some((h) => h.test(u.hostname));
  } catch { return false; }
}

/** generated once and kept in the database, so backups and moves keep working */
function secret(db: DB, key: string, make: () => string): string {
  db.prepare('INSERT OR IGNORE INTO meta (key, value) VALUES (?, ?)').run(key, make());
  return (db.prepare('SELECT value FROM meta WHERE key=?').get(key) as { value: string }).value;
}

export function createPush(db: DB, opts: { publicUrl?: string; send?: PushSender } = {}) {
  const vapid = JSON.parse(secret(db, 'vapid', () => JSON.stringify(webpush.generateVAPIDKeys()))) as { publicKey: string; privateKey: string };
  const actKey = secret(db, 'push_act_key', () => crypto.randomBytes(32).toString('base64url'));
  const subject = opts.publicUrl?.startsWith('https://') ? opts.publicUrl : 'mailto:margin@example.com';

  const send: PushSender = opts.send || ((s, payload) => webpush.sendNotification(
    { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify(payload),
    { vapidDetails: { subject, ...vapid }, TTL: 6 * 3600, urgency: 'high', timeout: 10_000 },
  ));

  // --- signed button tokens -------------------------------------------------
  const mac = (body: string) => crypto.createHmac('sha256', actKey).update(body).digest('base64url');
  const sign = (p: Omit<Act, 'x'>, now: number) => {
    const body = Buffer.from(JSON.stringify({ ...p, x: now + ACT_TTL_MS })).toString('base64url');
    return `${body}.${mac(body)}`;
  };
  const verify = (token: unknown, now: number): Act | null => {
    const [body, sig] = String(token || '').split('.');
    if (!body || !sig) return null;
    const want = Buffer.from(mac(body)), got = Buffer.from(sig);
    if (want.length !== got.length || !crypto.timingSafeEqual(want, got)) return null;
    const p = JSON.parse(Buffer.from(body, 'base64url').toString());
    return p.x > now ? p : null;
  };

  const dropSub = (id: string) => db.prepare('DELETE FROM push_subs WHERE id=?').run(id);
  const gone = (e: unknown) => [404, 410].includes((e as { statusCode?: number }).statusCode || 0);

  // --- scheduler ------------------------------------------------------------
  let running = false;
  async function tick(now = Date.now()): Promise<number> {
    if (running) return 0;
    running = true;
    let sent = 0;
    try {
      const subs = db.prepare(`SELECT s.*, u.tz FROM push_subs s JOIN users u ON u.id=s.user_id JOIN tokens k ON k.id=s.token_id WHERE k.revoked_at IS NULL`).all() as (Sub & { tz: string })[];
      const byUser = new Map<string, (Sub & { tz: string })[]>();
      for (const s of subs) byUser.set(s.user_id, [...(byUser.get(s.user_id) || []), s]);
      const seen = db.prepare('SELECT attempts, done FROM push_log WHERE sub_id=? AND key=?');
      const attempt = db.prepare(`INSERT INTO push_log (sub_id,key,attempts,at) VALUES (?,?,1,?) ON CONFLICT(sub_id,key) DO UPDATE SET attempts=attempts+1`);
      const finish = db.prepare('UPDATE push_log SET done=1 WHERE sub_id=? AND key=?');
      const jobs: Promise<void>[] = [];
      const deliver = (devices: Sub[], key: string, at: number, payload: PushPayload) => {
        for (const s of devices) {
          if (at < Date.parse(s.created_at)) continue; // device joined after this one
          const prev = seen.get(s.id, key) as { attempts: number; done: number } | undefined;
          if (prev && (prev.done || prev.attempts >= MAX_ATTEMPTS)) continue;
          attempt.run(s.id, key, now);
          jobs.push(send(s, payload).then(() => { finish.run(s.id, key); sent++; }, (e) => {
            if (gone(e)) dropSub(s.id);
            else console.error(`[margin] push failed (${(e as { statusCode?: number }).statusCode || (e as Error).message})`);
          }));
        }
      };
      const api = opts.publicUrl || '';
      for (const [userId, devices] of byUser) {
        const tz = devices[0].tz;
        const archived = new Set(allRecords(db, userId, 'project').filter((p: Project) => p.archived).map((p) => p.id));
        const rows = db.prepare(`SELECT data FROM records WHERE user_id=? AND kind='task' AND deleted_at IS NULL AND json_extract(data,'$.completedAt') IS NULL`).all(userId) as { data: string }[];
        for (const row of rows) {
          const t = JSON.parse(row.data) as Task;
          if (t.projectId && archived.has(t.projectId)) continue;
          for (const due of dueReminders(t, now, tz)) deliver(devices, due.key, due.at, { title: t.title || 'Untitled task', body: reminderBody(t, now, tz), tag: due.key, url: `/?task=${encodeURIComponent(t.id)}`, act: sign({ u: userId, t: t.id, o: t.date ?? null, k: due.key }, now), api });
        }
        const habits = allRecords(db, userId, 'habit').filter((h) => isActive(h) && h.time);
        const done = habits.length ? doneDates(allRecords(db, userId, 'habitDay')) : new Map<string, Set<string>>();
        for (const h of habits) {
          const due = dueHabitReminder(h, done.get(h.id), now, tz);
          if (!due) continue;
          const streak = habitStreak(h, done.get(h.id), due.date);
          deliver(devices, due.key, due.at, { title: h.name, body: streak.count > 1 ? `${streak.count} ${streak.unit}s in a row so far` : 'Habit for today', tag: due.key, url: '/habits', act: sign({ u: userId, h: h.id, o: due.date, k: due.key }, now), api, actions: ['done'] });
        }
        const timers = db.prepare('SELECT id, at, title, body FROM push_timers WHERE user_id=? AND at<=? AND at>?').all(userId, now, now - TIMER_GRACE_MS) as { id: string; at: number; title: string; body: string }[];
        for (const t of timers) deliver(devices, `timer:${t.id}`, t.at, { title: t.title, body: t.body, tag: 'margin-focus', url: '/focus' });
      }
      await Promise.all(jobs);
      db.prepare('DELETE FROM push_log WHERE at < ?').run(now - 2 * 86400_000);
      db.prepare('DELETE FROM push_timers WHERE at < ?').run(now - 2 * TIMER_GRACE_MS);
    } finally {
      running = false;
    }
    return sent;
  }
  function start(everyMs = 15_000) {
    const run = () => tick().catch((e) => console.error('[margin] reminder check failed', e));
    run();
    return setInterval(run, everyMs);
  }

  /** one message to all of a person's devices, outside the reminder schedule */
  async function notify(userId: string, payload: PushPayload) {
    const subs = db.prepare(`SELECT s.* FROM push_subs s JOIN tokens k ON k.id=s.token_id WHERE s.user_id=? AND k.revoked_at IS NULL`).all(userId) as Sub[];
    await Promise.all(subs.map((s) => send(s, payload).catch((e) => {
      if (gone(e)) dropSub(s.id);
      else console.error(`[margin] push failed (${(e as { statusCode?: number }).statusCode || (e as Error).message})`);
    })));
  }

  // --- routes ---------------------------------------------------------------
  const router = Router();
  const json = jsonBody({ limit: '20kb' });
  const auth = requireAuth(db, ['session']);

  router.get('/key', auth, (_req, res) => res.json({ key: vapid.publicKey }));

  router.post('/subscribe', auth, json, (req, res) => {
    const { user, tokenId } = req as AuthedRequest;
    const { endpoint, keys } = req.body || {};
    if (!validEndpoint(endpoint) || typeof keys?.p256dh !== 'string' || typeof keys?.auth !== 'string' || keys.p256dh.length > 200 || keys.auth.length > 100) return res.status(400).json({ error: 'This browser’s push service isn’t supported.' });
    // re-registering keeps the row, so already-sent reminders aren't repeated;
    // a device that changes hands starts again
    db.prepare('DELETE FROM push_subs WHERE endpoint=? AND user_id<>?').run(endpoint, user.id);
    db.prepare(`INSERT INTO push_subs (id,user_id,token_id,endpoint,p256dh,auth,created_at) VALUES (?,?,?,?,?,?,?)
      ON CONFLICT(endpoint) DO UPDATE SET token_id=excluded.token_id, p256dh=excluded.p256dh, auth=excluded.auth`)
      .run(crypto.randomUUID(), user.id, tokenId, endpoint, keys.p256dh, keys.auth, new Date().toISOString());
    res.json({ ok: true });
  });

  router.post('/unsubscribe', auth, json, (req, res) => {
    db.prepare('DELETE FROM push_subs WHERE endpoint=? AND user_id=?').run(String(req.body?.endpoint || ''), (req as AuthedRequest).user.id);
    res.json({ ok: true });
  });

  router.post('/test', auth, json, async (req, res) => {
    const s = db.prepare('SELECT * FROM push_subs WHERE endpoint=? AND user_id=?').get(String(req.body?.endpoint || ''), (req as AuthedRequest).user.id) as Sub | undefined;
    if (!s) return res.status(404).json({ error: 'This device isn’t registered. Turn reminders off and on again.' });
    try {
      await send(s, { title: 'Reminders are working', body: 'This is how a Margin reminder arrives on this device.', tag: 'margin-test', url: '/settings' });
      res.json({ ok: true });
    } catch (e) {
      if (gone(e)) dropSub(s.id);
      res.status(502).json({ error: gone(e) ? 'This device’s registration expired. Turn reminders off and on again.' : 'The push service didn’t accept the message. Try again in a minute.' });
    }
  });

  // "time's up" for the focus timer, sent even if the app has been closed
  router.post('/timer', auth, json, (req, res) => {
    const { user } = req as AuthedRequest;
    const { id, at, title, body } = req.body || {};
    const now = Date.now();
    if (typeof id !== 'string' || !/^[\w-]{1,60}$/.test(id) || typeof at !== 'number' || !(at > now - 1000) || at > now + 12 * 3600_000) return res.status(400).json({ error: 'Invalid timer' });
    const mine = db.prepare('SELECT user_id FROM push_timers WHERE id=?').get(id) as { user_id: string } | undefined;
    if (mine && mine.user_id !== user.id) return res.status(400).json({ error: 'Invalid timer' });
    db.prepare('INSERT OR REPLACE INTO push_timers (id,user_id,at,title,body) VALUES (?,?,?,?,?)').run(id, user.id, Math.round(at), String(title || 'Time’s up').slice(0, 200), String(body || '').slice(0, 300));
    db.prepare('DELETE FROM push_timers WHERE user_id=? AND id NOT IN (SELECT id FROM push_timers WHERE user_id=? ORDER BY rowid DESC LIMIT 20)').run(user.id, user.id);
    setTimeout(() => tick().catch(() => {}), at - now + 100).unref(); // on time, rather than at the next check
    res.json({ ok: true });
  });
  router.delete('/timer/:id', auth, (req, res) => {
    db.prepare('DELETE FROM push_timers WHERE id=? AND user_id=?').run(req.params.id, (req as AuthedRequest).user.id);
    res.json({ ok: true });
  });

  // no session here: the service worker only holds the token from the notification
  router.post('/act', rateLimit(60, 60_000), json, (req, res) => {
    const now = Date.now();
    const p = verify(req.body?.token, now);
    const action = req.body?.action;
    if (!p) return res.status(401).json({ error: 'This reminder has expired.' });
    if (action !== 'done' && action !== 'snooze') return res.status(400).json({ error: 'Unknown action' });
    const u = db.prepare('SELECT tz FROM users WHERE id=?').get(p.u) as { tz: string } | undefined;
    if (u && p.h && p.o) { // a habit: the only button is Done
      const h = getRecord(db, p.u, 'habit', p.h);
      if (!h || h.deletedAt || action !== 'done') return res.json({ ok: true, unchanged: true });
      const [r] = applyOps(db, p.u, [{ t: 'put', kind: 'habitDay', id: habitDayId(h.id, p.o), opId: `push_done_${mac(`${p.u}:${p.k}`)}`, at: new Date(now).toISOString(), fields: { habitId: h.id, date: p.o, done: true } } as Op], u.tz);
      return r.ok ? res.json({ ok: true }) : res.status(500).json({ error: r.error });
    }
    if (!p.t) return res.json({ ok: true, unchanged: true });
    const task = u && getRecord(db, p.u, 'task', p.t);
    if (!u || !task || !isOpen(task)) return res.json({ ok: true, unchanged: true });
    // moved since it was sent (a repeat already completed, or rescheduled)
    if ((task.date ?? null) !== p.o) return res.json({ ok: true, unchanged: true });
    const base = { opId: `push_${action}_${mac(`${p.u}:${p.k}`)}`, at: new Date(now).toISOString() };
    const op = (action === 'done'
      ? { ...base, t: 'complete', id: p.t, occurrence: p.o }
      : { ...base, t: 'put', kind: 'task', id: p.t, fields: { snoozedUntil: snoozeInstant('10m', now, u.tz) } }) as Op;
    const [r] = applyWithRules(db, p.u, [op], u.tz);
    if (!r.ok) return res.status(500).json({ error: r.error });
    res.json({ ok: true });
  });

  return { router, tick, start, notify };
}
