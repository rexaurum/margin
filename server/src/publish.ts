// Scheduling videos to social pages. Kept apart from tasks and notes: its own
// tables, online only, and only for the server's owner, because the Post for Me
// key (and every page connected to it) belongs to the server.
//
// The rule everything here follows: a post must never go out early or twice.
// - Every save says when to post; nothing defaults to "now".
// - A post is marked "sending" before Post for Me is called. If no answer comes,
//   the checker looks it up by its external ID instead of sending it again.

import crypto from 'node:crypto';
import { Router, json as jsonBody, type Response } from 'express';
import { z } from 'zod';
import { emptyPublish, LOCK_MS, MAX_AHEAD_MS, PLATFORMS, publishFinal, publishLocked, publishName, publishPayload, publishProblems, type Platform, type PublishAccount, type PublishContent, type PublishPost, type PublishResult, type PublishStatus, type PublishWhen } from '@margin/shared';
import type { DB } from './db';
import { rateLimit, requireAuth, type AuthedRequest } from './auth';
import { PostForMeError, type PostForMe, type RemotePost } from './postforme';

interface Row { id: string; user_id: string; data: string; status: PublishStatus; scheduled_at: string | null; remote_id: string | null; error: string | null; results: string; sent_at: number | null; checked_at: number; created_at: string; updated_at: string }
export type Notify = (userId: string, n: { title: string; body: string; tag: string; url: string }) => Promise<unknown>;

const MIN = 60_000, HOUR = 60 * MIN;
const PER_TICK = 6; // each check is up to two requests; Post for Me allows 40 a minute
const NOT_FOUND_AFTER = 3 * MIN;
const SAVE_MS = 90_000; // longer than a save can take: up to four requests of 20 seconds
const MEDIA_TTL = 23 * HOUR; // unused uploads are deleted after 24 hours

const Content = z.object({
  caption: z.string().max(10_000), title: z.string().max(300), accounts: z.array(z.string().max(100)).max(60), captions: z.record(z.string().max(100), z.string().max(10_000)),
  media: z.object({ url: z.string().max(2000), name: z.string().max(200) }).nullable(),
  youtubePrivacy: z.enum(['public', 'unlisted', 'private']), madeForKids: z.boolean(),
  tiktokPrivacy: z.enum(['public', 'private']).nullable(), tiktokComment: z.boolean(), tiktokDuet: z.boolean(), tiktokStitch: z.boolean(), aiMade: z.boolean(),
});
const Save = z.object({
  content: Content,
  when: z.discriminatedUnion('kind', [z.object({ kind: z.literal('draft') }), z.object({ kind: z.literal('now') }), z.object({ kind: z.literal('at'), at: z.string().max(40) })]),
  updatedAt: z.string().nullable(),
});

class Refuse extends Error { constructor(readonly status: number, message: string) { super(message); } }

