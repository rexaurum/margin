// Subscribed calendars (read-only copies refreshed in the background) and the
// private feed that shows Margin tasks in other calendar apps.

import crypto from 'node:crypto';
import { Router, json as jsonBody } from 'express';
import { addDays, isValidDate, localToInstant, todayIn, type CalEvent } from '@margin/shared';
import { allRecords, type DB } from './db';
import { issueToken, rateLimit, requireAuth, userForToken, type AuthedRequest } from './auth';
import { fetchIcs, normalizeCalendarUrl, parseIcs, tasksToIcs, type FetchIcs } from './ics';

interface Cal { id: string; user_id: string; name: string; color: number; url: string; hidden: number; fetched_at: string | null; error: string | null; hash: string | null }
const MAX_CALENDARS = 12;

export function eventsBetween(db: DB, userId: string, from: string, to: string, tz: string, hidden = false): CalEvent[] {
  const lo = localToInstant(addDays(from, -1), '00:00', tz), hi = localToInstant(addDays(to, 2), '00:00', tz);
  const rows = db.prepare(`SELECT e.calendar_id AS cid, e.data FROM cal_events e JOIN calendars c ON c.id=e.calendar_id
    WHERE c.user_id=? AND (c.hidden=0 OR ?) AND e.start<? AND e.end>? ORDER BY e.start LIMIT 5000`).all(userId, hidden ? 1 : 0, hi, lo) as { cid: string; data: string }[];
  return rows.map((r) => ({ ...JSON.parse(r.data), calendarId: r.cid }));
}

