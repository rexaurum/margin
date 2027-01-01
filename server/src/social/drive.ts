// Videos that stay in the person's Google Drive. They choose them in Google's own
// picker, which gives Margin access to those files and nothing else. Margin keeps a
// small still and the details, fetches the file when its post goes out, and removes
// that copy afterwards. It never changes or deletes anything in Drive.

import crypto from 'node:crypto';
import fs from 'node:fs';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { DB } from '../db';
import { good, SocialError, type Explain, type Fetch, type Http } from './http';
import type { Vault } from './vault';
import { query, type PlatformApp, type Tokens } from './platforms/types';
import { googleTokens } from './platforms/video';

export interface DriveSource { drive: string; file: string; md5: string | null; link: string | null; batch: string }
export interface DriveFile { source: DriveSource; name: string; mime: string; size: number; width: number | null; height: number | null; duration: number | null; poster: Buffer | null }
export interface DriveView { id: string; email: string; status: 'ok' | 'reconnect'; error: string | null }
interface Row { user_id: string; id: string; email: string; access: string; refresh: string; expires_at: number; refreshed_at: number; status: 'ok' | 'reconnect'; error: string | null }

const API = 'https://www.googleapis.com/drive/v3', SCOPE = 'https://www.googleapis.com/auth/drive.file', DAY = 86400_000;
const FIELDS = 'id,name,mimeType,size,md5Checksum,trashed,webViewLink,thumbnailLink,capabilities(canDownload),videoMediaMetadata(width,height,durationMillis)';
const num = (v: unknown) => (Number(v) > 0 ? Number(v) : null);
const explain: Explain = (r) => {
  const e = r.data?.error, why = String(e?.errors?.[0]?.reason || e?.details?.[0]?.reason || '');
  if (!e || typeof e !== 'object') return null;
  if (['accessNotConfigured', 'SERVICE_DISABLED'].includes(why)) return new SocialError('refused', 'The Google Drive API is switched off in your Google project. Turn it on, wait a few minutes, then try again.');
  if (/rateLimit|dailyLimit|downloadQuota/i.test(why) || r.status === 429) return new SocialError('busy', 'Google Drive asked Margin to slow down.');
  if (r.status === 404) return new SocialError('refused', 'This video isn’t in your Google Drive any more, or Margin can’t open it.');
  return null;
};

