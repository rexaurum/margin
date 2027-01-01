import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { emptySocial } from '@margin/shared';
import { openDb, type DB } from '../src/db';
import { createApp } from '../src/app';
import { createSocial, type Social } from '../src/social';
import { jpegSize } from '../src/social/drive';
import type { Job, PlatformApi } from '../src/social/platforms';

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR, T0 = Date.parse('2027-01-01T00:00:00Z');
const MP4 = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypmp42'), crypto.randomBytes(300_000)]), md5 = (b: Buffer) => crypto.createHash('md5').update(b).digest('hex');
/** the smallest header that says how big a picture is */
const still = (w: number, h: number) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc0, 0, 11, 8, h >> 8, h & 255, w >> 8, w & 255, 1, 1, 17, 0]), Buffer.alloc(40)]);

let db: DB, social: Social, app: ReturnType<typeof createApp>, now: number, auth: { Authorization: string }, dir: string, acc: string, notes: any[], g: ReturnType<typeof google>, sent: { bytes: Buffer | null }[], waits: number, room: number;
/** a pretend Google: one Drive with files in it */
function google() {
  const f = { files: {} as Record<string, any>, body: {} as Record<string, Buffer>, who: 'me', calls: [] as { url: URL; init: RequestInit }[], cut: 0, token: 'ok' as 'ok' | 'ended' | 'down', off: false, stale: '' };
  const add = (id: string, more: any = {}, body = MP4) => { f.body[id] = body; f.files[id] = { id, name: `${id}.mp4`, mimeType: 'video/mp4', size: String(body.length), md5Checksum: md5(body), trashed: false, webViewLink: `https://drive.google.com/file/d/${id}/view`, thumbnailLink: 'https://lh3.googleusercontent.com/t=s220', videoMediaMetadata: { width: 1080, height: 1920, durationMillis: '9000' }, ...more }; };
  const J = (x: unknown, status = 200) => new Response(JSON.stringify(x), { status }), no = (status: number, reason: string) => J({ error: { code: status, message: reason, errors: [{ reason }] } }, status);
  const go = async (u: string, init: RequestInit): Promise<Response> => {
    const url = new URL(u), h = new Headers(init.headers), body = new URLSearchParams(String(init.body || '')); f.calls.push({ url, init });
    if (url.hostname === 'oauth2.googleapis.com') {
      if (body.get('grant_type') === 'refresh_token') { if (f.token === 'down') throw new TypeError('offline'); return f.token === 'ended' ? J({ error: 'invalid_grant' }, 400) : J({ access_token: 'SECRET-NEW', expires_in: 3600 }); }
      return J({ access_token: 'SECRET-A', ...(body.get('code') === 'LASTING' ? { refresh_token: 'SECRET-R' } : {}), expires_in: 3600, scope: 'https://www.googleapis.com/auth/drive.file' });
    }
    if (url.hostname === 'lh3.googleusercontent.com') return new Response(still(270, 480));
    if (f.off) return J({ error: { code: 403, message: 'off', details: [{ reason: 'SERVICE_DISABLED' }] } }, 403);
    if (f.stale && h.get('authorization') === `Bearer ${f.stale}`) return no(401, 'authError');
    if (url.pathname.endsWith('/about')) return J({ user: { permissionId: f.who, emailAddress: `${f.who}@example.com` } });
    const id = url.pathname.split('/').pop()!, x = f.files[id];
    if (!x) return no(404, 'notFound');
    if (url.searchParams.get('alt') !== 'media') return J(x);
    const from = Number(/bytes=(\d+)-/.exec(h.get('range') || '')?.[1] || 0), all = f.body[id].subarray(from);
    if (f.cut > 0) { f.cut--; return new Response(new ReadableStream({ start(c) { c.enqueue(new Uint8Array(all.subarray(0, 100_000))); setTimeout(() => c.error(new Error('dropped')), 60); } }), { status: from ? 206 : 200 }); }
    return new Response(new Uint8Array(all), { status: from ? 206 : 200 });
  };
  return Object.assign(f, { add, go });
}
const api: PlatformApi = {
  platform: 'bluesky', password: async (c, handle) => [{ remoteId: `did:${handle}`, name: handle, handle, photo: null, tokens: { access: 'x', refresh: 'y', expiresAt: c.now() + 900 * DAY, scopes: [] } }],
  async publish(j: Job) { const f = j.media[0]?.file(); if (waits-- > 0) return { wait: 30_000 }; const id = await j.commit(async () => { sent.push({ bytes: f && fs.existsSync(f) ? fs.readFileSync(f) : null }); return `r${sent.length}`; }); return { done: true, remoteId: id }; },
  settle: async () => 'absent', canStats: () => false,
};
const studio = async () => (await request(app).get('/api/social').set(auth)).body, item = async (name: string) => (await studio()).media.find((m: any) => m.name === name);
const wait = async (ms: number) => { now += ms; await social.tick(); };
/** tap the button, choose in Google's picker, come back */
async function choose(ids: string[], o: { other?: boolean; code?: string; error?: string; cookie?: string } = {}) {
  const b = (await request(app).post('/api/social/drive').set(auth).send({ other: o.other })).body, go = await request(app).get(new URL(b.url).pathname), to = new URL(go.headers.location), cookie = o.cookie ?? go.headers['set-cookie'][0].split(';')[0];
  const back = await request(app).get('/api/social/callback/youtube').query({ state: to.searchParams.get('state'), ...(o.error ? { error: o.error } : { code: o.code || (to.searchParams.get('access_type') === 'offline' ? 'LASTING' : 'SHORT'), picked_file_ids: ids.join(',') }) }).set('Cookie', cookie);
  return { batch: b.batch as string, to, back };
}
const post = (id: string, media: string[], ms = HOUR) => request(app).put(`/api/social/posts/${id}`).set(auth).send({ content: { ...emptySocial(), text: `Hello ${id}`, accounts: [acc], media }, when: { kind: 'at', at: new Date(now + ms).toISOString() }, tz: 'Australia/Sydney', updatedAt: null });
const one = async (id: string) => (await studio()).posts.find((p: any) => p.id === id);
const disk = () => (fs.existsSync(path.join(dir, 'social')) ? fs.readdirSync(path.join(dir, 'social')).filter((f) => !f.endsWith('.poster')) : []);

