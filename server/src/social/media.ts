// The Social Studio library: files on the server's disk, only for posts. Tasks and
// notes still have no attachments. Uploads arrive in pieces, so a dropped
// connection carries on where it stopped, and files clear out once they've posted.

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Router, json as jsonBody, type Request, type Response } from 'express';
import type { SocialMedia } from '@margin/shared';
import type { DB } from '../db';
import type { AuthedRequest } from '../auth';
import type { DriveFile, DriveSource } from './drive';
import { SocialError } from './http';
import { probe } from './mp4';
import type { Vault } from './vault';

const MB = 1024 * 1024, DAY = 86400_000;
const RESERVE = 120 * MB; // always left for the database, its journal and a backup
export const TYPES: Record<string, { kind: 'image' | 'video'; ext: string }> = { 'image/jpeg': { kind: 'image', ext: 'jpg' }, 'image/png': { kind: 'image', ext: 'png' }, 'video/mp4': { kind: 'video', ext: 'mp4' }, 'video/quicktime': { kind: 'video', ext: 'mov' } };
/** small: a picture under a megabyte (Bluesky). poster: a small still for lists. */
const VARIANTS = ['small', 'poster'] as const;
export type Variant = (typeof VARIANTS)[number] | '';

interface Row { id: string; user_id: string; name: string; kind: 'image' | 'video'; mime: string; size: number; width: number | null; height: number | null; duration: number | null; alt: string; ready: number; keep: number; gone: number; created_at: string; source: string | null }
export interface MediaFile extends SocialMedia { file(variant?: Variant): string; has(variant: Variant): boolean }
/** drive: it stays in Google Drive, at this address. batch: which request it came with */
export interface MediaView extends SocialMedia { url: string | null; poster: string | null; got: number; drive: { link: string | null; batch: string } | null }

/** the first bytes have to match what it says it is */
export function sniff(b: Buffer): string | null {
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (b.length >= 12 && b.toString('latin1', 4, 8) === 'ftyp') return b.toString('latin1', 8, 10) === 'qt' ? 'video/quicktime' : 'video/mp4';
  if (b.length >= 8 && ['moov', 'mdat', 'wide', 'free'].includes(b.toString('latin1', 4, 8))) return 'video/quicktime';
  return null;
}

