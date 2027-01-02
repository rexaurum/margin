import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { emptySocial, type SocialContent } from '@margin/shared';
import { openDb, type DB } from '../src/db';
import { createApp } from '../src/app';
import { buildMcpServer } from '../src/mcp';
import { createSocial, type Social } from '../src/social';
import { SocialError } from '../src/social/http';
import type { Job, PlatformApi } from '../src/social/platforms';

const MIN = 60_000, HOUR = 60 * MIN, T0 = Date.parse('2027-01-01T00:00:00Z');
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(2000, 1)]);
const MP4 = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypmp42'), Buffer.alloc(300_000, 7)]);

/** a pretend platform whose answers can go missing */
function fake() {
  const f = { feed: [] as string[], calls: 0, after: '' as '' | 'auth' | 'refused' | 'lost' | 'failed', hold: null as null | Promise<void>, mode: 'ok' as 'ok' | 'lost-after' | 'lost-before' | 'refuse' | 'rate' | 'auth' | 'crash', settle: 'look' as 'look' | 'unknown', refreshes: 0, waits: 0, items: [] as any[] };
  const api: PlatformApi = {
    platform: 'bluesky', renewMs: 5 * MIN,
    password: async (c, handle) => [{ remoteId: `did:${handle}`, name: handle, handle, photo: null, followers: 10, tokens: { access: 'SECRET-ACCESS', refresh: 'SECRET-REFRESH', expiresAt: c.now() + 2 * HOUR, scopes: ['post'] } }],
    refresh: async (c) => { f.refreshes++; return { access: 'SECRET-ACCESS-2', refresh: 'SECRET-REFRESH-2', expiresAt: c.now() + 2 * HOUR }; },
    async publish(j: Job) {
      if (j.state.sent) { if (f.after) throw new SocialError(f.after, 'Trouble while checking.'); return { done: true, remoteId: 'r1' }; }
      if (f.hold) await f.hold;
      if (f.waits > 0 && !j.state.ready) { f.waits--; return { wait: 10_000 }; }
      const id = await j.commit(async () => {
        f.calls++;
        if (f.mode === 'refuse') throw new SocialError('refused', 'That caption isn’t allowed.');
        if (f.mode === 'rate') throw new SocialError('rate', 'Slow down.', 10 * MIN);
        if (f.mode === 'auth') throw new SocialError('auth', 'Access ended.');
        if (f.mode === 'lost-before') throw new SocialError('lost', 'No answer');
        f.feed.push(j.text);
        if (f.mode === 'lost-after') throw new SocialError('lost', 'No answer');
        if (f.mode === 'crash') throw new TypeError('boom');
        return `r${f.feed.length}`;
      });
      if (f.after) { j.save({ sent: true }); return { wait: 10_000 }; }
      return { done: true, remoteId: id, url: `https://example.com/${id}` };
    },
    async settle(j) { if (f.after === 'refused') throw new SocialError('refused', 'No reading today.'); if (f.settle === 'unknown') return 'unknown'; const i = f.feed.lastIndexOf(j.text); return i >= 0 ? { done: true, remoteId: `r${i + 1}`, url: null } : 'absent'; },
    canStats: () => true, stats: async () => ({ followers: 42, items: f.items }),
  };
  return Object.assign(f, { api });
}

let db: DB, app: ReturnType<typeof createApp>, social: Social, now: number, notes: any[], net: ReturnType<typeof fake>, auth: { Authorization: string }, dir: string, acc: string;
const signup = async (email: string) => ({ Authorization: `Bearer ${(await request(app).post('/api/auth/signup').send({ email, password: 'correct horse battery', tz: 'Australia/Sydney' })).body.token}` });
const boot = () => { social = createSocial(db, { dataDir: dir, publicUrl: 'https://margin.test', now: () => now, notify: async (_u, n) => { notes.push(n); }, apis: { bluesky: net.api }, mediaMb: 5, freeBytes: () => 1e10 }); app = createApp({ db, social, allowSignup: true, publicUrl: 'https://margin.test' }); };
const get = async (a = auth) => (await request(app).get('/api/social').set(a)).body;
const content = (f: Partial<SocialContent> = {}): SocialContent => ({ ...emptySocial(), text: 'Hello there', accounts: [acc], ...f });
const at = (ms: number) => ({ kind: 'at', at: new Date(now + ms).toISOString() });
const save = async (when: object, f: Partial<SocialContent> = {}, id = 'post-0001', updatedAt?: string | null) => request(app).put(`/api/social/posts/${id}`).set(auth).send({ content: content(f), when, tz: 'Australia/Sydney', updatedAt: updatedAt !== undefined ? updatedAt : (await one(id))?.updatedAt ?? null });
const one = async (id = 'post-0001') => (await get()).posts.find((p: any) => p.id === id);
const wait = async (ms: number) => { now += ms; await social.tick(); };
const connect = async (handle = 'noynoy.test', a = auth) => (await request(app).post('/api/social/password/bluesky').set(a).send({ handle, password: 'abcd-efgh' })).body.accounts.find((x: any) => x.handle === handle).id as string;
const upload = async (name: string, mime: string, body: Buffer, more: object = {}) => {
  const m = (await request(app).post('/api/social/media').set(auth).send({ name, mime, size: body.length, ...more })).body;
  return { id: m.id as string, res: await request(app).put(`/api/social/media/${m.id}/data?at=0`).set(auth).set('Content-Type', 'application/octet-stream').send(body) };
};