beforeEach(async () => {
  now = T0; notes = []; g = google(); sent = []; waits = 0; room = 1e10; dir = fs.mkdtempSync(path.join(os.tmpdir(), 'margin-drive-')); db = openDb(':memory:');
  social = createSocial(db, { dataDir: dir, publicUrl: 'https://margin.test', now: () => now, notify: async (_u, n) => { notes.push(n); }, apis: { bluesky: api }, mediaMb: 1, freeBytes: () => room, fetch: g.go }); app = createApp({ db, social, allowSignup: true, publicUrl: 'https://margin.test' });
  auth = { Authorization: `Bearer ${(await request(app).post('/api/auth/signup').send({ email: 'me@example.com', password: 'correct horse battery', tz: 'Australia/Sydney' })).body.token}` };
  acc = (await request(app).post('/api/social/password/bluesky').set(auth).send({ handle: 'n.test', password: 'abcd-efgh' })).body.accounts[0].id;
  await request(app).put('/api/social/apps/youtube').set(auth).send({ id: 'client', secret: 's', options: {} }); g.add('video-one');
});

describe('choosing videos', () => {
  it('opens Google’s picker for videos only, with access to nothing else, and comes back to YouTube’s address', async () => {
    const { to, batch, back } = await choose(['video-one']), q = Object.fromEntries(to.searchParams);
    expect(q).toMatchObject({ scope: 'https://www.googleapis.com/auth/drive.file', trigger_onepick: 'true', prompt: 'consent', allow_multiple: 'true', mimetypes: 'video/mp4,video/quicktime', access_type: 'offline', redirect_uri: 'https://margin.test/api/social/callback/youtube' });
    expect(back.text).toContain('Video added'); const d = await studio(), m = d.media[0];
    expect(m).toMatchObject({ name: 'video-one.mp4', width: 1080, height: 1920, duration: 9, ready: true, url: null, drive: { batch, link: 'https://drive.google.com/file/d/video-one/view' } }); expect(m.poster).toContain('/picture.jpg');
    expect(d.drive).toEqual({ ready: true, accounts: [{ id: 'me', email: 'me@example.com', status: 'ok', error: null }], done: batch }); expect(disk()).toEqual([]); expect(JSON.stringify(d)).not.toContain('SECRET'); expect(JSON.stringify(db.prepare('SELECT * FROM social_drives').all())).not.toContain('SECRET');
  });
  it('asks for lasting access once, so choosing often can’t push out a YouTube sign-in', async () => {
    await choose(['video-one']); const again = await choose(['video-one']); expect(again.to.searchParams.get('access_type')).toBe('online'); expect(again.to.searchParams.get('login_hint')).toBe('me@example.com');
    const d = await studio(); expect(d.media.length).toBe(1); expect(d.media[0].drive.batch).toBe(again.batch); await wait(2 * HOUR); await post('post-0001', [d.media[0].id]); await wait(2 * HOUR); expect(sent.length).toBe(1);
    g.who = 'other'; expect((await choose(['video-one'])).back.text).toContain('Use another Google account'); expect((await studio()).drive.accounts.length).toBe(1);
    expect((await choose(['video-one'], { other: true })).back.status).toBe(200); expect((await studio()).drive.accounts.length).toBe(2);
  });
  it('knows which way up a phone’s video is', async () => { g.add('sideways', { videoMediaMetadata: { width: 1920, height: 1080, durationMillis: '9000' } }); await choose(['sideways']); expect(await item('sideways.mp4')).toMatchObject({ width: 1080, height: 1920 }); expect(jpegSize(still(270, 480))).toEqual({ width: 270, height: 480 }); });
  it('adds what it can and explains the rest', async () => {
    g.add('words', { name: 'Notes.pdf', mimeType: 'application/pdf' }); g.add('huge-one', { name: 'Huge.mp4', size: String(5 * 1024 * 1024) });
    const { back } = await choose(['video-one', 'words', 'huge-one', 'missing']); expect(back.text).toContain('Video added'); expect(back.text).toContain('Notes.pdf isn’t an MP4'); expect(back.text).toContain('Huge.mp4 is larger than 1 MB'); expect((await studio()).media.length).toBe(1);
  });
  it('needs the browser that started, and takes no for an answer', async () => {
    expect((await choose(['video-one'], { cookie: 'margin_social=someone-else' })).back.status).toBe(400); expect((await choose([], { error: 'access_denied' })).back.text).toContain('You cancelled'); expect((await studio()).media.length).toBe(0);
    g.off = true; expect((await choose(['video-one'])).back.text).toContain('API is switched off');
  });
});