export function createPublish(db: DB, opts: { client?: PostForMe | null; notify?: Notify; now?: () => number } = {}) {
  const pfm = opts.client || null;
  const clock = opts.now || Date.now;
  const iso = () => new Date(clock()).toISOString();
  const externalId = (id: string) => `margin-${id}`;

  const view = (r: Row): PublishPost => ({ ...emptyPublish(), ...JSON.parse(r.data), id: r.id, status: r.status, scheduledAt: r.scheduled_at, error: r.error, results: JSON.parse(r.results), createdAt: r.created_at, updatedAt: r.updated_at });
  const row = (id: string, uid: string) => db.prepare('SELECT * FROM publish_posts WHERE id=? AND user_id=?').get(id, uid) as Row | undefined;
  const set = (id: string, f: Partial<Row>) => {
    const keys = Object.keys(f);
    db.prepare(`UPDATE publish_posts SET ${keys.map((k) => `${k}=@${k}`).join(', ')} WHERE id=@id`).run({ ...f, id });
  };
  const accounts = (uid: string) => (db.prepare('SELECT * FROM publish_accounts WHERE user_id=? ORDER BY brand, username, platform').all(uid) as any[])
    .map((a): PublishAccount => ({ id: a.id, platform: a.platform, username: a.username, photo: a.photo, connected: !!a.connected, brand: a.brand }));
  const isOwner = (uid: string) => (db.prepare('SELECT id FROM users ORDER BY created_at, rowid LIMIT 1').get() as { id: string } | undefined)?.id === uid;

  async function refreshAccounts(uid: string) {
    const found = (await pfm!.accounts()).map((a) => ({ ...a, platform: a.platform === 'tiktok_business' ? 'tiktok' : a.platform })).filter((a) => (PLATFORMS as readonly string[]).includes(a.platform));
    db.transaction(() => {
      const put = db.prepare(`INSERT INTO publish_accounts (id,user_id,platform,username,photo,connected,brand) VALUES (@id,@uid,@platform,@username,@photo,@connected,@brand)
        ON CONFLICT(id) DO UPDATE SET username=excluded.username, photo=excluded.photo, connected=excluded.connected`);
      for (const a of found) put.run({ ...a, uid, connected: a.connected ? 1 : 0, brand: '' });
      const keep = new Set(found.map((a) => a.id));
      for (const a of accounts(uid)) if (!keep.has(a.id)) db.prepare('DELETE FROM publish_accounts WHERE id=?').run(a.id);
    })();
  }

  /** take on what Post for Me says about a post */
  const adopt = (id: string, r: RemotePost, more: Partial<Row> = {}) =>
    set(id, { remote_id: r.id, status: r.status === 'processed' ? 'processing' : r.status, ...(r.status === 'draft' ? { scheduled_at: null } : r.scheduledAt ? { scheduled_at: new Date(r.scheduledAt).toISOString() } : {}), error: null, ...more });

  // --- saving ---------------------------------------------------------------
  async function save(uid: string, id: string, content: PublishContent, when: PublishWhen, seen: string | null): Promise<void> {
    const before = row(id, uid);
    if ((before?.updated_at ?? null) !== seen) throw new Refuse(409, 'This post was changed somewhere else. Reopen it to see the latest version.');
    if (before && publishLocked(view(before), clock())) throw new Refuse(409, before.status === 'scheduled' ? 'This post is about to go out, so it can’t be changed now.' : 'This post has already been sent.');
    const mine = accounts(uid);
    if (when.kind !== 'draft') {
      const problems = publishProblems(content, mine);
      if (problems.length) throw new Refuse(400, problems.join(' '));
    }
    if (when.kind === 'at') {
      const t = Date.parse(when.at);
      if (!Number.isFinite(t) || t - clock() < LOCK_MS) throw new Refuse(400, 'Choose a time at least 2 minutes from now, or use Post now.');
      if (t - clock() > MAX_AHEAD_MS) throw new Refuse(400, 'Choose a time within the next year.');
    }
    const known = new Set(mine.map((a) => a.id));
    if (when.kind === 'draft') content = { ...content, accounts: content.accounts.filter((a) => known.has(a)) };
    content = { ...content, accounts: [...new Set(content.accounts)], captions: Object.fromEntries(Object.entries(content.captions).filter(([k, v]) => content.accounts.includes(k) && v.trim())) };

    if (content.media) {
      const held = before?.remote_id && (JSON.parse(before.data) as PublishContent).media?.url === content.media.url;
      const up = db.prepare('SELECT at FROM publish_media WHERE url=? AND user_id=?').get(content.media.url, uid) as { at: number } | undefined;
      if (!up) throw new Refuse(400, 'Upload the video again.');
      if (!held && clock() - up.at > MEDIA_TTL) {
        if (when.kind !== 'draft') throw new Refuse(400, 'The uploaded video has expired (Post for Me keeps unused videos for a day). Upload it again.');
        content = { ...content, media: null };
      }
    }
    // a draft with a video and pages is also saved at Post for Me, so its video is kept
    const remote = when.kind !== 'draft' || (!!content.media && content.accounts.length > 0);
    if (!remote && before?.remote_id && content.media) content = { ...content, media: null }; // deleted along with the post there

    const at = iso(), data = JSON.stringify(content);
    const scheduled = when.kind === 'at' ? new Date(when.at).toISOString() : when.kind === 'now' ? at : null;
    if (!before) db.prepare(`INSERT INTO publish_posts (id,user_id,data,status,results,checked_at,created_at,updated_at) VALUES (?,?,?,'draft','[]',0,?,?)`).run(id, uid, data, at, at);
    // updated_at always moves, so a second save made from the same version is refused above
    const stamp = before && at <= before.updated_at ? new Date(Date.parse(before.updated_at) + 1).toISOString() : at;
    const back: Partial<Row> = before ? { data: before.data, status: before.status, scheduled_at: before.scheduled_at, error: before.error, sent_at: before.sent_at, updated_at: stamp } : { status: 'draft', scheduled_at: null, sent_at: null };

    if (!remote) {
      if (before?.remote_id) {
        set(id, { status: 'sending', sent_at: clock(), updated_at: stamp });
        try { await removeRemote(before.remote_id); } catch (e) { set(id, back); throw e; }
      }
      set(id, { data, status: 'draft', scheduled_at: null, remote_id: null, error: null, sent_at: null, updated_at: stamp });
      return;
    }

    set(id, { data, status: 'sending', scheduled_at: scheduled, error: null, sent_at: clock(), updated_at: stamp });
    const payload = publishPayload(content, mine, when, externalId(id), clock());
    try {
      // an earlier try may have arrived without us hearing back
      const known = before?.remote_id ?? (before?.sent_at ? (await pfm!.find(externalId(id)))?.id : undefined);
      if (known) {
        set(id, { remote_id: known });
        const now = await pfm!.get(known);
        if (now.status !== 'draft' && now.status !== 'scheduled') { adopt(id, now, { data: before!.data }); throw new Refuse(409, 'This post has already been sent.'); }
      }
      adopt(id, known ? await pfm!.update(known, payload) : await pfm!.create(payload));
    } catch (e) {
      if (e instanceof Refuse) throw e;
      if (e instanceof PostForMeError && !e.unsure) {
        if (!before && when.kind === 'draft') { set(id, { status: 'draft', scheduled_at: null, sent_at: null, error: e.message }); return; } // kept here at least
        set(id, back);
        throw e;
      }
      // no clear answer: leave it as "sending" for the checker to settle
    }
  }

  async function removeRemote(remote: string) {
    try {
      const now = await pfm!.get(remote);
      if (now.status === 'processing' || now.status === 'processed') throw new Refuse(409, 'This post has already been sent.');
      await pfm!.remove(remote);
    } catch (e) { if (!(e instanceof PostForMeError && e.status === 404)) throw e; }
  }

  // --- following up ---------------------------------------------------------
  const due = (r: Row, now: number) => {
    if (r.status === 'scheduled' && (!r.scheduled_at || Date.parse(r.scheduled_at) > now)) return false;
    const age = now - Math.max(r.scheduled_at ? Date.parse(r.scheduled_at) : 0, r.sent_at || 0);
    return now - r.checked_at >= (age < 15 * MIN ? 0 : age < 6 * HOUR ? 5 * MIN : HOUR);
  };

  async function check(r: Row, now: number) {
    set(r.id, { checked_at: now });
    const since = now - (r.status === 'sending' ? r.sent_at || 0 : Math.max(r.scheduled_at ? Date.parse(r.scheduled_at) : 0, r.sent_at || 0));
    let remote: RemotePost | null;
    try { remote = r.remote_id ? await pfm!.get(r.remote_id) : await pfm!.find(externalId(r.id)); }
    catch (e) {
      if (!(e instanceof PostForMeError)) throw e;
      if (e.status === 404) return finish(r, 'failed', [], 'This post is no longer at Post for Me.');
      if (since > 72 * HOUR && r.status !== 'sending') return finish(r, 'failed', [], 'Post for Me never reported a result. Check the pages themselves.');
      return; // try again later
    }
    // somebody may have saved it while we were asking
    const fresh = row(r.id, r.user_id);
    if (!fresh || fresh.updated_at !== r.updated_at || fresh.status !== r.status) return;
    if (!remote) {
      if (since > NOT_FOUND_AFTER) set(r.id, { status: 'draft', scheduled_at: null, sent_at: r.sent_at, error: 'This never reached Post for Me, so nothing was posted. Schedule it again.' });
      return;
    }
    // a change to an existing post went unanswered, so what is there may be the older version
    const doubt = r.status === 'sending' && r.remote_id && (remote.status === 'draft' || remote.status === 'scheduled');
    if (remote.status !== 'processed') return adopt(r.id, remote, doubt ? { error: 'Post for Me didn’t confirm your last change. Open this, check it, and save it again.' } : {});
    const wanted = (JSON.parse(r.data) as PublishContent).accounts;
    const got = await pfm!.results(remote.id);
    const results = wanted.map((a): PublishResult => got.find((g) => g.accountId === a) || { accountId: a, ok: false, url: null, error: 'No result was reported. Check the page itself.' });
    if (got.length < wanted.length && since < 15 * MIN) return set(r.id, { remote_id: remote.id, status: 'processing', results: JSON.stringify(results.filter((x) => got.some((g) => g.accountId === x.accountId))) });
    const ok = results.filter((x) => x.ok).length;
    finish({ ...r, remote_id: remote.id }, ok === results.length ? 'posted' : ok ? 'partial' : 'failed', results, null);
  }

  function finish(r: Row, status: PublishStatus, results: PublishResult[], error: string | null) {
    set(r.id, { remote_id: r.remote_id, status, results: JSON.stringify(results), error });
    const name = publishName(view(row(r.id, r.user_id)!)), bad = results.filter((x) => !x.ok).length, pages = (n: number) => `${n} page${n === 1 ? '' : 's'}`;
    const title = status === 'posted' ? `Posted to ${pages(results.length)}` : status === 'partial' ? `${bad} of ${pages(results.length)} failed` : 'A post didn’t go out';
    opts.notify?.(r.user_id, { title, body: name, tag: `publish:${r.id}`, url: `/publish/${r.id}` }).catch(() => {});
  }

  let running = false;
  async function tick(now = clock()): Promise<void> {
    if (!pfm || running) return;
    running = true;
    try {
      const rows = db.prepare(`SELECT * FROM publish_posts WHERE status IN ('sending','scheduled','processing') ORDER BY checked_at`).all() as Row[];
      for (const r of rows.filter((x) => due(x, now) && !(x.status === 'sending' && now - (x.sent_at || 0) < SAVE_MS)).slice(0, PER_TICK)) await check(r, now);
      db.prepare(`DELETE FROM publish_media WHERE at < ? AND NOT EXISTS (SELECT 1 FROM publish_posts p WHERE json_extract(p.data,'$.media.url')=publish_media.url)`).run(now - 48 * HOUR);
    } finally { running = false; }
  }
  function start(everyMs = 30_000) {
    if (!pfm) return;
    return setInterval(() => tick().catch((e) => console.error('[margin] publishing check failed', (e as Error).message)), everyMs);
  }

  // --- routes ---------------------------------------------------------------
  const router = Router();
  const json = jsonBody({ limit: '300kb' });
  router.use(requireAuth(db, ['session'])); // a signed-in person: assistants' keys can't post
  const all = (uid: string) => {
    const rows = db.prepare(`SELECT * FROM publish_posts WHERE user_id=? AND status NOT IN ('posted','partial','failed')
      UNION ALL SELECT * FROM (SELECT * FROM publish_posts WHERE user_id=? AND status IN ('posted','partial','failed') ORDER BY scheduled_at DESC LIMIT 100)`).all(uid, uid) as Row[];
    return { configured: true, accounts: accounts(uid), posts: rows.map(view) };
  };
  const uidOf = (req: unknown) => (req as AuthedRequest).user.id;
  const fail = (res: Response, e: unknown) => {
    if (e instanceof Refuse) return res.status(e.status).json({ error: e.message });
    if (e instanceof PostForMeError) return res.status(e.status === 429 ? 429 : e.status >= 400 && e.status < 500 && ![401, 403].includes(e.status) ? 400 : 502).json({ error: e.message });
    console.error('[margin] publishing failed', (e as Error).message);
    return res.status(500).json({ error: 'Something went wrong. Reopen the post to see where it stands.' });
  };

  router.get('/', (req, res) => {
    const uid = uidOf(req);
    if (!isOwner(uid)) return res.json({ configured: false, owner: false, accounts: [], posts: [] });
    if (!pfm) return res.json({ configured: false, owner: true, accounts: [], posts: [] });
    res.json(all(uid));
  });
  router.use((req, res, next) => {
    if (!pfm || !isOwner(uidOf(req))) return res.status(403).json({ error: 'Publishing isn’t set up for this account.' });
    next();
  });
  router.use(rateLimit(120, 5 * MIN));

  router.post('/connect', json, async (req, res) => {
    if (!(PLATFORMS as readonly unknown[]).includes(req.body?.platform)) return res.status(400).json({ error: 'Choose a platform' });
    try { res.json({ url: await pfm!.connectUrl(req.body.platform as Platform) }); } catch (e) { fail(res, e); }
  });
  router.post('/accounts/refresh', async (req, res) => {
    try { await refreshAccounts(uidOf(req)); res.json(all(uidOf(req))); } catch (e) { fail(res, e); }
  });
  router.put('/accounts/:id', json, (req, res) => {
    db.prepare('UPDATE publish_accounts SET brand=? WHERE id=? AND user_id=?').run(String(req.body?.brand || '').trim().slice(0, 60), req.params.id, uidOf(req));
    res.json(all(uidOf(req)));
  });
  router.delete('/accounts/:id', async (req, res) => {
    const uid = uidOf(req);
    if (!accounts(uid).some((a) => a.id === req.params.id)) return res.status(404).json({ error: 'Not found' });
    try { await pfm!.disconnect(req.params.id); await refreshAccounts(uid); res.json(all(uid)); } catch (e) { fail(res, e); }
  });

  router.post('/upload', async (req, res) => {
    try {
      const { mediaUrl, uploadUrl } = await pfm!.uploadUrl();
      db.prepare('INSERT OR REPLACE INTO publish_media (url,user_id,at) VALUES (?,?,?)').run(mediaUrl, uidOf(req), clock());
      res.json({ mediaUrl, uploadUrl });
    } catch (e) { fail(res, e); }
  });

  router.put('/posts/:id', json, async (req, res) => {
    const uid = uidOf(req), body = Save.safeParse(req.body), id = req.params.id;
    if (!body.success || !/^[\w-]{8,60}$/.test(id)) return res.status(400).json({ error: 'That post couldn’t be read. Reload the page and try again.' });
    if (!row(id, uid) && db.prepare('SELECT 1 FROM publish_posts WHERE id=?').get(id)) return res.status(404).json({ error: 'Not found' });
    try { await save(uid, id, body.data.content, body.data.when, body.data.updatedAt); res.json({ ...all(uid), post: view(row(id, uid)!) }); } catch (e) { fail(res, e); }
  });

  /** a fresh draft for the pages that failed; the video was deleted, so it needs uploading again */
  router.post('/posts/:id/again', (req, res) => {
    const uid = uidOf(req), r = row(req.params.id, uid);
    if (!r || !publishFinal(r.status)) return res.status(404).json({ error: 'Not found' });
    const p = view(r), bad = p.results.filter((x) => !x.ok).map((x) => x.accountId), id = crypto.randomUUID(), at = iso();
    const content = { ...(JSON.parse(r.data) as PublishContent), media: null, accounts: bad.length ? bad : p.accounts };
    db.prepare(`INSERT INTO publish_posts (id,user_id,data,status,results,checked_at,created_at,updated_at) VALUES (?,?,?,'draft','[]',0,?,?)`).run(id, uid, JSON.stringify(content), at, at);
    res.json({ ...all(uid), post: view(row(id, uid)!) });
  });

  router.delete('/posts/:id', async (req, res) => {
    const uid = uidOf(req), r = row(req.params.id, uid);
    if (!r) return res.json(all(uid));
    try {
      if (!publishFinal(r.status)) {
        if (publishLocked(view(r), clock())) throw new Refuse(409, 'This post is about to go out or already on its way, so it can’t be deleted now.');
        const remote = r.remote_id ?? (r.sent_at ? (await pfm!.find(externalId(r.id)))?.id : undefined);
        if (remote) await removeRemote(remote);
      }
      db.prepare('DELETE FROM publish_posts WHERE id=?').run(r.id);
      res.json(all(uid));
    } catch (e) { fail(res, e); }
  });

  return { router, tick, start };
}