beforeEach(async () => {
  now = T0; notes = []; net = fake(); dir = fs.mkdtempSync(path.join(os.tmpdir(), 'margin-social-')); db = openDb(':memory:');
  boot(); auth = await signup('me@example.com'); acc = await connect();
});

describe('sending', () => {
  it('goes out at its time, once, with a receipt and a message', async () => {
    expect((await save(at(HOUR))).status).toBe(200);
    await wait(59 * MIN); expect(net.feed).toEqual([]);
    await wait(2 * MIN); expect(net.feed).toEqual(['Hello there']);
    const p = await one(); expect(p.status).toBe('posted'); expect(p.deliveries[0]).toMatchObject({ status: 'posted', url: 'https://example.com/r1', remoteId: 'r1' });
    expect(notes.at(-1).title).toBe('Posted to 1 account');
    for (let i = 0; i < 5; i++) await wait(HOUR);
    expect(net.feed.length).toBe(1);
  });
  it('keeps a draft, even one with a planned time, from ever going out', async () => {
    await save({ kind: 'draft', at: new Date(now + HOUR).toISOString() }); await wait(3 * 24 * HOUR);
    expect(net.calls).toBe(0); expect((await one()).status).toBe('draft');
  });
  it('doesn’t send twice when the answer is lost after it went out', async () => {
    net.mode = 'lost-after'; await save(at(MIN)); await wait(2 * MIN);
    expect((await one()).status).toBe('publishing'); net.mode = 'ok';
    await wait(3 * MIN);
    expect(net.feed.length).toBe(1); expect((await one()).status).toBe('posted');
  });
  it('sends again when the answer was lost and it never arrived', async () => {
    net.mode = 'lost-before'; await save(at(MIN)); await wait(2 * MIN); net.mode = 'ok';
    await wait(MIN + 1000); expect(net.feed.length).toBe(0); // too soon to be sure
    await wait(2 * MIN); expect(net.feed.length).toBe(1); expect((await one()).status).toBe('posted');
  });
  it('asks a person when the platform can’t say what happened', async () => {
    net.mode = 'lost-after'; net.settle = 'unknown'; await save(at(MIN)); await wait(2 * MIN); net.mode = 'ok'; await wait(3 * MIN);
    const p = await one(); expect(p.status).toBe('partial'); expect(p.deliveries[0].status).toBe('unsure'); expect(notes.at(-1).title).toBe('A post needs checking');
    await wait(24 * HOUR); expect(net.feed.length).toBe(1);
    expect((await request(app).post('/api/social/posts/post-0001/retry').set(auth).send({ only: null, sendAgain: false })).status).toBe(409);
    await request(app).post(`/api/social/deliveries/${p.deliveries[0].id}/there`).set(auth).send({ url: null }); expect((await one()).status).toBe('posted');
  });
  it('treats a crash in the middle of sending as "may have gone out"', async () => {
    net.mode = 'crash'; await save(at(MIN)); await wait(2 * MIN); net.mode = 'ok'; await wait(5 * MIN);
    expect(net.feed.length).toBe(1); expect((await one()).status).toBe('posted');
  });
  it('picks up after a restart without repeating anything', async () => {
    net.mode = 'lost-after'; await save(at(MIN)); await wait(2 * MIN);
    net.mode = 'ok'; boot(); now += 3 * MIN; await social.tick();
    expect(net.feed.length).toBe(1); expect((await one()).status).toBe('posted');
  });
  it('tries again after a rate limit, and after it clears', async () => {
    net.mode = 'rate'; await save(at(MIN)); await wait(2 * MIN); net.mode = 'ok';
    await wait(5 * MIN); expect(net.feed.length).toBe(0); await wait(6 * MIN); expect(net.feed.length).toBe(1);
  });
  it('renews access once, then asks for the account to be connected again', async () => {
    net.mode = 'auth'; await save(at(MIN)); await wait(2 * MIN); expect(net.refreshes).toBe(1); await wait(MIN);
    const d = await get(); expect(d.accounts[0].status).toBe('reconnect'); expect(d.posts[0].status).toBe('failed'); expect(notes.some((n) => n.title.includes('again'))).toBe(true);
    net.mode = 'ok'; await connect(); await request(app).post('/api/social/posts/post-0001/retry').set(auth).send({ only: null, sendAgain: false }); await wait(1000);
    expect((await one()).status).toBe('posted');
  });
  it('renews access before it runs out', async () => { await save(at(3 * HOUR)); await wait(3 * HOUR + MIN); expect(net.refreshes).toBeGreaterThan(0); expect((await one()).status).toBe('posted'); });
  it('shows the platform’s reason when it refuses, and one failure doesn’t stop the others', async () => {
    const second = await connect('second.test'); await save(at(MIN), { accounts: [acc, second], per: { [second]: { text: 'x'.repeat(301) } } });
    expect((await one())).toBeUndefined(); // too long is caught before saving
    await save(at(MIN), { accounts: [acc, second] }); await request(app).put(`/api/social/accounts/${second}`).set(auth).send({ paused: true }); await wait(2 * MIN);
    const p = await one(); expect(p.status).toBe('partial'); expect(p.deliveries.find((x: any) => x.accountId === second).error).toMatch(/paused/);
    net.mode = 'refuse'; await save({ kind: 'now' }, {}, 'post-0002'); await wait(1000); expect((await one('post-0002')).deliveries[0].error).toBe('That caption isn’t allowed.');
  });
  it('waits for processing, and gives up honestly if it never ends', async () => {
    net.waits = 2; await save(at(MIN)); await wait(2 * MIN); expect((await one()).deliveries[0].status).toBe('waiting'); await wait(11_000); await wait(11_000); expect((await one()).status).toBe('posted');
    net.waits = 1e6; await save({ kind: 'now' }, { text: 'slow' }, 'post-0002'); for (let i = 0; i < 9; i++) await wait(HOUR / 2); expect((await one('post-0002')).deliveries[0].error).toMatch(/never finished/);
  });
  it('asks instead of posting hours late after the server was off', async () => {
    await save(at(HOUR)); now += 5 * HOUR; await social.tick();
    expect(net.calls).toBe(0); expect((await one()).status).toBe('missed'); expect(notes.at(-1).title).toBe('A post missed its time');
    await save({ kind: 'now' }); await wait(1000); expect(net.feed.length).toBe(1);
  });
  it('holds itself to the daily limit', async () => {
    const put = db.prepare(`INSERT INTO social_deliveries (id,post_id,user_id,account_id,platform,name,status,next_at,finished_at) VALUES (?,?,?,?,'bluesky','n','posted',0,?)`), u = (db.prepare('SELECT id FROM users').get() as any).id;
    for (let i = 0; i < 100; i++) { db.prepare(`INSERT INTO social_posts VALUES (?,?,'{}','posted',?,'UTC',NULL,'person',0,'','')`).run(`old-${i}`, u, now - HOUR); put.run(`d-${i}`, `old-${i}`, u, acc, now - HOUR + i); }
    await save({ kind: 'now' }); await wait(1000); expect(net.feed.length).toBe(0); expect((await one()).deliveries[0].note).toMatch(/limit/); await wait(23 * HOUR + 2 * MIN); expect(net.feed.length).toBe(1);
  });
  it('is on its way as soon as you post now', async () => { const r = await save({ kind: 'now' }); expect(r.body.post.status).toBe('publishing'); expect(r.body.post.deliveries.length).toBe(1); expect((await save(at(HOUR))).status).toBe(409); });
  it('stops what hasn’t been sent', async () => {
    net.mode = 'rate'; await save({ kind: 'now' }); await wait(1000); expect((await request(app).delete('/api/social/posts/post-0001').set(auth)).status).toBe(409);
    await request(app).post('/api/social/posts/post-0001/stop').set(auth); expect((await one()).status).toBe('failed'); net.mode = 'ok'; await wait(24 * HOUR); expect(net.feed.length).toBe(0);
  });
});