export function createMedia(db: DB, o: { dir: string; vault: Vault; publicUrl?: string; limitMb: number; now: () => number; free?: () => number; fetchDrive?: (uid: string, s: DriveSource, name: string, size: number, to: string) => Promise<void> }) {
  const from = (r: Row) => (r.source ? (JSON.parse(r.source) as DriveSource) : null);
  const file = (id: string, v: Variant = '') => path.join(o.dir, v ? `${id}.${v}` : id);
  const size = (f: string) => { try { return fs.statSync(f).size; } catch { return 0; } };
  const get = (uid: string, id: string) => db.prepare('SELECT * FROM social_media WHERE id=? AND user_id=?').get(id, uid) as Row | undefined;
  const used = () => { try { return fs.readdirSync(o.dir).reduce((n, f) => n + size(path.join(o.dir, f)), 0); } catch { return 0; } };
  const free = o.free || (() => { const s = fs.statfsSync(o.dir); return s.bavail * s.bsize; });
  /** room kept for uploads that are still moving; one left alone for half an hour gives it back */
  const moving = (r: Row) => { let at = Date.parse(r.created_at); try { at = Math.max(at, fs.statSync(file(r.id)).mtimeMs); } catch { /* nothing has arrived */ } return o.now() - at < 30 * 60_000; };
  const promised = () => (db.prepare('SELECT * FROM social_media WHERE ready=0 AND gone=0').all() as Row[]).filter(moving).reduce((n, r) => n + Math.max(0, r.size - size(file(r.id))), 0);
  const space = () => { fs.mkdirSync(o.dir, { recursive: true }); const u = used(), p = promised(); return { used: u, limit: o.limitMb * MB, left: Math.max(0, Math.min(o.limitMb * MB - u - p, free() - RESERVE - p)) }; };

  const link = (id: string, v: Variant, until: number) => { const b = `${id}.${v || '-'}.${until.toString(36)}`; return `${b}.${o.vault.sign(b)}`; };
  /** an address that works without signing in, for this one file, until it expires */
  const address = (r: { id: string; mime: string }, v: Variant, ms: number) => { const until = Math.ceil((o.now() + ms) / DAY) * DAY; return `/api/social/file/${link(r.id, v, until)}/${v ? 'picture.jpg' : `media.${TYPES[r.mime]?.ext || 'bin'}`}`; };
  const base = (r: Row): SocialMedia => ({ id: r.id, name: r.name, kind: r.kind, mime: r.mime, size: r.size, width: r.width, height: r.height, duration: r.duration, alt: r.alt, ready: !!r.ready && !r.gone, keep: !!r.keep, createdAt: r.created_at });
  const view = (r: Row): MediaView => ({ ...base(r), url: r.ready && !r.gone && !r.source ? address(r, '', DAY) : null, poster: size(file(r.id, 'poster')) ? address(r, 'poster', DAY) : null, got: r.ready ? r.size : size(file(r.id)), drive: r.source ? { link: from(r)!.link, batch: from(r)!.batch } : null });
  const list = (uid: string) => (db.prepare('SELECT * FROM social_media WHERE user_id=? ORDER BY created_at DESC LIMIT 1000').all(uid) as Row[]).map(view);
  const pick = (uid: string, ids: string[]): MediaFile[] => ids.map((id) => get(uid, id)).filter((r): r is Row => !!r).map((r) => ({ ...base(r), ready: !!r.ready && !r.gone && (!!r.source || size(file(r.id)) === r.size), file: (v: Variant = '') => file(r.id, v), has: (v: Variant) => size(file(r.id, v)) > 0 }));
  const publicAddress = (m: SocialMedia, v: Variant = '') => (o.publicUrl?.startsWith('https://') ? o.publicUrl + address(m, v, 2 * DAY) : null);

  const inUse = (id: string) => !!db.prepare(`SELECT 1 FROM social_posts WHERE status IN ('draft','scheduled','publishing','missed') AND instr(data, ?) UNION ALL SELECT 1 FROM social_templates WHERE instr(data, ?) UNION ALL SELECT 1 FROM social_series WHERE active=1 AND instr(data, ?) LIMIT 1`).get(id, id, id);
  const erase = (id: string, all: boolean) => { for (const v of all ? ['', ...VARIANTS] : ['', 'small']) fs.rmSync(file(id, v as Variant), { force: true }); };
  /** clear what has served its purpose: a day after every account confirmed the post, two weeks if any didn't, a week if never used */
  function sweep(): number {
    let n = 0;
    const now = o.now();
    for (const r of db.prepare('SELECT * FROM social_media WHERE gone=0 AND keep=0').all() as Row[]) {
      const age = now - Date.parse(r.created_at);
      if (!r.ready) { if (age > 6 * 3600_000 && !moving(r)) { erase(r.id, true); db.prepare('DELETE FROM social_media WHERE id=?').run(r.id); n++; } continue; }
      if (inUse(r.id)) continue;
      const last = db.prepare(`SELECT MAX(d.finished_at) AS at, MAX(p.status<>'posted') AS bad FROM social_posts p JOIN social_deliveries d ON d.post_id=p.id WHERE instr(p.data, ?)`).get(r.id) as { at: number | null; bad: number | null };
      // one from Drive takes no room, so it stays on hand for a while
      if (r.source ? now - (last.at || Date.parse(r.created_at)) < 60 * DAY : last.at ? now - last.at < (last.bad ? 14 : 1) * DAY : age < 7 * DAY) continue;
      erase(r.id, false); db.prepare('UPDATE social_media SET gone=1 WHERE id=?').run(r.id); n++;
    }
    for (const r of db.prepare('SELECT * FROM social_media WHERE gone=1').all() as Row[]) if (now - Date.parse(r.created_at) > 200 * DAY) { erase(r.id, true); db.prepare('DELETE FROM social_media WHERE id=?').run(r.id); }
    return n;
  }

  // --- videos that live in Google Drive -----------------------------------------
  /** the same file chosen again is the same item, unless it has changed since */
  function addDrive(uid: string, f: DriveFile) {
    const old = (db.prepare('SELECT * FROM social_media WHERE user_id=? AND gone=0 AND source IS NOT NULL').all(uid) as Row[]).find((r) => { const s = from(r)!; return s.file === f.source.file && s.md5 === f.source.md5; }), id = old?.id || crypto.randomUUID();
    if (old) db.prepare('UPDATE social_media SET source=?, width=COALESCE(?, width), height=COALESCE(?, height), duration=COALESCE(?, duration) WHERE id=?').run(JSON.stringify(f.source), f.width, f.height, f.duration, id);
    else db.prepare('INSERT INTO social_media (id,user_id,name,kind,mime,size,width,height,duration,ready,created_at,source) VALUES (?,?,?,?,?,?,?,?,?,1,?,?)').run(id, uid, f.name, 'video', f.mime, f.size, f.width, f.height, f.duration, new Date(o.now()).toISOString(), JSON.stringify(f.source));
    if (f.poster) try { fs.mkdirSync(o.dir, { recursive: true }); fs.writeFileSync(file(id, 'poster'), f.poster); } catch (e) { console.error('[margin] social still failed', (e as Error).message); }
  }
  let line: Promise<unknown> = Promise.resolve();
  const coming = new Map<string, Promise<void>>();
  /** borrow what a post needs from Drive, one file at a time so the disk and memory stay small */
  async function bring(files: MediaFile[]): Promise<void> {
    for (const { id } of files) {
      const r = db.prepare('SELECT * FROM social_media WHERE id=?').get(id) as Row | undefined, s = r && from(r);
      if (!r || !s || size(file(id)) === r.size) continue;
      const go = async () => {
        if (size(file(id)) === r.size) return;
        fs.mkdirSync(o.dir, { recursive: true });
        if (free() - RESERVE - promised() < r.size) throw new SocialError('busy', `Your server has no room to fetch ${r.name} from Google Drive right now.`);
        await o.fetchDrive!(r.user_id, s, r.name, r.size, file(id));
      };
      let p = coming.get(id);
      if (!p) { p = line.then(go); line = p.catch(() => {}); coming.set(id, p); p.catch(() => {}).finally(() => coming.delete(id)); }
      await p;
    }
  }
  /** remove borrowed copies as soon as no post is being sent with them */
  function giveBack(): number {
    let n = 0;
    for (const { id } of db.prepare('SELECT id FROM social_media WHERE source IS NOT NULL').all() as { id: string }[]) {
      if (coming.has(id) || !size(file(id)) || db.prepare(`SELECT 1 FROM social_posts WHERE status='publishing' AND instr(data, ?)`).get(id)) continue;
      fs.rmSync(file(id), { force: true }); n++;
    }
    return n;
  }
  const drives = (ids: string[]) => ids.map((id) => db.prepare('SELECT * FROM social_media WHERE id=? AND gone=0 AND source IS NOT NULL').get(id) as Row | undefined).filter((r): r is Row => !!r).map((r) => ({ id: r.id, name: r.name, source: from(r)! }));
  /** how many of someone's waiting posts need videos from this Drive */
  const needs = (uid: string, drive: string) => { const ids = (db.prepare('SELECT * FROM social_media WHERE user_id=? AND gone=0 AND source IS NOT NULL').all(uid) as Row[]).filter((r) => from(r)!.drive === drive).map((r) => r.id); return (db.prepare(`SELECT data FROM social_posts WHERE user_id=? AND status IN ('scheduled','publishing') UNION ALL SELECT data FROM social_series WHERE user_id=? AND active=1`).all(uid, uid) as { data: string }[]).filter((p) => ids.some((id) => p.data.includes(id))).length; };

  // --- routes (signed in; mounted by index.ts) --------------------------------
  const router = Router(), json = jsonBody({ limit: '20kb' }), uid = (r: Request) => (r as AuthedRequest).user.id;
  const num = (v: unknown, max: number) => (typeof v === 'number' && v > 0 && v < max ? v : null);
  router.get('/', (req, res) => res.json({ media: list(uid(req)), space: space() }));
  /** room for a file that is about to arrive. A string says why not. */
  function expect(u: string, f: { name?: unknown; mime: string; size: unknown; width?: unknown; height?: unknown; duration?: unknown }): Row | { status: number; error: string } {
    const { name, mime, size: bytes, width, height, duration } = f;
    const type = TYPES[mime];
    if (!type) return { status: 400, error: 'Use a JPG or PNG picture, or an MP4 or MOV video.' };
    if (typeof bytes !== 'number' || !Number.isInteger(bytes) || bytes < 1) return { status: 400, error: 'That file is empty.' };
    const s = space();
    if (bytes > s.left) return { status: 413, error: `There isn’t room for this file: ${Math.floor(s.left / MB)} MB left in your library. Delete something, or make the file smaller.` };
    const id = crypto.randomUUID();
    db.prepare('INSERT INTO social_media (id,user_id,name,kind,mime,size,width,height,duration,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)').run(id, u, String(name || 'Untitled').slice(0, 160), type.kind, mime, bytes, num(width, 30_000), num(height, 30_000), type.kind === 'video' ? num(duration, 100_000) : null, new Date(o.now()).toISOString());
    return get(u, id)!;
  }
  router.post('/', json, (req, res) => { const r = expect(uid(req), req.body || {}); if ('error' in r) return res.status(r.status).json({ error: r.error }); res.status(201).json(view(r)); });
  const busy = new Set<string>();
  /** the next piece; `at` is how much the device believes has arrived */
  router.put('/:id/data', (req, res) => receive(get(uid(req), req.params.id), req, res, view));
  function receive(r: Row | undefined, req: Request, res: Response, show: (r: Row) => object) {
    if (!r || r.gone || r.source) return res.status(404).json({ error: 'Start this upload again.' });
    const have = size(file(r.id));
    if (r.ready || Number(req.query.at || 0) !== have || busy.has(r.id)) { req.resume(); return res.status(409).json({ got: have, ready: !!r.ready, error: 'Carry on from here.' }); }
    busy.add(r.id);
    const out = fs.createWriteStream(file(r.id), { flags: 'a' });
    let n = have, over = false, ended = false;
    const finish = (status: number, body: object) => { if (ended) return; ended = true; busy.delete(r.id); if (!res.headersSent && !res.destroyed) res.status(status).json(body); };
    req.on('data', (c: Buffer) => { n += c.length; if (n > r.size) { if (over) return; over = true; req.unpipe(out); setImmediate(() => out.end()); req.resume(); } }); // ended a moment later: this piece is still being written
    req.on('aborted', () => out.end());
    out.on('error', () => finish(507, { error: 'The server couldn’t store this. Its disk may be full.' }));
    // these run outside the request, where an error would take the whole server down
    out.on('close', () => { try { closed(); } catch (e) { console.error('[margin] social upload failed', (e as Error).message); finish(500, { error: 'The server couldn’t store this. Try again.' }); } });
    const closed = () => {
      if (!get(r.user_id, r.id)) { erase(r.id, true); return finish(404, { error: 'Start this upload again.' }); } // cancelled meanwhile
      const got = size(file(r.id));
      if (over || got > r.size) { erase(r.id, true); db.prepare('DELETE FROM social_media WHERE id=?').run(r.id); return finish(400, { error: 'The file changed while it was uploading. Start again.' }); }
      if (got === r.size) {
        const head = Buffer.alloc(16), fd = fs.openSync(file(r.id), 'r');
        try { fs.readSync(fd, head, 0, 16, 0); } finally { fs.closeSync(fd); }
        const real = sniff(head);
        if (!real || TYPES[real].kind !== r.kind) { erase(r.id, true); db.prepare('DELETE FROM social_media WHERE id=?').run(r.id); return finish(400, { error: 'This file isn’t a JPG, PNG, MP4 or MOV inside.' }); }
        const v = r.kind === 'video' ? probe(file(r.id)) : null;
        db.prepare('UPDATE social_media SET ready=1, mime=?, width=COALESCE(width, ?), height=COALESCE(height, ?), duration=COALESCE(duration, ?) WHERE id=?').run(real, v?.width ?? null, v?.height ?? null, v?.duration ?? null, r.id);
      }
      finish(200, show(get(r.user_id, r.id)!));
    };
    req.pipe(out);
  }
  router.put('/:id/variant/:v', (req, res) => small(get(uid(req), req.params.id), req.params.v as Variant, req, res, view));
  function small(r: Row | undefined, v: Variant, req: Request, res: Response, show: (r: Row) => object) {
    if (!r || !(VARIANTS as readonly string[]).includes(v)) return res.status(404).json({ error: 'Not found' });
    const parts: Buffer[] = []; let n = 0;
    req.on('data', (c: Buffer) => { n += c.length; if (n <= MB) parts.push(c); });
    req.on('end', () => {
      const b = Buffer.concat(parts);
      if (n > MB || sniff(b) !== 'image/jpeg') return res.status(400).json({ error: 'That preview couldn’t be used.' });
      try {
        const now = get(r.user_id, r.id);
        if (!now) return res.status(404).json({ error: 'Not found' });
        fs.mkdirSync(o.dir, { recursive: true }); fs.writeFileSync(file(r.id, v), b);
        res.json(show(now));
      } catch (e) { console.error('[margin] social preview failed', (e as Error).message); res.status(507).json({ error: 'The server couldn’t store this.' }); }
    });
  }
  router.patch('/:id', json, (req, res) => {
    const r = get(uid(req), req.params.id);
    if (!r) return res.status(404).json({ error: 'Not found' });
    const { alt, name, keep } = req.body || {};
    db.prepare('UPDATE social_media SET alt=?, name=?, keep=? WHERE id=?').run(typeof alt === 'string' ? alt.slice(0, 1000) : r.alt, typeof name === 'string' && name.trim() ? name.trim().slice(0, 160) : r.name, typeof keep === 'boolean' ? Number(keep) : r.keep, r.id);
    res.json(view(get(uid(req), r.id)!));
  });
  router.delete('/:id', (req, res) => {
    const r = get(uid(req), req.params.id);
    if (r) {
      if (inUse(r.id)) return res.status(409).json({ error: 'A draft, scheduled post, template or repeating post uses this. Take it out there first.' });
      erase(r.id, true); db.prepare('DELETE FROM social_media WHERE id=?').run(r.id);
    }
    res.json({ ok: true });
  });

  // --- from an assistant ------------------------------------------------------------
  // Claude can make a video but has no session here. It asks for room for one file and
  // gets an address that takes that file, once, for an hour. It can't read or change
  // anything else, and a file in the library goes nowhere until a person approves a post.
  const LET_IN = 3600_000, pass = (id: string, until: string) => o.vault.sign(`upload:${id}:${until}`);
  function invite(u: string, f: { name: string; mime: string; size: number }): { id: string; path: string } | { status: number; error: string } {
    const r = expect(u, f);
    if ('error' in r) return r;
    const until = (o.now() + LET_IN).toString(36);
    return { id: r.id, path: `/api/social/in/${r.id}.${until}.${pass(r.id, until)}` };
  }
  const invited = (token: string): Row | undefined => {
    const [id, until, sig] = token.split('.'), want = Buffer.from(pass(id, until)), got = Buffer.from(sig || '');
    if (want.length !== got.length || !crypto.timingSafeEqual(want, got) || parseInt(until, 36) < o.now()) return undefined;
    return db.prepare('SELECT * FROM social_media WHERE id=? AND gone=0').get(id) as Row | undefined;
  };
  const report = (r: Row) => {
    const v = r.ready && r.kind === 'video' ? probe(file(r.id)) : null, odd = [v && v.video && !/^avc[13]$/.test(v.video) ? 'The picture isn’t H.264, which some platforms refuse.' : '', v && v.audio && v.audio !== 'mp4a' ? 'The sound isn’t AAC, which some platforms refuse.' : '', v && !v.video ? 'No picture was found in this file.' : '', v?.cut ? 'The file looks cut off. Check that it plays to the end.' : ''].filter(Boolean);
    return { media_id: r.id, ready: !!r.ready, got: r.ready ? r.size : size(file(r.id)), of: r.size, ...(r.ready ? { width: r.width, height: r.height, seconds: r.duration } : {}), ...(odd.length ? { note: odd.join(' ') } : {}) };
  };
  const door = Router(), shut = (res: Response) => res.status(410).json({ error: 'This address has expired. Ask for a new one.' });
  door.get('/:token', (req, res) => { const r = invited(req.params.token); if (!r) return shut(res); res.json(report(r)); });
  door.put('/:token', (req, res) => { const r = invited(req.params.token); if (!r) { req.resume(); return shut(res); } receive(r, req, res, report); });
  /** a still for lists. Only the first one counts. */
  door.put('/:token/still', (req, res) => { const r = invited(req.params.token); if (!r) { req.resume(); return shut(res); } if (size(file(r.id, 'poster'))) { req.resume(); return res.json(report(r)); } small(r, 'poster', req, res, report); });

  /** the signed address: no session, one file */
  const serve = (token: string): { path: string; mime: string } | null => {
    const [id, v, until, sig] = token.split('.'), body = `${id}.${v}.${until}`, want = Buffer.from(o.vault.sign(body)), got = Buffer.from(sig || '');
    if (want.length !== got.length || !crypto.timingSafeEqual(want, got) || parseInt(until, 36) < o.now()) return null;
    const r = db.prepare('SELECT * FROM social_media WHERE id=?').get(id) as Row | undefined, variant = (v === '-' ? '' : v) as Variant;
    if (!r || !size(file(id, variant)) || (!variant && !r.ready)) return null;
    return { path: path.resolve(file(id, variant)), mime: variant ? 'image/jpeg' : r.mime };
  };
  return { router, door, invite, list, view, get, pick, publicAddress, serve, sweep, space, inUse, addDrive, bring, giveBack, drives, needs };
}
export type Media = ReturnType<typeof createMedia>;