describe('sending a video from Drive', () => {
  it('fetches it only when its time comes, sends it whole, and gives the room back', async () => {
    await choose(['video-one']); const m = await item('video-one.mp4'); expect((await post('post-0001', [m.id])).status).toBe(200); await wait(30 * MIN); expect(disk()).toEqual([]);
    waits = 1; await wait(31 * MIN); expect(disk()).toEqual([m.id]); expect((await studio()).space.used).toBeGreaterThan(MP4.length); await wait(MIN); expect((await one('post-0001')).status).toBe('posted'); expect(sent[0].bytes!.equals(MP4)).toBe(true); expect(disk()).toEqual([]); expect((await item('video-one.mp4')).ready).toBe(true);
  });
  it('carries on after a dropped connection', async () => { await choose(['video-one']); await post('post-0001', [(await item('video-one.mp4')).id]); g.cut = 2; await wait(HOUR + MIN); expect(sent[0].bytes!.equals(MP4)).toBe(true); expect(g.calls.some((c) => new Headers(c.init.headers).get('range') === 'bytes=100000-')).toBe(true); });
  it('never sends a different video from the one that was approved', async () => {
    await choose(['video-one']); const m = await item('video-one.mp4'); await post('post-0001', [m.id]); g.add('video-one', {}, Buffer.concat([MP4, Buffer.from('x')])); await wait(HOUR + MIN);
    expect(sent.length).toBe(0); expect((await one('post-0001')).deliveries[0]).toMatchObject({ status: 'failed', error: expect.stringContaining('was changed in Google Drive') }); await choose(['video-one']); expect((await studio()).media.length).toBe(2);
  });
  it('warns the day before if a video has gone', async () => { await choose(['video-one']); await post('post-0001', [(await item('video-one.mp4')).id], 20 * HOUR); delete g.files['video-one']; await wait(HOUR); expect(notes.at(-1)).toMatchObject({ title: 'A scheduled post needs a look', url: '/studio/post-0001' }); const n = notes.length; await wait(HOUR); await wait(HOUR); expect(notes.length).toBe(n); });
  it('says to connect Drive again when its access ends, and blames nobody else', async () => {
    await choose(['video-one']); await post('post-0001', [(await item('video-one.mp4')).id], 2 * DAY); g.token = 'ended'; await wait(25 * HOUR); expect(notes.some((n) => n.title === 'Connect Google Drive again')).toBe(true); await wait(23 * HOUR + MIN);
    const d = await studio(); expect(d.accounts[0].status).toBe('ok'); expect(d.posts[0].deliveries[0]).toMatchObject({ status: 'failed', error: expect.stringContaining('Connect it again') }); expect(d.drive.accounts[0].status).toBe('reconnect');
    g.token = 'ok'; const again = await choose([]); expect(again.to.searchParams.get('access_type')).toBe('offline'); await request(app).post('/api/social/posts/post-0001/retry').set(auth).send({ only: null, sendAgain: false }); await wait(1000); expect(sent.length).toBe(1);
  });
  it('waits for Google or for room, then goes out', async () => {
    await choose(['video-one']); const m = await item('video-one.mp4'); await post('post-0001', [m.id], 2 * HOUR); g.token = 'down'; await wait(2 * HOUR + 1000); expect((await one('post-0001')).status).toBe('publishing'); g.token = 'ok'; room = 1000; await wait(2 * MIN); expect(sent.length).toBe(0); expect((await one('post-0001')).deliveries[0].note).toContain('no room'); room = 1e10; for (let i = 0; i < 6; i++) await wait(5 * MIN); expect(sent.length).toBe(1);
  });
  it('tries fresh access when Google refuses the old one early', async () => { await choose(['video-one']); await post('post-0001', [(await item('video-one.mp4')).id], 20 * MIN); g.stale = 'SECRET-A'; await wait(21 * MIN); expect(sent[0].bytes!.equals(MP4)).toBe(true); });
  it('shares one copy between accounts, and sends nothing after Stop', async () => {
    const two = (await request(app).post('/api/social/password/bluesky').set(auth).send({ handle: 'two.test', password: 'abcd-efgh' })).body.accounts.map((a: any) => a.id); await choose(['video-one']); const m = await item('video-one.mp4');
    await request(app).put('/api/social/posts/post-0001').set(auth).send({ content: { ...emptySocial(), text: 'Both', accounts: two, media: [m.id] }, when: { kind: 'now' }, tz: 'Australia/Sydney', updatedAt: null }); await wait(1000); expect(sent.length).toBe(2); expect(sent.every((s) => s.bytes!.equals(MP4))).toBe(true); expect(g.calls.filter((c) => c.url.searchParams.get('alt') === 'media').length).toBe(1);
  });
});