describe('once it may be out there', () => {
  const retry = (b: object) => request(app).post('/api/social/posts/post-0001/retry').set(auth).send({ only: null, sendAgain: false, ...b });
  it('trouble afterwards never turns it into "not posted", so trying again can’t double it', async () => {
    for (const after of ['auth', 'refused', 'lost'] as const) {
      net.after = after; net.feed.length = 0; await save({ kind: 'now' }); await wait(1000); for (let i = 0; i < 12; i++) await wait(3 * HOUR);
      const p = await one(); expect([after, p.deliveries[0].status]).toEqual([after, 'unsure']); expect((await retry({})).status).toBe(409); expect(net.feed.length).toBe(1);
      await connect(); net.after = ''; await retry({ check: true }); await wait(1000); expect((await one()).status).toBe('posted'); expect(net.feed.length).toBe(1);
      await request(app).delete('/api/social/posts/post-0001').set(auth);
    }
  });
  it('a lost answer followed by a refused look stays unsure', async () => { net.mode = 'lost-after'; net.after = 'refused'; await save({ kind: 'now' }); await wait(1000); await wait(3 * MIN); expect((await one()).deliveries[0].status).toBe('unsure'); });
  it('the platform’s own "it failed" is believed', async () => { net.after = 'failed'; await save({ kind: 'now' }); await wait(1000); await wait(11_000); expect((await one()).status).toBe('failed'); });
  it('stopping says when it’s too late, and works up to the last step', async () => {
    net.after = 'lost'; await save({ kind: 'now' }); await wait(1000); expect((await request(app).post('/api/social/posts/post-0001/stop').set(auth)).body.late).toBe(1); expect((await one()).status).toBe('publishing');
    net.after = ''; let go = () => {}; net.hold = new Promise((r) => { go = r; }); await save({ kind: 'now' }, { text: 'second' }, 'post-0002'); const t = social.tick(); await request(app).post('/api/social/posts/post-0002/stop').set(auth); go(); await t; expect(net.feed).toEqual(['Hello there']); expect((await one('post-0002')).deliveries[0].error).toMatch(/stopped/);
  });
  it('one long upload doesn’t hold up the next post', async () => { let go = () => {}; net.hold = new Promise((r) => { go = r; }); await save({ kind: 'now' }); social.engine.pump(); await new Promise((r) => setTimeout(r, 20)); net.hold = null; await save({ kind: 'now' }, { text: 'quick' }, 'post-0002'); social.engine.pump(); await new Promise((r) => setTimeout(r, 30)); expect(net.feed).toEqual(['quick']); go(); await social.tick(); expect(net.feed.length).toBe(2); });
  it('doesn’t turn up days late after a pause and an outage', async () => { net.mode = 'rate'; await save({ kind: 'now' }); await wait(1000); net.mode = 'ok'; now += 5 * 24 * HOUR; await social.tick(); expect(net.feed.length).toBe(0); expect((await one()).deliveries[0].error).toMatch(/near its time/); await retry({}); await wait(1000); expect(net.feed.length).toBe(1); });
});