export function createCalendar(db: DB, opts: { publicUrl?: string; fetch?: FetchIcs } = {}) {
  const fetchText = opts.fetch || fetchIcs;

  /** replace a calendar's events in one step; on failure the old ones stay */
  async function refresh(c: Cal, tz: string): Promise<string | undefined> {
    const now = new Date().toISOString();
    try {
      const text = await fetchText(c.url);
      const today = todayIn(tz);
      const hash = crypto.createHash('sha256').update(`${today}|${tz}|`).update(text.replace(/^DTSTAMP.*\r?\n/gm, '')).digest('hex');
      let name: string | undefined;
      if (hash !== c.hash) {
        const parsed = parseIcs(text, addDays(today, -90), addDays(today, 400), tz);
        name = parsed.name;
        db.transaction(() => {
          if (!db.prepare('SELECT 1 FROM calendars WHERE id=?').get(c.id)) return; // removed meanwhile
          db.prepare('DELETE FROM cal_events WHERE calendar_id=?').run(c.id);
          const ins = db.prepare('INSERT INTO cal_events (calendar_id,start,end,data) VALUES (?,?,?,?)');
          for (const { from, to, ...e } of parsed.events) ins.run(c.id, from, to, JSON.stringify(e));
        })();
      }
      db.prepare('UPDATE calendars SET fetched_at=?, error=NULL, hash=? WHERE id=?').run(now, hash, c.id);
      return name;
    } catch (e) {
      db.prepare('UPDATE calendars SET error=? WHERE id=?').run((e as Error).message.slice(0, 200), c.id);
      throw e;
    }
  }

  let running = false;
  async function refreshAll(userId?: string) {
    if (running) return;
    running = true;
    try {
      const cals = db.prepare(`SELECT c.*, u.tz FROM calendars c JOIN users u ON u.id=c.user_id WHERE ? IS NULL OR c.user_id=?`).all(userId ?? null, userId ?? null) as (Cal & { tz: string })[];
      for (const c of cals) await refresh(c, c.tz).catch(() => {}); // recorded on the calendar; links are secrets, so not logged
    } finally { running = false; }
  }
  function start(everyMs = 15 * 60_000) {
    setTimeout(() => refreshAll().catch(() => {}), 5_000);
    return setInterval(() => refreshAll().catch(() => {}), everyMs);
  }

  const router = Router();
  const json = jsonBody({ limit: '20kb' });
  const auth = requireAuth(db, ['session']);
  const limit = rateLimit(30, 5 * 60_000);
  // the link itself is a secret, so clients only see which service it is
  const list = (uid: string) => (db.prepare('SELECT * FROM calendars WHERE user_id=? ORDER BY created_at').all(uid) as Cal[])
    .map((c) => ({ id: c.id, name: c.name, color: c.color, hidden: !!c.hidden, host: new URL(c.url).hostname, fetchedAt: c.fetched_at, error: c.error }));
  const hasFeed = (uid: string) => !!db.prepare(`SELECT 1 FROM tokens WHERE user_id=? AND kind='feed' AND revoked_at IS NULL`).get(uid);

  router.get('/', auth, (req, res) => { const u = (req as AuthedRequest).user; res.json({ calendars: list(u.id), feed: hasFeed(u.id) }); });

  router.post('/', auth, limit, json, async (req, res) => {
    const u = (req as AuthedRequest).user;
    let url: string;
    try { url = normalizeCalendarUrl(req.body?.url); } catch (e) { return res.status(400).json({ error: (e as Error).message }); }
    const mine = db.prepare('SELECT url, color FROM calendars WHERE user_id=?').all(u.id) as { url: string; color: number }[];
    if (mine.some((m) => m.url === url)) return res.status(409).json({ error: 'That calendar is already added.' });
    if (mine.length >= MAX_CALENDARS) return res.status(400).json({ error: `You can add up to ${MAX_CALENDARS} calendars.` });
    const color = [0, 1, 2, 3, 4, 5].find((c) => !mine.some((m) => m.color === c)) ?? mine.length % 6;
    const given = String(req.body?.name || '').trim().slice(0, 60);
    const c: Cal = { id: crypto.randomUUID(), user_id: u.id, name: given || 'Calendar', color, url, hidden: 0, fetched_at: null, error: null, hash: null };
    db.prepare('INSERT INTO calendars (id,user_id,name,color,url,created_at) VALUES (?,?,?,?,?,?)').run(c.id, u.id, c.name, color, url, new Date().toISOString());
    try {
      const found = await refresh(c, u.tz);
      if (!given && found) db.prepare('UPDATE calendars SET name=? WHERE id=?').run(found, c.id);
    } catch (e) {
      db.prepare('DELETE FROM calendars WHERE id=?').run(c.id);
      return res.status(400).json({ error: (e as Error).message });
    }
    res.json({ calendars: list(u.id) });
  });

  router.put('/:id', auth, json, (req, res) => {
    const u = (req as AuthedRequest).user;
    if (typeof req.body?.hidden === 'boolean') db.prepare('UPDATE calendars SET hidden=? WHERE id=? AND user_id=?').run(req.body.hidden ? 1 : 0, req.params.id, u.id);
    res.json({ calendars: list(u.id) });
  });
  router.delete('/:id', auth, (req, res) => {
    const u = (req as AuthedRequest).user;
    db.prepare('DELETE FROM calendars WHERE id=? AND user_id=?').run(req.params.id, u.id);
    res.json({ calendars: list(u.id) });
  });
  router.post('/refresh', auth, limit, async (req, res) => {
    const u = (req as AuthedRequest).user;
    await refreshAll(u.id);
    res.json({ calendars: list(u.id) });
  });

  router.get('/events', auth, (req, res) => {
    const u = (req as AuthedRequest).user;
    const from = String(req.query.from), to = String(req.query.to);
    if (!isValidDate(from) || !isValidDate(to) || to < from || to > addDays(from, 100)) return res.status(400).json({ error: 'Choose a range of up to 100 days' });
    res.json({ events: eventsBetween(db, u.id, from, to, u.tz), calendars: list(u.id) });
  });

  // --- outgoing feed ----------------------------------------------------------
  const revokeFeed = (uid: string) => db.prepare(`UPDATE tokens SET revoked_at=? WHERE user_id=? AND kind='feed' AND revoked_at IS NULL`).run(new Date().toISOString(), uid);
  router.post('/feed', auth, (req, res) => {
    const u = (req as AuthedRequest).user;
    revokeFeed(u.id); // one address at a time; a new one replaces it
    const { token } = issueToken(db, u.id, 'feed', 'Calendar feed');
    res.json({ url: `${opts.publicUrl || `${req.protocol}://${req.get('host')}`}/api/calendars/feed/${token}.ics` });
  });
  router.delete('/feed/current', auth, (req, res) => { revokeFeed((req as AuthedRequest).user.id); res.json({ ok: true }); });
  router.get('/feed/:file', rateLimit(120, 60_000), (req, res) => {
    const found = userForToken(db, req.params.file.replace(/\.ics$/, ''));
    if (!found || found.kind !== 'feed') return res.status(404).send('Not found');
    const { id, tz } = found.user;
    const archived = new Set(allRecords(db, id, 'project').filter((p) => p.archived).map((p) => p.id));
    const base = opts.publicUrl || `${req.protocol}://${req.get('host')}`;
    res.setHeader('Cache-Control', 'private, no-cache');
    res.type('text/calendar; charset=utf-8').send(tasksToIcs(allRecords(db, id, 'task'), archived, tz, Date.now(), (tid) => `${base}/?task=${encodeURIComponent(tid)}`));
  });

  return { router, refreshAll, start };
}
