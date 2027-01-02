// Connected accounts: signing in on the platform's own page, keeping access
// fresh, and noticing when it has ended. Tokens never leave this file unsealed
// except into a request to the platform they belong to.

import crypto from 'node:crypto';
import { isPlatform, platformName, type Platform, type SocialAccount } from '@margin/shared';
import type { DB } from '../db';
import { SocialError, type Http } from './http';
import type { Acct, Found, PlatformApi, PlatformApp, Tokens } from './platforms';
import type { Drive } from './drive';
import type { Vault } from './vault';

export interface AccountRow {
  id: string; user_id: string; platform: Platform; remote_id: string; name: string; handle: string; photo: string | null; brand_id: string | null; scopes: string;
  access: string; refresh: string | null; expires_at: number | null; refresh_expires_at: number | null; meta: string; extra: string; status: 'ok' | 'reconnect'; error: string | null;
  paused: number; cooldown_until: number | null; followers: number | null; stats_at: number; stats_error: string | null; refreshed_at: number; created_at: string;
}
export type Log = (userId: string, level: 'info' | 'warn' | 'error', text: string, at?: { postId?: string | null; accountId?: string | null }) => void;
interface Deps { db: DB; vault: Vault; http: Http; now: () => number; apis: Record<Platform, PlatformApi>; log: Log; notify: (userId: string, n: { title: string; body: string; tag: string; url: string }) => void; drive: () => Drive }
const sha = (s: string) => crypto.createHash('sha256').update(s).digest('base64url');
const HOUR = 3600_000, DAY = 24 * HOUR;
/** Instagram signs in through the Facebook app, so the two share one setup */
export const appHome = (p: Platform): Platform => (p === 'instagram' ? 'facebook' : p);