describe('planning', () => {
  it('refuses a save over a newer version, times in the past, and changes once it’s going', async () => {
    const a = await save(at(HOUR)); const v = a.body.post.updatedAt; await save(at(2 * HOUR));
    expect((await save(at(HOUR), {}, 'post-0001', v)).status).toBe(409); expect((await save(at(-HOUR))).status).toBe(400);
    await wait(3 * HOUR); expect((await save(at(HOUR))).status).toBe(409);
  });
  it('moves by whole days at the same clock time across a daylight-saving change', async () => {
    now = Date.parse('2027-04-01T00:00:00Z'); await save({ kind: 'at', at: '2027-04-02T08:00:00Z' }); // 7pm Sydney, +11
    await request(app).post('/api/social/posts/shift').set(auth).send({ ids: ['post-0001'], days: 3 });
    expect((await one()).scheduledAt).toBe('2027-04-05T09:00:00.000Z'); // 7pm Sydney, +10
  });
  it('schedules many at once, or none', async () => {
    const items = [1, 2, 3].map((i) => ({ id: `bulk-000${i}`, content: content({ text: `No ${i}` }), at: new Date(now + i * HOUR).toISOString() }));
    const bad = await request(app).post('/api/social/posts/bulk').set(auth).send({ tz: 'UTC', items: [...items, { ...items[0], id: 'bulk-0009', content: content({ text: '' }) }] });
    expect(bad.status).toBe(400); expect(bad.body.error).toMatch(/^Post 4:/); expect((await get()).posts.length).toBe(0);
    await request(app).post('/api/social/posts/bulk').set(auth).send({ tz: 'UTC', items }); expect((await get()).posts.length).toBe(3);
  });
  it('keeps planned drafts as drafts', async () => { await request(app).post('/api/social/posts/bulk').set(auth).send({ tz: 'UTC', items: [{ id: 'plan-0001', content: content({ accounts: [] }), at: new Date(now + HOUR).toISOString(), draft: true }] }); expect(await one('plan-0001')).toMatchObject({ status: 'draft', scheduledAt: new Date(now + HOUR).toISOString() }); await wait(5 * HOUR); expect(net.calls).toBe(0); });
  it('repeats weekly with captions in turn, keeps edits and deletions, and stops when paused', async () => {
    const s = { name: 'Friday tip', content: content(), variants: ['One', 'Two'], rule: { freq: 'week', interval: 1, byDay: [5], mode: 'fixed', text: '' }, time: '18:00', tz: 'Australia/Sydney', start: '2027-01-01', until: null, active: true };
    await request(app).put('/api/social/series/series-01').set(auth).send(s);
    let ps = (await get()).posts; expect(ps.map((p: any) => [p.id.slice(-10), p.text])).toEqual(expect.arrayContaining([['2027-01-01', 'One'], ['2027-01-08', 'Two'], ['2027-01-15', 'One']])); expect(ps.length).toBe(3);
    await request(app).delete('/api/social/posts/series-01-2027-01-08').set(auth); await request(app).put('/api/social/series/series-01').set(auth).send({ ...s, time: '19:00' });
    ps = (await get()).posts; expect(ps.map((p: any) => p.id.slice(-10)).sort()).toEqual(['2027-01-01', '2027-01-15']); expect(ps[0].scheduledAt.slice(11, 16)).toBe('08:00');
    for (let i = 0; i < 24 * 9; i++) await wait(HOUR); expect(net.feed).toEqual(['One']);
    // one taken off the schedule and deleted stays deleted; one moved by hand stops with the rest
    const list = async () => (await get()).posts.filter((p: any) => p.seriesId && p.status === 'scheduled'), [a, b] = await list(); await save({ kind: 'draft' }, { text: a.text }, a.id); await request(app).delete(`/api/social/posts/${a.id}`).set(auth); await request(app).put('/api/social/series/series-01').set(auth).send(s); expect((await list()).map((p: any) => p.id)).not.toContain(a.id);
    await request(app).put(`/api/social/posts/${b.id}/time`).set(auth).send({ at: new Date(Date.parse(b.scheduledAt) + HOUR).toISOString(), updatedAt: (await one(b.id)).updatedAt });
    await request(app).put('/api/social/series/series-01').set(auth).send({ ...s, active: false }); expect((await get()).posts.filter((p: any) => p.status === 'scheduled').length).toBe(0);
  });
});