export function createDrive(d: { db: DB; vault: Vault; http: Http; fetch: Fetch; now: () => number; app: () => PlatformApp | null; log: (uid: string, level: 'info' | 'warn' | 'error', text: string) => void; notify: (uid: string, n: { title: string; body: string; tag: string; url: string }) => void; add: (uid: string, f: DriveFile) => void; maxBytes: number }) {
  const { db, vault, now } = d, ctx = { http: d.http, now };
  const rows = (uid: string) => db.prepare('SELECT * FROM social_drives WHERE user_id=? ORDER BY refreshed_at DESC').all(uid) as Row[];
  const row = (uid: string, id: string) => db.prepare('SELECT * FROM social_drives WHERE user_id=? AND id=?').get(uid, id) as Row | undefined;
  const list = (uid: string): DriveView[] => rows(uid).map(({ id, email, status, error }) => ({ id, email, status, error }));
  const seal = (uid: string, id: string, k: 'access' | 'refresh', v: string) => vault.seal(v, `drive:${k}:${uid}:${id}`), open = (r: Row, k: 'access' | 'refresh') => vault.open(r[k], `drive:${k}:${r.user_id}:${r.id}`);

  /** the request each person finished last, so a screen that waits for videos knows none are coming */
  const done = new Map<string, string>();

  // --- choosing files ---------------------------------------------------------------
  /** what the sign-in remembers: which request it was, and whether another Google account is wanted */
  const key = (batch: string, other: boolean) => `gdrive:${batch}:${other ? 1 : 0}`;
  function authorize(uid: string, k: string, o: { app: PlatformApp; redirect: string; state: string; challenge: string }) {
    const known = k.endsWith(':1') ? undefined : rows(uid).find((r) => r.status === 'ok');
    // Google keeps only so many lasting sign-ins per person and app, and drops the oldest without a word. That
    // could be a YouTube channel's, so a lasting one is asked for once, not every time videos are chosen.
    return query('https://accounts.google.com/o/oauth2/v2/auth', { client_id: o.app.id, redirect_uri: o.redirect, response_type: 'code', state: o.state, scope: SCOPE, code_challenge: o.challenge, code_challenge_method: 'S256', prompt: 'consent', trigger_onepick: 'true', allow_multiple: 'true', mimetypes: 'video/mp4,video/quicktime', access_type: known ? 'online' : 'offline', ...(known ? { login_hint: known.email } : {}) });
  }
  async function finish(uid: string, k: string, o: { app: PlatformApp; redirect: string; code: string; verifier: string; picked: string }): Promise<{ title: string; text: string }> {
    const t = await googleTokens(ctx, { grant_type: 'authorization_code', code: o.code, redirect_uri: o.redirect, client_id: o.app.id, client_secret: o.app.secret, code_verifier: o.verifier });
    if (t.scopes && !t.scopes.includes('drive.file')) throw new SocialError('refused', 'Google wasn’t given permission to open the files you choose. Try again and tick the box.');
    const who = good(await d.http(`${API}/about`, { token: t.access, query: { fields: 'user(permissionId,emailAddress)' } }), explain).data.user, id = String(who.permissionId), old = row(uid, id);
    if (!t.refresh && old?.status !== 'ok') throw new SocialError('refused', `${who.emailAddress} isn’t connected to Margin yet. In Margin, open Social Studio → Accounts and choose “Use another Google account”.`);
    db.prepare(`INSERT INTO social_drives (user_id,id,email,access,refresh,expires_at,refreshed_at) VALUES (?,?,?,?,?,?,?) ON CONFLICT(user_id,id) DO UPDATE SET email=excluded.email, access=excluded.access, refresh=excluded.refresh, expires_at=excluded.expires_at, refreshed_at=excluded.refreshed_at, status='ok', error=NULL`)
      .run(uid, id, String(who.emailAddress || 'Google Drive').slice(0, 200), seal(uid, id, 'access', t.access), t.refresh ? seal(uid, id, 'refresh', t.refresh) : old!.refresh, t.expiresAt!, now());
    if (!old) d.log(uid, 'info', `Connected Google Drive (${who.emailAddress}).`);
    const ids = [...new Set(o.picked.split(','))].filter((x) => /^[\w-]{5,200}$/.test(x)).slice(0, 50), skipped: string[] = [];
    let added = 0;
    for (const f of ids) {
      try { d.add(uid, await details(t.access, { drive: id, file: f, batch: k.split(':')[1] })); added++; }
      catch (e) { if (!(e instanceof SocialError) || e.message.includes('API is switched off')) throw e; skipped.push(e.message); }
    }
    done.set(uid, k.split(':')[1]);
    const left = skipped.length ? ` ${skipped.length} couldn’t be added: ${[...new Set(skipped)].join(' ')}` : '';
    if (!ids.length) return { title: 'Google Drive is connected', text: 'You didn’t choose a video this time. You can close this tab.' };
    if (!added) throw new SocialError('refused', skipped[0]);
    return { title: added === 1 ? 'Video added' : `${added} videos added`, text: `${added === 1 ? 'It stays' : 'They stay'} in your Google Drive.${left} You can close this tab and go back to Margin.` };
  }
  const meta = async (token: string, file: string) => good(await d.http(`${API}/files/${encodeURIComponent(file)}`, { token, query: { fields: FIELDS, supportsAllDrives: 'true' } }), explain).data;
  async function details(token: string, s: { drive: string; file: string; batch: string }): Promise<DriveFile> {
    const m = await meta(token, s.file), name = String(m.name || 'Video').slice(0, 160), size = Number(m.size) || 0, v = m.videoMediaMetadata || {};
    if (!['video/mp4', 'video/quicktime'].includes(m.mimeType)) throw new SocialError('refused', `${name} isn’t an MP4 or MOV video.`);
    if (m.trashed) throw new SocialError('refused', `${name} is in your Drive’s bin.`);
    if (m.capabilities?.canDownload === false) throw new SocialError('refused', `${name} can’t be downloaded. Its owner switched that off.`);
    if (!size || size > d.maxBytes) throw new SocialError('refused', `${name} is larger than ${Math.round(d.maxBytes / 1048576)} MB, the most this server can send.`);
    const poster = await still(token, m.thumbnailLink), shape = poster && jpegSize(poster);
    let width = num(v.width), height = num(v.height);
    if (width && height && shape && (width > height) !== (shape.width > shape.height) && shape.width !== shape.height) [width, height] = [height, width]; // filmed on its side: the still shows which way is up
    return { source: { ...s, md5: m.md5Checksum || null, link: /^https:\/\/(drive|docs)\.google\.com\//.test(m.webViewLink || '') ? m.webViewLink : null }, name, mime: m.mimeType, size, width, height, duration: num(v.durationMillis) ? Number(v.durationMillis) / 1000 : null, poster };
  }
  async function still(token: string, link: unknown): Promise<Buffer | null> {
    try {
      const u = new URL(String(link));
      if (u.protocol !== 'https:' || !(u.hostname.endsWith('.googleusercontent.com') || u.hostname === 'drive.google.com')) return null;
      const r = await d.fetch(u.href.replace(/=s\d+$/, '=s480'), { headers: { Authorization: `Bearer ${token}` }, redirect: 'manual', signal: AbortSignal.timeout(15_000) });
      if (r.status !== 200 || Number(r.headers.get('content-length')) > 1048576) return null;
      const b = Buffer.from(await r.arrayBuffer());
      return b.length <= 1048576 && b[0] === 0xff && b[1] === 0xd8 ? b : null;
    } catch { return null; }
  }

  // --- keeping access -----------------------------------------------------------------
  function ended(r: Row) {
    if (row(r.user_id, r.id)?.status !== 'ok') return;
    db.prepare(`UPDATE social_drives SET status='reconnect', error='Google ended Margin’s access.' WHERE user_id=? AND id=?`).run(r.user_id, r.id);
    d.log(r.user_id, 'error', `Google Drive (${r.email}) needs connecting again.`);
    d.notify(r.user_id, { title: 'Connect Google Drive again', body: 'Posts that use videos from it can’t go out until you do.', tag: `social:drive:${r.id}`, url: '/studio/accounts' });
  }
  const AGAIN = 'Margin can’t open your Google Drive. Connect it again in Accounts, then try again.';
  const renewing = new Map<string, Promise<string>>();
  /** access that works now. Only ever 'refused' or 'busy', so the account being posted to isn't blamed. */
  async function token(uid: string, id: string, force = false): Promise<string> {
    const r = row(uid, id);
    if (!r || r.status !== 'ok') throw new SocialError('refused', AGAIN);
    if (!force && r.expires_at - now() > 5 * 60_000) { const a = open(r, 'access'); if (a) return a; }
    const k = `${uid}:${id}`, going = renewing.get(k);
    if (going) return going;
    const p = (async () => {
      const refresh = open(r, 'refresh'), app = d.app();
      if (!refresh) { ended(r); throw new SocialError('refused', AGAIN); }
      if (!app) throw new SocialError('refused', 'Margin’s Google setup was removed. Set up YouTube again in Accounts.');
      let t: Tokens;
      try { t = await googleTokens(ctx, { grant_type: 'refresh_token', refresh_token: refresh, client_id: app.id, client_secret: app.secret }); }
      catch (e) { if (e instanceof SocialError && e.kind === 'auth') { ended(r); throw new SocialError('refused', AGAIN); } if (e instanceof SocialError && e.kind === 'refused') throw e; throw new SocialError('busy', 'Google didn’t answer.'); }
      db.prepare('UPDATE social_drives SET access=?, refresh=COALESCE(?, refresh), expires_at=?, refreshed_at=? WHERE user_id=? AND id=?').run(seal(uid, id, 'access', t.access), t.refresh ? seal(uid, id, 'refresh', t.refresh) : null, t.expiresAt!, now(), uid, id);
      return t.access;
    })().finally(() => renewing.delete(k));
    renewing.set(k, p);
    return p;
  }
  /** once more with fresh access if Google says the old one has ended */
  async function withAccess<T>(uid: string, id: string, go: (token: string) => Promise<T>): Promise<T> {
    try { return await go(await token(uid, id)); }
    catch (e) {
      if (!(e instanceof SocialError)) throw e;
      if (e.kind === 'auth') { try { return await go(await token(uid, id, true)); } catch (x) { if (x instanceof SocialError && x.kind === 'auth') { const r = row(uid, id); if (r) ended(r); throw new SocialError('refused', AGAIN); } throw x; } }
      if (e.kind === 'refused' || e.kind === 'busy') throw e;
      throw new SocialError('busy', 'Google Drive didn’t answer.');
    }
  }
  /** is it still there, and still the video that was approved? */
  async function check(uid: string, s: DriveSource, name: string): Promise<void> {
    const m = await withAccess(uid, s.drive, (t) => meta(t, s.file));
    if (m.trashed) throw new SocialError('refused', `${name} is in your Google Drive’s bin. Put it back, then try again.`);
    if (s.md5 && m.md5Checksum && m.md5Checksum !== s.md5) throw new SocialError('refused', `${name} was changed in Google Drive after you added it here, so Margin didn’t send it. Choose it from Drive again.`);
  }
  /** the whole file, onto this server's disk. Carries on after a dropped connection; never leaves a wrong one behind. */
  async function download(uid: string, s: DriveSource, name: string, size: number, to: string): Promise<void> {
    await check(uid, s, name);
    const part = `${to}.part`, have = () => { try { return fs.statSync(part).size; } catch { return 0; } };
    fs.rmSync(part, { force: true });
    try {
      for (let tries = 0; have() < size; tries++) {
        const from = have();
        try {
          await withAccess(uid, s.drive, async (t) => {
            const r = await d.fetch(`${API}/files/${encodeURIComponent(s.file)}?alt=media&supportsAllDrives=true`, { headers: { Authorization: `Bearer ${t}`, ...(from ? { Range: `bytes=${from}-` } : {}) }, signal: AbortSignal.timeout(15 * 60_000) });
            if (r.status !== 200 && r.status !== 206) { const text = await r.text(); let data: any = null; try { data = JSON.parse(text); } catch { /* not JSON */ } good({ status: r.status, headers: r.headers, data, text }, explain); throw new SocialError('busy', 'Google Drive gave an answer Margin didn’t expect.'); }
            let n = r.status === 206 ? from : 0;
            const cap = new Transform({ transform(c: Buffer, _e, done) { n += c.length; done(n > size ? new SocialError('refused', `${name} changed in Google Drive. Choose it again.`) : null, c); } });
            await pipeline(Readable.fromWeb(r.body as any), cap, fs.createWriteStream(part, { flags: r.status === 206 ? 'a' : 'w' }));
          });
        } catch (e) {
          if ((e as NodeJS.ErrnoException).code === 'ENOSPC') throw new SocialError('busy', 'Your server has no room to fetch the video right now.');
          if (e instanceof SocialError && e.kind === 'refused') throw e;
          if (tries >= 3) throw e instanceof SocialError ? e : new SocialError('busy', 'The video stopped part-way from Google Drive.');
          continue;
        }
        if (have() === from) throw new SocialError('busy', 'Google Drive sent nothing.');
      }
      if (s.md5) { const h = crypto.createHash('md5'); await pipeline(fs.createReadStream(part), h); if (h.digest('hex') !== s.md5) throw new SocialError('busy', 'The video didn’t arrive whole from Google Drive.'); }
      fs.renameSync(part, to);
    } finally { fs.rmSync(part, { force: true }); }
  }
  /** use each connection at least daily, so one that has ended is noticed before a post needs it */
  async function upkeep() { for (const r of db.prepare(`SELECT * FROM social_drives WHERE status='ok' AND refreshed_at<?`).all(now() - DAY) as Row[]) await token(r.user_id, r.id, true).catch(() => {}); }
  // Google ends a whole app's access at once, YouTube included, so this only forgets Margin's own copy
  const disconnect = (uid: string, id: string) => { const r = row(uid, id); if (r) { db.prepare('DELETE FROM social_drives WHERE user_id=? AND id=?').run(uid, id); d.log(uid, 'info', `Disconnected Google Drive (${r.email}).`); } };
  return { list, done: (uid: string) => done.get(uid) ?? null, key, authorize, finish, check, download, upkeep, disconnect };
}
export type Drive = ReturnType<typeof createDrive>;

/** width and height from a JPEG's own header */
export function jpegSize(b: Buffer): { width: number; height: number } | null {
  for (let i = 2; i + 9 < b.length && b[i] === 0xff;) {
    const m = b[i + 1];
    if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) return { height: b.readUInt16BE(i + 5), width: b.readUInt16BE(i + 7) };
    i += 2 + b.readUInt16BE(i + 2);
  }
  return null;
}
