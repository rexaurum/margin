// Social Studio on the server: everything under /api/social.

import crypto from 'node:crypto';
import path from 'node:path';
import { Router, json as jsonBody, type Request, type Response } from 'express';
import { z } from 'zod';
import { emptySocial, formatDay, formatTime, instantToLocal, isPlatform, itemsCsv, PLATFORMS, platformName, socialName, todayIn, type Platform, type SocialContent, type SocialEvent, type SocialTemplate } from '@margin/shared';
import type { DB } from '../db';
import { rateLimit, requireAuth, type AuthedRequest } from '../auth';
import { appHome, createAccounts } from './accounts';
import { AI_MODELS, askAi } from './ai';
import { createDrive } from './drive';
import { createEngine, Refuse } from './engine';
import { hookRouter, hookWord } from './hooks';
import { createHttp, SocialError, type Fetch } from './http';
import { createMedia } from './media';
import { APIS, type PlatformApi } from './platforms';
import { createStats } from './stats';
import { createVault } from './vault';
import { createIntel } from '../intel';
import { createRead, type Read } from '../intel/read';

export type Notify = (userId: string, n: { title: string; body: string; tag: string; url: string }) => Promise<unknown>;
export interface SocialOptions { dataDir?: string; publicUrl?: string; notify?: Notify; now?: () => number; fetch?: Fetch; apis?: Partial<Record<Platform, PlatformApi>>; mediaMb?: number; freeBytes?: () => number; /** reads Content Intelligence's public feeds */ read?: Read }
export interface SocialPrefs { onPosted: boolean; onFailed: boolean; xStats: boolean }

const S = z.string(), id = S.max(100), Format = z.enum(['post', 'reel', 'story']);
const Content = z.object({
  text: S.max(70_000), tags: S.max(2000), link: S.max(2048), title: S.max(300), media: z.array(id).max(35), accounts: z.array(id).max(60),
  per: z.record(id, z.object({ text: S.max(70_000).optional(), tags: S.max(2000).optional(), media: z.array(id).max(35).optional(), format: Format.optional(), board: id.optional() }).strict()),
  youtube: z.object({ privacy: z.enum(['public', 'unlisted', 'private']), kids: z.boolean().nullable(), thumbnail: id.nullable() }),
  tiktok: z.object({ mode: z.enum(['inbox', 'direct']), privacy: S.max(60).nullable(), comment: z.boolean(), duet: z.boolean(), stitch: z.boolean(), ownBrand: z.boolean(), paidBrand: z.boolean() }),
  ai: z.boolean(), source: z.object({ kind: z.enum(['note', 'task']), id, title: S.max(500) }).nullable(),
});
const Tz = S.max(60).refine((t) => { try { new Intl.DateTimeFormat('en', { timeZone: t }); return true; } catch { return false; } });
const Day = S.regex(/^\d{4}-\d\d-\d\d$/), At = S.max(40), Key = S.regex(/^[\w-]{8,60}$/);
const WhenZ = z.discriminatedUnion('kind', [z.object({ kind: z.literal('draft'), at: At.nullable().optional() }), z.object({ kind: z.literal('now') }), z.object({ kind: z.literal('at'), at: At })]);
const SeriesZ = z.object({ name: S.min(1).max(100), content: Content, variants: z.array(S.max(70_000)).max(60), rule: z.object({ freq: z.enum(['day', 'week', 'month', 'year']), interval: z.number().int().min(1).max(60), byDay: z.array(z.number().int().min(0).max(6)).optional(), monthDay: z.number().int().min(1).max(31).optional(), mode: z.literal('fixed'), anchor: Day.nullable().optional(), text: S.max(200) }), time: S.regex(/^\d\d:\d\d$/), tz: Tz, start: Day, until: Day.nullable(), active: z.boolean() });

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const page = (title: string, body: string) => `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light dark"><title>${esc(title)}</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;font:16px/1.5 system-ui,sans-serif;background:#FAF8F3;color:#25241F}main{max-width:420px;padding:24px;text-align:center}h1{font:500 26px/1.2 Georgia,serif}a{display:inline-block;margin-top:10px;padding:11px 20px;border-radius:10px;background:#354BD2;color:#fff;text-decoration:none;font-weight:600}@media(prefers-color-scheme:dark){body{background:#1B1A17;color:#ECE8DF}a{background:#98A6FF;color:#14183A}}</style><main><h1>${esc(title)}</h1><p>${esc(body)}</p><a href="/studio/accounts">Back to Margin</a></main></html>`;