describe('library', () => {
  it('uploads in pieces, carries on after a break, and checks what’s inside', async () => {
    const m = (await request(app).post('/api/social/media').set(auth).send({ name: 'a.mp4', mime: 'video/mp4', size: MP4.length })).body, put = (from: number, b: Buffer) => request(app).put(`/api/social/media/${m.id}/data?at=${from}`).set(auth).set('Content-Type', 'application/octet-stream').send(b);
    expect((await put(0, MP4.subarray(0, 100_000))).body.got).toBe(100_000);
    const wrong = await put(0, MP4); expect(wrong.status).toBe(409); expect(wrong.body.got).toBe(100_000);
    expect((await put(100_000, MP4.subarray(100_000))).body.ready).toBe(true);
    expect((await upload('fake.jpg', 'image/jpeg', Buffer.from('<html>not a picture</html>'))).res.status).toBe(400);
    expect((await request(app).post('/api/social/media').set(auth).send({ name: 'x', mime: 'text/html', size: 5 })).status).toBe(400);
    expect((await request(app).post('/api/social/media').set(auth).send({ name: 'big.mp4', mime: 'video/mp4', size: 6 * 1024 * 1024 })).status).toBe(413);
  });
  it('survives a cancelled upload, and gives its room back', async () => {
    const http = await import('node:http'), server = app.listen(0), port = (server.address() as any).port, m = (await request(app).post('/api/social/media').set(auth).send({ name: 'a.mp4', mime: 'video/mp4', size: 4_000_000 })).body, crashes: unknown[] = [], note = (e: unknown) => { crashes.push(e); }; process.on('uncaughtException', note);
    for (let i = 0; i < 5; i++) { const x = (await request(app).post('/api/social/media').set(auth).send({ name: 'a.mp4', mime: 'video/mp4', size: 100_000 })).body; await new Promise<void>((ok) => { const r = http.request({ port, method: 'PUT', path: `/api/social/media/${x.id}/data?at=0`, headers: { ...auth, 'Content-Length': 100_000 } }); r.on('error', () => ok()); r.write(MP4.subarray(0, 50_000)); setTimeout(() => { r.destroy(); ok(); }, 15); }); await request(app).delete(`/api/social/media/${x.id}`).set(auth); }
    await new Promise((r) => setTimeout(r, 60)); process.off('uncaughtException', note); server.close(); expect(crashes).toEqual([]);
    expect((await request(app).post('/api/social/media').set(auth).send({ name: 'b.mp4', mime: 'video/mp4', size: 4_000_000 })).status).toBe(413); now += 31 * MIN; expect((await request(app).post('/api/social/media').set(auth).send({ name: 'b.mp4', mime: 'video/mp4', size: 4_000_000 })).status).toBe(201); expect(m.ready).toBe(false);
  });
  it('gives each file a private address that can’t be altered and runs out', async () => {
    const { id } = await upload('p.jpg', 'image/jpeg', JPG), url = (await get()).media.find((m: any) => m.id === id).url as string;
    expect((await request(app).get(url)).body.length).toBe(JPG.length); expect((await request(app).get(url.replace(/\.(\w)([\w-]+)\/media/, (_, a, b) => `.${a === 'A' ? 'B' : 'A'}${b}/media`))).status).toBe(404);
    expect((await request(app).get(url).set('Range', 'bytes=0-9')).status).toBe(206); now += 3 * 24 * HOUR; expect((await request(app).get(url)).status).toBe(404);
  });
  it('clears a file a day after every account confirmed the post', async () => {
    const { id } = await upload('p.jpg', 'image/jpeg', JPG); await save(at(HOUR), { media: [id] });
    expect((await request(app).delete(`/api/social/media/${id}`).set(auth)).status).toBe(409);
    await wait(2 * HOUR); expect((await one()).status).toBe('posted'); now += 21 * HOUR; social.media.sweep(); expect((await get()).media[0].ready).toBe(true);
    now += 4 * HOUR; social.media.sweep(); expect((await get()).media[0]).toMatchObject({ ready: false, url: null }); expect(fs.existsSync(path.join(dir, 'social', id))).toBe(false);
  });
  it('keeps a file that another post still needs, was kept on purpose, or was never used this week', async () => {
    const a = (await upload('a.jpg', 'image/jpeg', JPG)).id, b = (await upload('b.jpg', 'image/jpeg', JPG)).id, c = (await upload('c.jpg', 'image/jpeg', JPG)).id, there = async () => Object.fromEntries((await get()).media.map((m: any) => [m.name, m.ready]));
    await request(app).patch(`/api/social/media/${b}`).set(auth).send({ keep: true }); await save(at(HOUR), { media: [a, b] }, 'post-0001'); await save(at(4 * 24 * HOUR), { media: [a] }, 'post-0002');
    await wait(2 * HOUR); now += 2 * 24 * HOUR; social.media.sweep(); expect(await there()).toEqual({ 'a.jpg': true, 'b.jpg': true, 'c.jpg': true });
    await wait(2 * 24 * HOUR); now += 25 * HOUR; social.media.sweep(); expect(await there()).toEqual({ 'a.jpg': false, 'b.jpg': true, 'c.jpg': true });
    now += 4 * 24 * HOUR; social.media.sweep(); expect(await there()).toEqual({ 'a.jpg': false, 'b.jpg': true, 'c.jpg': false }); expect(c).toBeTruthy();
  });
  it('keeps a file for two weeks when one account failed or couldn’t confirm', async () => {
    for (const mode of ['refuse', 'lost-unknown'] as const) {
      const { id } = await upload(`${mode}.jpg`, 'image/jpeg', JPG), post = `post-${mode}`, ready = async () => (await get()).media.find((m: any) => m.id === id).ready;
      if (mode === 'refuse') net.mode = 'refuse'; else { net.mode = 'lost-after'; net.settle = 'unknown'; }
      await save(at(MIN), { media: [id] }, post); await wait(2 * MIN); for (let i = 0; i < 12; i++) await wait(5 * MIN); expect((await one(post)).deliveries[0].status).toBe(mode === 'refuse' ? 'failed' : 'unsure');
      now += 13 * 24 * HOUR - HOUR; social.media.sweep(); expect(await ready()).toBe(true); now += 2 * 24 * HOUR; social.media.sweep(); expect(await ready()).toBe(false);
    }
  });
});