describe('keeping it tidy', () => {
  it('stays in the library long after posting, and only Margin’s copy is ever removed', async () => {
    await choose(['video-one']); const m = await item('video-one.mp4'); await post('post-0001', [m.id]); await wait(HOUR + MIN); now += 30 * DAY; social.media.sweep(); expect((await item('video-one.mp4')).ready).toBe(true); now += 40 * DAY; social.media.sweep(); expect((await item('video-one.mp4')).ready).toBe(false);
    expect(g.calls.every((c) => !c.init.method || c.init.method === 'GET' || c.url.hostname === 'oauth2.googleapis.com')).toBe(true);
  });
  it('won’t forget a Drive that waiting posts need, and never ends YouTube’s access with it', async () => {
    await choose(['video-one']); await post('post-0001', [(await item('video-one.mp4')).id]); expect((await request(app).delete('/api/social/drive/me').set(auth)).status).toBe(409); await wait(HOUR + MIN); expect((await request(app).delete('/api/social/drive/me').set(auth)).body.drive.accounts).toEqual([]); expect(g.calls.some((c) => c.url.pathname.includes('revoke'))).toBe(false);
  });
  it('keeps people apart', async () => {
    await choose(['video-one']); const mine = auth; auth = { Authorization: `Bearer ${(await request(app).post('/api/auth/signup').send({ email: 'b@example.com', password: 'correct horse battery', tz: 'UTC' })).body.token}` }; const d = await studio(); expect(d.media).toEqual([]); expect(d.drive.accounts).toEqual([]); await request(app).delete('/api/social/drive/me').set(auth); auth = mine; expect((await studio()).drive.accounts.length).toBe(1);
  });
});