export function createAccounts(d: Deps) {
  const { db, vault, now } = d, ctx = { http: d.http, now };
  const row = (id: string) => db.prepare('SELECT * FROM social_accounts WHERE id=?').get(id) as AccountRow | undefined;
  const rows = (uid: string) => db.prepare('SELECT * FROM social_accounts WHERE user_id=? ORDER BY name, platform').all(uid) as AccountRow[];

  // --- the owner's developer apps --------------------------------------------
  function app(p: Platform): PlatformApp | null {
    const platform = appHome(p);
    const r = db.prepare('SELECT * FROM social_apps WHERE platform=?').get(platform) as { client_id: string; secret: string } | undefined;
    if (!r) return null;
    const s = vault.open(r.secret, `app:${platform}`);
    return s ? { id: r.client_id, ...JSON.parse(s) } : null;
  }
  function saveApp(p: Platform, id: string, secret: string | null, options: Record<string, boolean>) {
    const platform = appHome(p), keep = secret || app(platform)?.secret;
    if (!keep) throw new SocialError('refused', 'Enter the secret too.');
    db.prepare('INSERT INTO social_apps VALUES (?,?,?,?) ON CONFLICT(platform) DO UPDATE SET client_id=excluded.client_id, secret=excluded.secret, updated_at=excluded.updated_at').run(platform, id, vault.seal(JSON.stringify({ secret: keep, options }), `app:${platform}`), new Date(now()).toISOString());
  }

  // --- signing in -------------------------------------------------------------
  /** a one-time link that starts the platform's sign-in in the tab that opens it */
  function begin(uid: string, platform: Platform): string {
    if (!d.apis[platform].authorize || !app(platform)) throw new SocialError('refused', `Set up ${platformName(platform)} first.`);
    return start(uid, platform);
  }
  /** choosing videos in Google Drive, with the Google app that YouTube uses */
  function beginDrive(uid: string, other: boolean): { go: string; batch: string } {
    if (!app('youtube')) throw new SocialError('refused', 'Set up YouTube first. Google Drive uses the same Google app.');
    const batch = crypto.randomBytes(9).toString('base64url').replace(/[^\w]/g, 'x');
    return { go: start(uid, d.drive().key(batch, other)), batch };
  }
  function start(uid: string, platform: string): string {
    db.prepare('DELETE FROM social_oauth WHERE at<?').run(now() - HOUR);
    const go = crypto.randomBytes(24).toString('base64url');
    db.prepare('INSERT INTO social_oauth (state,go,user_id,platform,verifier,at) VALUES (?,?,?,?,?,?)').run(`-${sha(go)}`, sha(go), uid, platform, vault.seal(crypto.randomBytes(48).toString('base64url'), 'verifier'), now());
    return go;
  }
  const whose = (token: string) => (db.prepare('SELECT u.email FROM social_oauth o JOIN users u ON u.id=o.user_id WHERE o.go=? AND o.cookie IS NULL').get(sha(token)) as { email: string } | undefined)?.email;
  /** opened once, within five minutes: ties the sign-in to this browser and sends it on */
  function go(token: string, redirect: (p: Platform) => string): { url: string; cookie: string; minutes: number } | null {
    const r = db.prepare('SELECT * FROM social_oauth WHERE go=? AND cookie IS NULL AND at>?').get(sha(token), now() - 5 * 60_000) as { user_id: string; platform: string; verifier: string } | undefined, drive = !!r?.platform.startsWith('gdrive:'), p = (drive ? 'youtube' : r?.platform) as Platform, a = r && app(p);
    if (!r || !a) return null;
    const state = crypto.randomBytes(24).toString('base64url'), cookie = crypto.randomBytes(24).toString('base64url');
    db.prepare('UPDATE social_oauth SET state=?, cookie=? WHERE go=?').run(sha(state), sha(cookie), sha(token));
    const o = { app: a, redirect: redirect(p), state, challenge: sha(vault.open(r.verifier, 'verifier')!) };
    return { cookie, minutes: drive ? 55 : 20, url: drive ? d.drive().authorize(r.user_id, r.platform, o) : d.apis[p].authorize!(o) };
  }
  async function finish(platform: string, q: { state?: string; code?: string; error?: string; picked?: string }, cookie: string, redirect: (p: Platform) => string): Promise<{ title: string; text: string }> {
    const r = q.state ? (db.prepare('SELECT * FROM social_oauth WHERE state=? AND at > ? - (CASE WHEN platform LIKE \'gdrive:%\' THEN 3300000 ELSE 1200000 END)').get(sha(q.state), now()) as { user_id: string; platform: string; verifier: string; cookie: string | null } | undefined) : undefined, drive = !!r?.platform.startsWith('gdrive:'); // Google comes back to YouTube's address, the one it already knows
    if (q.state) db.prepare('DELETE FROM social_oauth WHERE state=?').run(sha(q.state));
    if (!r || (drive ? 'youtube' : r.platform) !== platform || !isPlatform(platform) || !r.cookie || r.cookie !== sha(cookie)) throw new SocialError('refused', 'This sign-in link has expired or was opened in another browser. Start again from Margin.');
    if (q.error || !q.code) throw new SocialError('refused', q.error === 'access_denied' || q.error === 'user_cancelled_authorize' ? 'You cancelled, so nothing was connected.' : `${platformName(platform)} didn’t allow this connection. Check the app’s settings and try again.`);
    const o = { app: app(platform)!, redirect: redirect(platform), code: q.code, verifier: vault.open(r.verifier, 'verifier')! };
    if (drive) return d.drive().finish(r.user_id, r.platform, { ...o, picked: q.picked || '' });
    const names = (await d.apis[platform].exchange!(ctx, o)).map((f) => { store(r.user_id, platform, f); return f.name; });
    return { title: 'Connected', text: `${names.join(', ')} on ${platformName(platform)}. You can close this tab.` };
  }
  async function password(uid: string, platform: Platform, handle: string, pw: string) {
    if (!d.apis[platform].password) throw new SocialError('refused', 'Connect this platform on its own page.');
    for (const f of await d.apis[platform].password!(ctx, handle, pw)) store(uid, platform, f);
  }

  const sealed = (id: string, t: Tokens) => ({ access: vault.seal(t.access, `access:${id}`), refresh: t.refresh ? vault.seal(t.refresh, `refresh:${id}`) : null });
  function store(uid: string, platform: Platform, f: Found) {
    const old = db.prepare('SELECT id FROM social_accounts WHERE user_id=? AND platform=? AND remote_id=?').get(uid, platform, f.remoteId) as { id: string } | undefined, id = old?.id || crypto.randomUUID();
    db.prepare(`INSERT INTO social_accounts (id,user_id,platform,remote_id,name,handle,photo,scopes,access,refresh,expires_at,refresh_expires_at,meta,extra,followers,refreshed_at,created_at)
      VALUES (@id,@uid,@platform,@remoteId,@name,@handle,@photo,@scopes,@access,@refresh,@expiresAt,@refreshExpiresAt,@meta,@extra,@followers,@at,@created)
      ON CONFLICT(user_id,platform,remote_id) DO UPDATE SET name=excluded.name, handle=excluded.handle, photo=excluded.photo, scopes=excluded.scopes, access=excluded.access, refresh=excluded.refresh,
        expires_at=excluded.expires_at, refresh_expires_at=excluded.refresh_expires_at, meta=excluded.meta, extra=excluded.extra, followers=COALESCE(excluded.followers, followers), refreshed_at=excluded.refreshed_at, status='ok', error=NULL, cooldown_until=NULL, stats_at=0, stats_error=NULL`)
      .run({ id, uid, platform, remoteId: f.remoteId, name: f.name.slice(0, 200), handle: (f.handle || f.name).slice(0, 200), photo: f.photo && /^https:\/\//.test(f.photo) ? f.photo : null, scopes: (f.tokens.scopes || []).join(' '), ...sealed(id, f.tokens), expiresAt: f.tokens.expiresAt ?? null, refreshExpiresAt: f.tokens.refreshExpiresAt ?? null, meta: JSON.stringify(f.meta || {}), extra: JSON.stringify(f.extra || {}), followers: f.followers ?? null, at: now(), created: new Date(now()).toISOString() });
    d.log(uid, 'info', `${old ? 'Reconnected' : 'Connected'} ${f.name} on ${platformName(platform)}.`, { accountId: id });
  }

  // --- keeping access ------------------------------------------------------------
  function ended(r: AccountRow, why: string) {
    if (row(r.id)?.status !== 'ok') return;
    db.prepare(`UPDATE social_accounts SET status='reconnect', error=? WHERE id=?`).run(why.slice(0, 300), r.id);
    d.log(r.user_id, 'error', `${r.name} on ${platformName(r.platform)} needs connecting again. ${why}`, { accountId: r.id });
    d.notify(r.user_id, { title: `Connect ${r.name} again`, body: `${platformName(r.platform)} no longer accepts Margin’s access, so posts won’t go out there.`, tag: `social:account:${r.id}`, url: '/studio/accounts' });
  }
  const busy = new Map<string, Promise<Acct>>();
  /** an account ready to use. One renewal at a time: most platforms' renewal tokens work once. */
  function use(id: string, force = false): Promise<Acct> {
    const going = busy.get(id);
    if (going) return going;
    const p = open(id, force).finally(() => busy.delete(id));
    busy.set(id, p);
    return p;
  }
  async function open(id: string, force: boolean): Promise<Acct> {
    const r = row(id);
    if (!r) throw new SocialError('refused', 'This account was disconnected.');
    if (r.status !== 'ok') throw new SocialError('auth', r.error || 'This account needs connecting again.');
    const api = d.apis[r.platform], access = vault.open(r.access, `access:${id}`), refresh = r.refresh ? vault.open(r.refresh, `refresh:${id}`) : null;
    if (!access) { ended(r, 'Margin’s encryption key changed.'); throw new SocialError('auth', 'This account needs connecting again.'); }
    const give = (token: string, scopes = r.scopes): Acct => ({ id, remoteId: r.remote_id, name: r.name, handle: r.handle, token, scopes: scopes.split(' ').filter(Boolean), meta: JSON.parse(r.meta) });
    const byAccess = r.platform === 'threads'; // renews the token itself, once it's a day old
    const due = r.expires_at != null && r.expires_at - now() < (api.renewMs ?? 5 * 60_000), can = !!api.refresh && (refresh != null || (byAccess && now() - r.refreshed_at > DAY));
    if ((due || force) && can) {
      try {
        const t = await api.refresh!(ctx, app(r.platform), { access, refresh }, JSON.parse(r.meta)), s = sealed(id, t);
        db.prepare('UPDATE social_accounts SET access=?, refresh=COALESCE(?, refresh), expires_at=?, refresh_expires_at=COALESCE(?, refresh_expires_at), scopes=?, refreshed_at=? WHERE id=?').run(s.access, s.refresh, t.expiresAt ?? null, t.refreshExpiresAt ?? null, t.scopes?.length ? t.scopes.join(' ') : r.scopes, now(), id);
        return give(t.access, t.scopes?.length ? t.scopes.join(' ') : r.scopes);
      } catch (e) {
        if (e instanceof SocialError && (e.kind === 'auth' || (e.kind === 'refused' && r.expires_at != null && r.expires_at < now()))) { ended(r, e.message); throw new SocialError('auth', e.message); }
        if (force || (r.expires_at != null && r.expires_at < now() + 60_000)) throw e;
        return give(access); // still good for now; try again later
      }
    }
    if (r.expires_at != null && r.expires_at < now()) { ended(r, 'Its access ran out.'); throw new SocialError('auth', 'This account needs connecting again.'); }
    if (force && !can) { ended(r, 'It refused Margin’s access.'); throw new SocialError('auth', 'This account needs connecting again.'); }
    return give(access);
  }
  /** renew quietly before anything runs out, and warn about what can't be renewed */
  async function upkeep() {
    for (const r of db.prepare(`SELECT * FROM social_accounts WHERE status='ok' AND expires_at IS NOT NULL AND expires_at<?`).all(now() + 26 * DAY) as AccountRow[]) {
      const api = d.apis[r.platform], renewable = !!api.refresh && (r.refresh || r.platform === 'threads');
      if (renewable && (api.renewMs || 0) > DAY) await use(r.id).catch(() => {});
      if (!renewable && r.expires_at! - now() < 7 * DAY && !r.error) {
        db.prepare('UPDATE social_accounts SET error=? WHERE id=?').run('Access ends soon', r.id);
        d.notify(r.user_id, { title: `${r.name} needs connecting again soon`, body: `${platformName(r.platform)} access ends in ${Math.max(1, Math.ceil((r.expires_at! - now()) / DAY))} days.`, tag: `social:account:${r.id}`, url: '/studio/accounts' });
      }
    }
  }

  const view = (r: AccountRow): SocialAccount => {
    const scopes = r.scopes.split(' ').filter(Boolean), api = d.apis[r.platform], lasting = !!r.refresh || r.platform === 'threads';
    return { id: r.id, platform: r.platform, name: r.name, handle: r.handle, photo: r.photo, brandId: r.brand_id, status: r.status, error: r.status === 'ok' ? r.stats_error : r.error, paused: !!r.paused, expiresAt: r.expires_at != null && !lasting ? new Date(r.expires_at).toISOString() : null, scopes, canStats: api.canStats(scopes), followers: r.followers, extra: JSON.parse(r.extra) };
  };
  const list = (uid: string) => rows(uid).map(view);
  async function refreshExtra(uid: string, id: string) {
    const r = row(id);
    if (!r || r.user_id !== uid) throw new SocialError('refused', 'Not found');
    if (!d.apis[r.platform].extra) return;
    const extra = await d.apis[r.platform].extra!(ctx, await use(id));
    db.prepare('UPDATE social_accounts SET extra=? WHERE id=?').run(JSON.stringify({ ...JSON.parse(r.extra), ...extra }), id);
  }
  async function disconnect(uid: string, id: string) {
    const r = row(id);
    if (!r || r.user_id !== uid) return;
    const api = d.apis[r.platform], access = vault.open(r.access, `access:${id}`);
    // other accounts may share this grant, so only hand it back when it's the last one
    if (api.revoke && access && !rows(uid).some((x) => x.id !== id && x.platform === r.platform)) await api.revoke(ctx, app(r.platform), { access, refresh: r.refresh ? vault.open(r.refresh, `refresh:${id}`) : null }, JSON.parse(r.meta)).catch(() => {});
    db.prepare('DELETE FROM social_accounts WHERE id=?').run(id);
    d.log(uid, 'info', `Disconnected ${r.name} on ${platformName(r.platform)}.`);
  }
  return { row, rows, list, view, app, saveApp, begin, beginDrive, whose, go, finish, password, use, ended, upkeep, refreshExtra, disconnect, ctx };
}
export type Accounts = ReturnType<typeof createAccounts>;