describe('privacy', () => {
  it('never shows a token, and stores them only encrypted', async () => {
    const raw = JSON.stringify(await get()) + JSON.stringify((await request(app).get('/api/social/apps').set(auth)).body); expect(raw).not.toMatch(/SECRET/);
    expect(JSON.stringify(db.prepare('SELECT * FROM social_accounts').all())).not.toMatch(/SECRET/);
    expect(fs.statSync(path.join(dir, 'social.key')).mode & 0o777).toBe(0o600);
    await request(app).put('/api/social/apps/x').set(auth).send({ id: 'client', secret: 'APP-SECRET-1', options: {} });
    expect(JSON.stringify(db.prepare('SELECT * FROM social_apps').all())).not.toMatch(/APP-SECRET/); expect(JSON.stringify((await request(app).get('/api/social/apps').set(auth)).body)).not.toMatch(/APP-SECRET/);
  });
  it('asks for a new connection if the key is lost, instead of failing oddly', async () => { await save(at(MIN)); fs.rmSync(path.join(dir, 'social.key')); boot(); await wait(2 * MIN); expect((await get()).accounts[0].status).toBe('reconnect'); });
  it('keeps people apart, and leaves the server’s apps to its owner', async () => {
    await save(at(HOUR)); const { id } = await upload('p.jpg', 'image/jpeg', JPG), other = await signup('other@example.com'), d = await get(other);
    expect([d.accounts, d.posts, d.media]).toEqual([[], [], []]);
    const theirs = async (m: 'put' | 'delete' | 'post' | 'patch', p: string, b: object = {}) => (await (request(app) as any)[m](`/api/social${p}`).set(other).send(b)).status;
    expect(await theirs('put', '/posts/post-0001', { content: content(), when: { kind: 'draft' }, tz: 'UTC', updatedAt: null })).toBe(404); expect(await theirs('post', '/posts/post-0001/duplicate')).toBe(404); expect(await theirs('patch', `/media/${id}`, { alt: 'x' })).toBe(404);
    await theirs('delete', '/posts/post-0001'); await theirs('delete', `/accounts/${acc}`); await theirs('delete', `/media/${id}`); await theirs('put', `/accounts/${acc}`, { paused: true });
    const mine = await get(); expect(mine.posts.length).toBe(1); expect(mine.accounts[0].paused).toBe(false); expect(mine.media.length).toBe(1);
    expect(await theirs('put', '/apps/x', { id: 'a', secret: 'b' })).toBe(403); expect((await request(app).get('/api/social')).status).toBe(401);
  });
  it('lets an assistant read and draft, but not schedule or publish', async () => {
    const key = (await request(app).post('/api/tokens').set(auth).send({ kind: 'api', name: 'k' })).body.token;
    expect((await request(app).get('/api/social').set({ Authorization: `Bearer ${key}` })).status).toBe(401);
    const u = db.prepare('SELECT id, email, tz, locale FROM users').get() as any, server = buildMcpServer(db, u, 'https://margin.test', social), client = new Client({ name: 't', version: '1' }), [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(a), client.connect(b)]);
    const names = (await client.listTools()).tools.map((t) => t.name); expect(names).toEqual(expect.arrayContaining(['social_overview', 'social_insights', 'add_social_video', 'draft_social_post'])); expect(names.some((n) => /publish|schedule|send/.test(n))).toBe(false);
    const say = async (name: string, args: object) => ((await client.callTool({ name, arguments: args as any })).content as any)[0].text as string;
    expect(await say('social_overview', {})).toContain(acc);
    expect(await say('draft_social_post', { text: 'From Claude', account_ids: [acc], suggested_date: '2099-01-01' })).toMatch(/Saved a draft|within the next year/);
    expect(await say('draft_social_post', { text: 'From Claude', account_ids: [acc] })).toMatch(/Saved a draft/);
    const p = (await get()).posts.find((x: any) => x.by === 'assistant'); expect(p.status).toBe('draft'); await wait(24 * HOUR); expect(net.calls).toBe(0);
    await client.close();
  });
});