export function createSocial(db: DB, o: SocialOptions = {}) {
  const now = o.now || Date.now, apis = { ...APIS, ...o.apis } as Record<Platform, PlatformApi>;
  const vault = createVault(o.dataDir || null), http = createHttp(o.fetch), dir = path.join(o.dataDir || path.join(process.cwd(), 'data'), 'social');
  const prefs = (uid: string): SocialPrefs => ({ onPosted: true, onFailed: true, xStats: false, ...JSON.parse((db.prepare('SELECT data FROM social_prefs WHERE user_id=?').get(uid) as { data: string } | undefined)?.data || '{}') });
  const log = (uid: string, level: SocialEvent['level'], text: string, at: { postId?: string | null; accountId?: string | null } = {}) => {
    db.prepare('INSERT INTO social_events (user_id,at,level,text,post_id,account_id) VALUES (?,?,?,?,?,?)').run(uid, new Date(now()).toISOString(), level, text.slice(0, 500), at.postId ?? null, at.accountId ?? null);
    if (level === 'error') console.warn(`[margin] social: ${text.slice(0, 200)}`);
  };
  const send = (uid: string, n: Parameters<Notify>[1]) => { o.notify?.(uid, n).catch(() => {}); };
  const accounts = createAccounts({ db, vault, http, now, apis, log, notify: send, drive: () => drive });
  const limitMb = o.mediaMb ?? 400, media = createMedia(db, { dir, vault, publicUrl: o.publicUrl, limitMb, now, free: o.freeBytes, fetchDrive: (...a) => drive.download(...a) });
  const drive = createDrive({ db, vault, http, fetch: o.fetch || fetch, now, app: () => accounts.app('youtube'), log, notify: send, add: media.addDrive, maxBytes: limitMb * 1024 * 1024 });
  const engine = createEngine({ db, accounts, media, apis, now, log, notify: (uid, ok, n) => { const p = prefs(uid); if (ok ? p.onPosted : p.onFailed) send(uid, n); } });
  const stats = createStats({ db, accounts, apis, now, log, wantsX: (uid) => prefs(uid).xStats });
  const isOwner = (uid: string) => (db.prepare('SELECT id FROM users ORDER BY created_at, rowid LIMIT 1').get() as { id: string } | undefined)?.id === uid;

  const intel = createIntel({ db, accounts, vault, http, stats, engine, now, log, notify: send, read: o.read || createRead(o.publicUrl), isOwner });

  // --- background work ----------------------------------------------------------
  let slowAt = 0;
  /** hourly chores, kept away from sending so a slow platform can't hold up a post */
  async function slow() {
    if (now() - slowAt < 3600_000) return;
    slowAt = now();
    engine.makeSeries(); media.sweep();
    db.prepare('DELETE FROM social_events WHERE id <= (SELECT MAX(id) FROM social_events) - 5000 OR at < ?').run(new Date(now() - 120 * 86400_000).toISOString());
    remind(); await accounts.upkeep(); await drive.upkeep(); await lookAhead();
  }
  // --- posts waiting for a person's OK ---
  const asked = new Map<string, number>(), clock = (t: string, tz: string) => { const l = instantToLocal(Date.parse(t), tz); return `${formatDay(l.date, todayIn(tz, now()))}, ${formatTime(l.time)}`; };
  /** one message for a batch: it waits until the assistant has stopped adding for a moment */
  function ask() {
    for (const [u, t] of asked) {
      if (now() - t < 15_000) continue;
      asked.delete(u);
      const ps = engine.asking(u), p = ps[0];
      if (!p || !prefs(u).onFailed) continue;
      const many = ps.length > 1, n = new Set(p.accounts).size;
      send(u, { title: many ? `${ps.length} posts are waiting for your OK` : `OK to post ${clock(p.scheduledAt!, p.tz)}?`, body: many ? ps.slice(0, 4).map((x) => socialName(x)).join(' · ').slice(0, 200) : `${socialName(p)} · ${n} account${n === 1 ? '' : 's'}`, tag: 'social:approve', url: '/studio/approve' });
    }
  }
  /** once, a few hours before the time it was planned for */
  function remind() {
    for (const { user_id: u } of db.prepare(`SELECT DISTINCT user_id FROM social_posts WHERE status='draft' AND by_whom='assistant' AND scheduled_at BETWEEN ? AND ?`).all(now(), now() + 3 * 3600_000) as { user_id: string }[]) {
      const left = engine.asking(u).filter((p) => now() - Date.parse(p.updatedAt) > 3600_000 && !looked.has(`ok:${p.id}`)), within = (h: number) => left.filter((p) => Date.parse(p.scheduledAt!) - now() <= h * 3600_000), ps = within(12); // the rest of the day's with it, not one message each
      if (!within(3).length || !prefs(u).onFailed) continue;
      ps.forEach((p) => looked.set(`ok:${p.id}`, now()));
      send(u, { title: ps.length === 1 ? 'A post still needs your OK' : `${ps.length} posts still need your OK`, body: `${socialName(ps[0])} is planned for ${clock(ps[0].scheduledAt!, ps[0].tz)}. It won’t go out unless you approve it.`, tag: 'social:approve', url: '/studio/approve' });
    }
  }
  const looked = new Map<string, number>();
  /** a video that left Drive, or changed there, is better found out the day before than at posting time */
  async function lookAhead() {
    for (const [k, t] of looked) if (now() - t > 2 * 86400_000) looked.delete(k);
    for (const p of db.prepare(`SELECT id, user_id, data FROM social_posts WHERE status='scheduled' AND scheduled_at BETWEEN ? AND ?`).all(now(), now() + 86400_000) as { id: string; user_id: string; data: string }[]) {
      const c = JSON.parse(p.data) as SocialContent;
      for (const m of media.drives([...new Set([...c.media, ...Object.values(c.per || {}).flatMap((x) => x.media || [])])])) {
        const k = `${p.id}:${m.id}`;
        if (looked.has(k)) continue;
        try { await drive.check(p.user_id, m.source, m.name); looked.set(k, now()); }
        catch (e) { if (!(e instanceof SocialError) || e.kind !== 'refused') continue; looked.set(k, now()); log(p.user_id, 'error', e.message, { postId: p.id }); send(p.user_id, { title: 'A scheduled post needs a look', body: e.message, tag: `social:post:${p.id}`, url: `/studio/${p.id}` }); }
      }
    }
  }
  /** everything due, to the end (tests) */
  async function tick(): Promise<void> { ask(); await slow(); await engine.tick(); media.giveBack(); }
  const failed = (e: unknown) => console.error('[margin] Social Studio check failed', (e as Error).message);
  const kick = () => { setImmediate(() => { try { engine.pump(); media.giveBack(); } catch (e) { failed(e); } }); };
  function start(everyMs = 10_000) {
    const round = () => { kick(); try { ask(); } catch (e) { failed(e); } slow().catch(failed); };
    round();
    return [setInterval(round, everyMs), setInterval(() => stats.tick().catch(failed), 60_000), intel.start()];
  }

  // --- helpers --------------------------------------------------------------------
  const router = Router(), json = jsonBody({ limit: '2mb' }), uid = (r: Request) => (r as AuthedRequest).user.id;
  const base = (r: Request) => o.publicUrl || `${r.protocol}://${r.get('host')}`, back = (r: Request) => (p: Platform) => `${base(r)}/api/social/callback/${p}`;
  const say = (res: Response, e: unknown) => {
    if (e instanceof Refuse) return res.status(e.status).json({ error: e.message });
    if (e instanceof SocialError) return res.status(e.kind === 'refused' || e.kind === 'auth' ? 400 : e.kind === 'rate' ? 429 : 502).json({ error: e.message });
    if (e instanceof z.ZodError) return res.status(400).json({ error: 'That couldn’t be read. Reload the page and try again.' });
    console.error('[margin] Social Studio request failed', (e as Error).message);
    return res.status(500).json({ error: 'Something went wrong. Reload to see where things stand.' });
  };
  const does = (go: (req: Request, u: string) => unknown) => async (req: Request, res: Response) => { try { res.json((await go(req, uid(req))) ?? { ok: true }); } catch (e) { say(res, e); } };
  const templates = (u: string) => (db.prepare('SELECT * FROM social_templates WHERE user_id=? ORDER BY name').all(u) as any[]).map((t): SocialTemplate => ({ id: t.id, name: t.name, content: { ...emptySocial(), ...JSON.parse(t.data) }, updatedAt: t.updated_at }));
  const all = (u: string) => ({
    owner: isOwner(u), accounts: accounts.list(u), posts: engine.list(u), media: media.list(u), space: media.space(), templates: templates(u), series: engine.series(u), prefs: prefs(u),
    brands: (db.prepare('SELECT id, name, color, tags FROM social_brands WHERE user_id=? ORDER BY name').all(u)),
    ready: Object.fromEntries(PLATFORMS.map((p) => [p, !!apis[p].password || !!db.prepare('SELECT 1 FROM social_apps WHERE platform=?').get(appHome(p))])),
    ai: !!db.prepare(`SELECT 1 FROM social_apps WHERE platform='ai'`).get(), reachable: !!o.publicUrl?.startsWith('https://'), drive: { ready: !!accounts.app('youtube'), accounts: drive.list(u), done: drive.done(u) },
  });

  // --- open addresses: each carries its own proof ------------------------------------
  const open = rateLimit(60, 60_000);
  // with more than one person on this server, someone could pass their link on; say whose Margin it is first
  router.get('/go/:go', open, (req, res, next) => {
    const who = (db.prepare('SELECT COUNT(*) AS n FROM users').get() as { n: number }).n > 1 && accounts.whose(req.params.go);
    if (!who) return next();
    res.setHeader('Cache-Control', 'no-store');
    res.type('html').send(page('Connect to this Margin?', `This gives the Margin account ${who} permission to post for you. Only go on if that’s you.`).replace('<a href="/studio/accounts">Back to Margin</a>', '<form method="post"><button style="font:600 16px system-ui;margin-top:10px;padding:11px 20px;border:0;border-radius:10px;background:#354BD2;color:#fff">Yes, that’s me</button></form>'));
  });
  router.all('/go/:go', open, (req, res) => {
    if (req.method !== 'GET' && req.method !== 'POST') return res.sendStatus(405);
    const g = accounts.go(req.params.go, back(req));
    if (!g) return res.status(410).type('html').send(page('This link has expired', 'Go back to Margin and choose the platform again.'));
    res.setHeader('Set-Cookie', `margin_social=${g.cookie}; HttpOnly; SameSite=Lax; Path=/api/social; Max-Age=${g.minutes * 60}${base(req).startsWith('https') ? '; Secure' : ''}`);
    res.setHeader('Cache-Control', 'no-store');
    res.redirect(303, g.url);
  });
  router.get('/callback/:platform', open, async (req, res) => {
    const q = (k: string) => (typeof req.query[k] === 'string' ? (req.query[k] as string) : undefined);
    res.setHeader('Content-Security-Policy', `default-src 'none'; style-src 'unsafe-inline'`); res.setHeader('Cache-Control', 'no-store');
    try {
      const r = await accounts.finish(req.params.platform, { state: q('state'), code: q('code'), error: q('error'), picked: q('picked_file_ids') }, /(?:^|;\s*)margin_social=([\w-]+)/.exec(req.headers.cookie || '')?.[1] || '', back(req));
      res.type('html').send(page(r.title, r.text));
    } catch (e) {
      if (!(e instanceof SocialError)) console.error('[margin] social sign-in failed', (e as Error).message);
      res.status(400).type('html').send(page('That didn’t connect', e instanceof SocialError ? e.message : 'Something went wrong. Try again from Margin.'));
    }
  });
  router.get('/file/:token/:name', (req, res) => {
    const f = media.serve(req.params.token);
    if (!f) return res.sendStatus(404);
    res.setHeader('Content-Type', f.mime); res.setHeader('Cache-Control', 'private, max-age=43200'); res.setHeader('Content-Security-Policy', `default-src 'none'; sandbox`); res.setHeader('X-Robots-Tag', 'noindex');
    res.sendFile(f.path, { headers: { 'Content-Type': f.mime }, dotfiles: 'allow' }, (e) => { if (e && !res.headersSent) res.sendStatus(404); });
  });
  router.use('/in', rateLimit(240, 60 * 60_000), media.door);
  router.use('/hooks', hookRouter({ db, accounts, engine, vault, now, kick }));

  // --- signed in from here: a person, never an assistant's key -----------------------
  router.use(requireAuth(db, ['session']));
  router.use('/media', media.router);
  router.use(rateLimit(600, 5 * 60_000));
  router.get('/', does((_r, u) => all(u)));
  router.use('/intel', intel.routes(does, json));

  const ownerOnly = (u: string) => { if (!isOwner(u)) throw new Refuse(403, 'Only the owner of this Margin server can change this.'); };
  router.get('/apps', does((req, u) => { ownerOnly(u); return { apps: PLATFORMS.filter((p) => !apis[p].password).map((p) => { const a = accounts.app(p); return { platform: p, id: a?.id || '', set: !!a, options: a?.options || {}, redirect: back(req)(p), hook: ['facebook', 'instagram', 'threads', 'tiktok'].includes(p) ? `${base(req)}/api/social/hooks/${p}` : null, word: ['facebook', 'instagram', 'threads'].includes(p) ? hookWord(vault, p) : null }; }), ai: { set: !!accounts.app('ai' as Platform), model: accounts.app('ai' as Platform)?.id || AI_MODELS[0], models: AI_MODELS } }; }));
  router.put('/apps/:platform', json, does((req, u) => {
    ownerOnly(u);
    const p = req.params.platform, b = z.object({ id: S.trim().min(1).max(300), secret: S.trim().max(600).nullable(), options: z.record(S.max(20), z.boolean()).default({}) }).parse(req.body);
    if (p !== 'ai' && (!isPlatform(p) || apis[p].password)) throw new Refuse(404, 'Not found');
    if (p === 'ai' && !(AI_MODELS as readonly string[]).includes(b.id)) throw new Refuse(400, 'Choose a model from the list.');
    accounts.saveApp(p as Platform, b.id, b.secret || null, b.options);
    return all(u);
  }));
  router.delete('/apps/:platform', does((req, u) => { ownerOnly(u); db.prepare('DELETE FROM social_apps WHERE platform=?').run(appHome(req.params.platform as Platform)); return all(u); }));

  router.post('/connect/:platform', does((req, u) => { if (!isPlatform(req.params.platform)) throw new Refuse(404, 'Not found'); return { url: `${base(req)}/api/social/go/${accounts.begin(u, req.params.platform)}` }; }));
  router.post('/drive', json, does((req, u) => { const g = accounts.beginDrive(u, req.body?.other === true); return { url: `${base(req)}/api/social/go/${g.go}`, batch: g.batch }; }));
  router.delete('/drive/:id', does((req, u) => { const n = media.needs(u, req.params.id); if (n) throw new Refuse(409, `${n === 1 ? 'A waiting post uses' : `${n} waiting posts use`} videos from this Drive. Let them go out first, or take the videos off.`); drive.disconnect(u, req.params.id); return all(u); }));
  router.post('/password/:platform', rateLimit(10, 10 * 60_000), json, does(async (req, u) => { if (!isPlatform(req.params.platform)) throw new Refuse(404, 'Not found'); const b = z.object({ handle: S.trim().min(3).max(300), password: S.trim().min(4).max(300) }).parse(req.body); await accounts.password(u, req.params.platform, b.handle, b.password); return all(u); }));
  router.put('/accounts/:id', json, does((req, u) => {
    const b = z.object({ paused: z.boolean().optional(), brandId: id.nullable().optional() }).parse(req.body);
    if (b.brandId && !db.prepare('SELECT 1 FROM social_brands WHERE id=? AND user_id=?').get(b.brandId, u)) throw new Refuse(404, 'Not found');
    if (b.paused !== undefined) db.prepare('UPDATE social_accounts SET paused=? WHERE id=? AND user_id=?').run(Number(b.paused), req.params.id, u);
    if (b.brandId !== undefined) db.prepare('UPDATE social_accounts SET brand_id=? WHERE id=? AND user_id=?').run(b.brandId, req.params.id, u);
    return all(u);
  }));
  router.post('/accounts/:id/check', does(async (req, u) => { await accounts.refreshExtra(u, req.params.id); return all(u); }));
  router.delete('/accounts/:id', does(async (req, u) => { await accounts.disconnect(u, req.params.id); return all(u); }));
  router.put('/brands/:id', json, does((req, u) => {
    const b = z.object({ name: S.trim().min(1).max(60), color: z.number().int().min(0).max(5), tags: S.max(500) }).parse(req.body), key = Key.parse(req.params.id);
    const r = db.prepare('INSERT INTO social_brands (id,user_id,name,color,tags) VALUES (?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name, color=excluded.color, tags=excluded.tags WHERE user_id=excluded.user_id').run(key, u, b.name, b.color, b.tags);
    if (!r.changes) throw new Refuse(404, 'Not found');
    return all(u);
  }));
  router.delete('/brands/:id', does((req, u) => { db.prepare('DELETE FROM social_brands WHERE id=? AND user_id=?').run(req.params.id, u); return all(u); }));
  router.put('/prefs', json, does((req, u) => { const b = z.object({ onPosted: z.boolean(), onFailed: z.boolean(), xStats: z.boolean() }).parse(req.body); db.prepare('INSERT INTO social_prefs VALUES (?,?) ON CONFLICT(user_id) DO UPDATE SET data=excluded.data').run(u, JSON.stringify(b)); return all(u); }));

  // --- posts -----------------------------------------------------------------------
  router.put('/posts/:id', json, does((req, u) => {
    const b = z.object({ content: Content, when: WhenZ, tz: Tz, updatedAt: S.max(40).nullable() }).parse(req.body);
    let post = engine.save(u, Key.parse(req.params.id), b.content, b.when, b.tz, b.updatedAt);
    if (b.when.kind === 'now') { engine.fire(); post = engine.view(engine.post(u, post.id)!); kick(); } // already on its way by the time the app hears back
    return { ...all(u), post };
  }));
  router.post('/posts/bulk', json, does((req, u) => { const b = z.object({ tz: Tz, items: z.array(z.object({ id: Key, content: Content, at: At.nullable(), draft: z.boolean().optional() })).min(1).max(100) }).parse(req.body); engine.saveMany(u, b.items, b.tz); return all(u); }));
  router.post('/posts/approve', json, does((req, u) => { const r = engine.approve(u, z.object({ items: z.array(z.object({ id, updatedAt: S.max(40) })).min(1).max(100) }).parse(req.body).items); return { ...all(u), ...r }; }));
  router.post('/posts/shift', json, does((req, u) => { const b = z.object({ ids: z.array(id).min(1).max(200), days: z.number().int().min(-60).max(60) }).parse(req.body); engine.shift(u, b.ids, b.days); return all(u); }));
  router.put('/posts/:id/time', json, does((req, u) => { const b = z.object({ at: At, updatedAt: S.max(40) }).parse(req.body); const post = engine.move(u, req.params.id, b.at, b.updatedAt); return { ...all(u), post }; }));
  router.post('/posts/:id/duplicate', does((req, u) => { const post = engine.duplicate(u, req.params.id); return { ...all(u), post }; }));
  router.post('/posts/:id/retry', json, does((req, u) => { const b = z.object({ only: z.array(id).nullable(), sendAgain: z.boolean(), check: z.boolean().default(false) }).parse(req.body); engine.retry(u, req.params.id, b.only, b.sendAgain, b.check); kick(); return all(u); }));
  router.post('/posts/:id/stop', does((req, u) => { const late = engine.stop(u, req.params.id); return { ...all(u), late }; }));
  router.post('/deliveries/:id/there', json, does((req, u) => { const url = z.object({ url: S.max(2000).nullable() }).parse(req.body).url; engine.confirmThere(u, req.params.id, url && /^https:\/\//.test(url) ? url : null); return all(u); }));
  router.delete('/posts/:id', does((req, u) => { engine.remove(u, req.params.id); return all(u); }));

  router.put('/templates/:id', json, does((req, u) => {
    const b = z.object({ name: S.trim().min(1).max(100), content: Content }).parse(req.body), key = Key.parse(req.params.id);
    const r = db.prepare('INSERT INTO social_templates VALUES (?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name, data=excluded.data, updated_at=excluded.updated_at WHERE user_id=excluded.user_id').run(key, u, b.name, JSON.stringify(b.content), new Date(now()).toISOString());
    if (!r.changes) throw new Refuse(404, 'Not found');
    return all(u);
  }));
  router.delete('/templates/:id', does((req, u) => { db.prepare('DELETE FROM social_templates WHERE id=? AND user_id=?').run(req.params.id, u); return all(u); }));
  router.put('/series/:id', json, does((req, u) => { engine.saveSeries(u, Key.parse(req.params.id), SeriesZ.parse(req.body) as any); return all(u); }));
  router.delete('/series/:id', does((req, u) => { engine.removeSeries(u, req.params.id); return all(u); }));

  // --- numbers, history, help ---------------------------------------------------------
  router.get('/insights', does((_r, u) => stats.data(u)));
  router.post('/insights/refresh', does(async (_r, u) => { await stats.refresh(u); return { ...stats.data(u), accounts: accounts.list(u) }; }));
  router.get('/insights.csv', (req, res) => { const u = uid(req); res.type('text/csv; charset=utf-8').send('\uFEFF' + itemsCsv(stats.data(u).items, accounts.list(u), (req as AuthedRequest).user.tz)); });
  router.get('/events', does((_r, u) => ({ events: (db.prepare('SELECT id, at, level, text, post_id AS postId, account_id AS accountId FROM social_events WHERE user_id=? ORDER BY id DESC LIMIT 300').all(u) as SocialEvent[]) })));
  router.post('/ai', rateLimit(40, 60 * 60_000), json, does(async (req, u) => {
    const b = z.object({ task: z.enum(['captions', 'platforms', 'hashtags', 'video', 'plan']), content: Content, hint: S.max(2000) }).parse(req.body), key = accounts.app('ai' as Platform), tz = (req as AuthedRequest).user.tz;
    if (!key) throw new Refuse(409, 'Writing help isn’t set up.');
    const today = instantToLocal(now(), tz).date, taken = engine.list(u, 0).filter((p) => p.status === 'scheduled' && p.scheduledAt).map((p) => instantToLocal(Date.parse(p.scheduledAt!), tz).date);
    return askAi(http, key, { ...b, accounts: accounts.list(u).filter((a) => b.content.accounts.includes(a.id)), items: stats.data(u, 120).items, mediaNames: media.pick(u, b.content.media).map((m) => m.name), today, tz, taken: [...new Set(taken)], used: intel.ai.counted(u, key.id) });
  }));

  /** what a connected assistant may do: read, and leave drafts for a person to approve */
  const assistant = {
    overview: (u: string) => ({ accounts: accounts.list(u), posts: engine.list(u, 20), brands: all(u).brands as { id: string; name: string; tags: string }[] }),
    insights: (u: string) => ({ ...stats.data(u, 120), accounts: accounts.list(u) }),
    draft(u: string, f: Partial<SocialContent>, at: string | null, tz: string) { const p = engine.save(u, crypto.randomUUID(), { ...emptySocial(), ...f, tags: f.tags ?? '' }, { kind: 'draft', at }, tz, null, 'assistant'); if (at) asked.set(u, now()); return p; },
    /** room for one video, and the address to send it to */
    invite: media.invite,
    media: (u: string, ids: string[]) => media.pick(u, ids),
    problems: engine.problems,
  };
  return { router, tick, start, accounts, media, engine, stats, intel, assistant };
}
export type Social = ReturnType<typeof createSocial>;