describe('signing in with a platform', () => {
  const start = async () => { await request(app).put('/api/social/apps/x').set(auth).send({ id: 'client', secret: 'sss', options: {} }); const { url } = (await request(app).post('/api/social/connect/x').set(auth)).body, r = await request(app).get(new URL(url).pathname); return { path: new URL(url).pathname, to: new URL(r.headers.location), cookie: String(r.headers['set-cookie']).split(';')[0] }; };
  it('uses a one-time link tied to the browser that opened it', async () => {
    const s = await start(); expect(s.to.origin + s.to.pathname).toBe('https://x.com/i/oauth2/authorize'); expect(s.to.searchParams.get('code_challenge_method')).toBe('S256'); expect(s.to.searchParams.get('redirect_uri')).toBe('https://margin.test/api/social/callback/x');
    expect((await request(app).get(s.path)).status).toBe(410);
    const state = s.to.searchParams.get('state'); expect((await request(app).get(`/api/social/callback/x?state=${state}&code=abc`)).status).toBe(400); // no cookie
    expect((await request(app).get(`/api/social/callback/x?state=${state}&code=abc`).set('Cookie', s.cookie)).status).toBe(400); // and the state is spent
    expect((await request(app).get('/api/social/callback/x?state=made-up&code=%3Cscript%3E')).text).not.toContain('<script>');
  });
  it('names the Margin account first when others share the server', async () => { await signup('other@example.com'); await request(app).put('/api/social/apps/x').set(auth).send({ id: 'c', secret: 's', options: {} }); const { url } = (await request(app).post('/api/social/connect/x').set(auth)).body, p = new URL(url).pathname, r = await request(app).get(p); expect(r.status).toBe(200); expect(r.text).toContain('me@example.com'); expect((await request(app).post(p)).headers.location).toMatch(/^https:\/\/x\.com/); });
  it('says so when the person cancels', async () => { const s = await start(), r = await request(app).get(`/api/social/callback/x?state=${s.to.searchParams.get('state')}&error=access_denied`).set('Cookie', s.cookie); expect(r.text).toContain('You cancelled'); });
});

describe('numbers and hooks', () => {
  it('keeps what the platform reported, links it to the post, and leaves gaps empty', async () => {
    await save({ kind: 'now' }); await wait(1000); net.items = [{ remoteId: 'r1', url: 'https://example.com/r1', text: 'Hello there', at: new Date(now).toISOString(), metrics: { likes: 3, comments: 0 } }, { remoteId: 'old', url: null, text: '=HYPERLINK("x")', at: new Date(now - 24 * HOUR).toISOString(), metrics: {} }];
    now += 7 * HOUR; await social.stats.tick(); const d = (await request(app).get('/api/social/insights').set(auth)).body;
    expect(d.items[0]).toMatchObject({ postId: 'post-0001', metrics: { likes: 3, comments: 0 } }); expect(d.items[0].metrics.views).toBeUndefined(); expect(d.followers[0].followers).toBe(42);
    const csv = (await request(app).get('/api/social/insights.csv').set(auth)).text; expect(csv).toContain(`"'=HYPERLINK(""x"")"`);
  });
  it('Instagram shares the Facebook app', async () => {
    const see = async () => { const d = (await request(app).get('/api/social').set(auth)).body, a = (await request(app).get('/api/social/apps').set(auth)).body.apps.find((x: any) => x.platform === 'instagram'); return [d.ready.facebook, d.ready.instagram, a.set, a.id]; };
    expect(await see()).toEqual([false, false, false, '']);
    await request(app).put('/api/social/apps/facebook').set(auth).send({ id: 'client', secret: 's', options: {} }); expect(await see()).toEqual([true, true, true, 'client']);
    await request(app).put('/api/social/apps/instagram').set(auth).send({ id: 'client-2', secret: null, options: {} }); expect(await see()).toEqual([true, true, true, 'client-2']);
    await request(app).delete('/api/social/apps/instagram').set(auth); expect(await see()).toEqual([false, false, false, '']);
  });
  it('acts only on signed messages, and only by looking again', async () => {
    await request(app).put('/api/social/apps/facebook').set(auth).send({ id: 'client', secret: 'hook-secret', options: {} });
    const word = (await request(app).get('/api/social/apps').set(auth)).body.apps.find((a: any) => a.platform === 'facebook').word, hook = '/api/social/hooks/facebook';
    expect((await request(app).get(hook).query({ 'hub.mode': 'subscribe', 'hub.verify_token': word, 'hub.challenge': '12345' })).text).toBe('12345'); expect((await request(app).get(hook).query({ 'hub.mode': 'subscribe', 'hub.verify_token': 'no', 'hub.challenge': '1' })).status).toBe(403);
    const body = '{"object":"page"}', sig = `sha256=${crypto.createHmac('sha256', 'hook-secret').update(body).digest('hex')}`;
    expect((await request(app).post(hook).set('Content-Type', 'application/json').set('X-Hub-Signature-256', sig).send(body)).status).toBe(200); expect((await request(app).post(hook).set('Content-Type', 'application/json').set('X-Hub-Signature-256', sig).send(body + ' ')).status).toBe(403);
  });
});
