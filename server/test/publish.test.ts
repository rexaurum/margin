import { beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { emptyPublish, type PublishContent } from '@margin/shared';
import { openDb, type DB } from '../src/db';
import { createApp } from '../src/app';
import { createPublish } from '../src/publish';
import { createPostForMe, type Fetcher } from '../src/postforme';

const MIN = 60_000, T0 = Date.parse('2027-01-01T00:00:00Z'), ID = 'post-aaaa-1111';
type Mode = 'ok' | 'lost' | 'arrived' | 'refuse' | 'down';

/** stands in for Post for Me, including requests that arrive but whose answer is lost */
function fake() {
  const posts = new Map<string, any>(), results = new Map<string, any[]>(), calls: string[] = [];
  const remoteAccounts = [['spc_yt', 'youtube'], ['spc_fb', 'facebook'], ['spc_tt', 'tiktok_business'], ['spc_li', 'linkedin']].map(([id, platform]) => ({ id, platform, username: `Noynoy ${platform}`, status: 'connected', profile_photo_url: null, access_token: 'SECRET-TOKEN', refresh_token: 'SECRET-TOKEN' }));
  const f = { posts, results, calls, remoteAccounts, mode: 'ok' as Mode, n: 0, uploads: 0 };
  const status = (b: any) => (b.isDraft ? 'draft' : b.scheduled_at ? 'scheduled' : 'processing');
  const go: Fetcher = async (url, init) => {
    const u = new URL(url), path = u.pathname.replace('/v1', ''), body = init.body ? JSON.parse(init.body) : null;
    calls.push(`${init.method} ${path}`);
    const reply = (s: number, d: unknown) => ({ status: s, text: async () => JSON.stringify(d) });
    if (f.mode === 'down') throw new Error('offline');
    const write = init.method !== 'GET' && path.startsWith('/social-posts');
    if (write && f.mode === 'lost') throw new Error('timeout');
    if (write && f.mode === 'refuse') return reply(400, { message: ['caption is bad'] });
    const answer = () => {
      const id = path.split('/')[2];
      if (path === '/social-accounts') return reply(200, { data: remoteAccounts, meta: { next: null } });
      if (path === '/social-accounts/auth-url') return reply(200, { url: `https://login.test/${body.platform}` });
      if (path.endsWith('/disconnect')) { remoteAccounts.find((a) => a.id === id)!.status = 'disconnected'; return reply(200, {}); }
      if (path === '/media/create-upload-url') { const k = ++f.uploads; return reply(200, { media_url: `https://media.test/${k}.mp4`, upload_url: `https://up.test/${k}` }); }
      if (path === '/social-post-results') return reply(200, { data: results.get(u.searchParams.get('post_id')!) || [] });
      if (path === '/social-posts' && init.method === 'POST') { const p = { ...body, id: `sp_${++f.n}`, status: status(body) }; posts.set(p.id, p); return reply(201, p); }
      if (path === '/social-posts') return reply(200, { data: [...posts.values()].filter((p) => p.external_id === u.searchParams.get('external_id')) });
      if (!posts.has(id)) return reply(404, { message: 'not found' });
      if (init.method === 'PUT') { const p = { ...body, id, status: status(body) }; posts.set(id, p); return reply(200, p); }
      if (init.method === 'DELETE') { posts.delete(id); return reply(200, { success: true }); }
      return reply(200, posts.get(id));
    };
    const r = answer();
    if (write && f.mode === 'arrived') throw new Error('timeout');
    return r;
  };
  return { ...f, state: f, go };
}

let db: DB, app: ReturnType<typeof createApp>, publish: ReturnType<typeof createPublish>, pfm: ReturnType<typeof fake>, auth: { Authorization: string }, now: number, notes: any[], media: string;
const signup = async (email: string) => ({ Authorization: `Bearer ${(await request(app).post('/api/auth/signup').send({ email, password: 'correct horse battery', tz: 'UTC' })).body.token}` });
const get = async () => (await request(app).get('/api/publish').set(auth)).body;
const one = async (id = ID) => (await get()).posts.find((p: any) => p.id === id);
const content = (f: Partial<PublishContent> = {}): PublishContent => ({ ...emptyPublish(), caption: 'Hi', title: 'T', accounts: ['spc_yt', 'spc_fb'], media: { url: media, name: 'v.mp4' }, ...f });
const at = (m: number) => ({ kind: 'at', at: new Date(now + m * MIN).toISOString() });
const save = async (when: object, f: Partial<PublishContent> = {}, updatedAt?: string | null, id = ID) => request(app).put(`/api/publish/posts/${id}`).set(auth).send({ content: content(f), when, updatedAt: updatedAt !== undefined ? updatedAt : (await one(id))?.updatedAt ?? null });
const remote = () => [...pfm.posts.values()];
const wait = async (m: number) => { now += m * MIN; await publish.tick(); };

describe('publishing', () => {
  beforeEach(async () => {
    now = T0; notes = []; pfm = fake(); db = openDb(':memory:');
    publish = createPublish(db, { client: createPostForMe({ key: 'KEY', fetch: pfm.go }), now: () => now, notify: async (_u, n) => { notes.push(n); } });
    app = createApp({ db, publish, allowSignup: true });
    auth = await signup('me@example.com');
    await request(app).post('/api/publish/accounts/refresh').set(auth);
    media = (await request(app).post('/api/publish/upload').set(auth)).body.mediaUrl;
  });

  it('lists only the five platforms, groups brands, and never passes on login tokens', async () => {
    const r = await request(app).put('/api/publish/accounts/spc_yt').set(auth).send({ brand: ' Noynoy Films ' });
    expect(r.body.accounts.map((a: any) => [a.id, a.platform, a.brand]).sort()).toEqual([['spc_fb', 'facebook', ''], ['spc_tt', 'tiktok', ''], ['spc_yt', 'youtube', 'Noynoy Films']]);
    const again = await request(app).post('/api/publish/accounts/refresh').set(auth);
    expect(again.body.accounts.find((a: any) => a.id === 'spc_yt').brand).toBe('Noynoy Films'); // kept
    expect(JSON.stringify(again.body)).not.toContain('SECRET');
    expect((await request(app).post('/api/publish/connect').set(auth).send({ platform: 'threads' })).body.url).toBe('https://login.test/threads');
    expect((await request(app).post('/api/publish/connect').set(auth).send({ platform: 'x' })).status).toBe(400);
  });

  it('belongs to the owner, signed in: not other accounts, not assistant keys', async () => {
    const other = await signup('other@example.com');
    expect((await request(app).get('/api/publish').set(other)).body).toEqual({ configured: false, owner: false, accounts: [], posts: [] });
    expect((await request(app).post('/api/publish/accounts/refresh').set(other)).status).toBe(403);
    const { token } = (await request(app).post('/api/tokens').set(auth).send({ kind: 'api' })).body;
    expect((await request(app).get('/api/publish').set({ Authorization: `Bearer ${token}` })).status).toBe(401);
    const off = createApp({ db, publish: createPublish(db) });
    expect((await request(off).get('/api/publish').set(auth)).body).toMatchObject({ configured: false, owner: true });
  });

  it('schedules, moves, and reports each page’s result once', async () => {
    expect((await save(at(60))).body.post).toMatchObject({ status: 'scheduled', scheduledAt: new Date(T0 + 60 * MIN).toISOString() });
    expect((await save(at(120))).body.post.status).toBe('scheduled');
    expect(remote()).toHaveLength(1); // moved, not copied
    expect(remote()[0].scheduled_at).toBe(new Date(T0 + 120 * MIN).toISOString());
    await wait(60);
    expect((await one()).status).toBe('scheduled');
    remote()[0].status = 'processed';
    pfm.results.set('sp_1', [{ post_id: 'sp_1', social_account_id: 'spc_yt', success: true, platform_data: { url: 'https://youtu.be/x' } }]);
    await wait(61);
    expect(await one()).toMatchObject({ status: 'processing', results: [{ accountId: 'spc_yt', ok: true }] });
    pfm.results.get('sp_1')!.push({ post_id: 'sp_1', social_account_id: 'spc_fb', success: false, error: { message: 'Token expired' }, platform_data: null });
    await wait(1); await wait(1);
    expect(await one()).toMatchObject({ status: 'partial', results: [{ ok: true, url: 'https://youtu.be/x' }, { ok: false, error: 'Token expired' }] });
    expect(notes).toEqual([{ title: '1 of 2 pages failed', body: 'T', tag: `publish:${ID}`, url: `/publish/${ID}` }]);
    const again = (await request(app).post(`/api/publish/posts/${ID}/again`).set(auth)).body.post;
    expect(again).toMatchObject({ status: 'draft', accounts: ['spc_fb'], media: null, caption: 'Hi' });
  });

  it('refuses incomplete posts, bad times and stale edits without calling Post for Me', async () => {
    const n = pfm.calls.length;
    expect((await save(at(60), { media: null })).body.error).toContain('Add a video');
    expect((await save(at(1))).status).toBe(400);
    expect((await save(at(-60))).status).toBe(400);
    expect((await save({})).status).toBe(400); // no "when" never means "now"
    expect((await save({ kind: 'at', at: 'soon' })).status).toBe(400);
    expect((await save(at(60), { media: { url: 'https://evil.test/x.mp4', name: 'x' } })).body.error).toBe('Upload the video again.');
    expect((await save(at(60), { accounts: ['spc_nope'] })).status).toBe(400);
    expect(pfm.calls.length).toBe(n);
    await save(at(60));
    expect((await save(at(90), {}, 'older')).status).toBe(409);
    expect((await save(at(90), {}, null)).status).toBe(409);
    now += 59 * MIN;
    expect((await save(at(90))).body.error).toContain('about to go out');
    expect((await request(app).delete(`/api/publish/posts/${ID}`).set(auth)).status).toBe(409);
  });

  it('never sends twice when the answer is lost', async () => {
    pfm.state.mode = 'arrived';
    expect((await save(at(60))).body.post.status).toBe('sending');
    expect((await save(at(60))).status).toBe(409); // can't press it again meanwhile
    pfm.state.mode = 'ok';
    await wait(2);
    expect(await one()).toMatchObject({ status: 'scheduled', error: null });
    expect(remote()).toHaveLength(1);
  });

  it('gives a post back when it never arrived, and looks again before another try', async () => {
    pfm.state.mode = 'lost';
    await save(at(7 * 24 * 60)); // a week ahead still gets settled within minutes
    pfm.state.mode = 'ok';
    await wait(2);
    expect((await one()).status).toBe('sending');
    await wait(2);
    expect(await one()).toMatchObject({ status: 'draft', scheduledAt: null });
    expect((await one()).error).toContain('nothing was posted');
    // it turned up late after all: the retry changes it instead of adding another
    pfm.posts.set('sp_late', { id: 'sp_late', external_id: `margin-${ID}`, status: 'scheduled', scheduled_at: new Date(now + 5 * 24 * 60 * MIN).toISOString() });
    expect((await save(at(60))).body.post.status).toBe('scheduled');
    expect(remote().map((p) => p.id)).toEqual(['sp_late']);
  });

  it('says so when a change to a scheduled post wasn’t confirmed', async () => {
    await save(at(60));
    pfm.state.mode = 'lost';
    await save(at(300), { caption: 'New' });
    pfm.state.mode = 'ok';
    await wait(2);
    const p = await one();
    expect(p).toMatchObject({ status: 'scheduled', scheduledAt: new Date(T0 + 60 * MIN).toISOString() }); // the real time
    expect(p.error).toContain('didn’t confirm');
  });

  it('keeps the earlier version when a change is refused', async () => {
    await save(at(60));
    pfm.state.mode = 'refuse';
    const r = await save(at(90), { caption: 'Bad' });
    expect([r.status, r.body.error]).toEqual([400, 'Post for Me refused this: caption is bad']);
    expect(await one()).toMatchObject({ status: 'scheduled', caption: 'Hi', scheduledAt: new Date(T0 + 60 * MIN).toISOString() });
    expect((await save({ kind: 'draft' })).status).toBe(400); // still scheduled there, so it must not look like a draft here
    expect((await one()).status).toBe('scheduled');
  });

  it('unschedules to a draft, and drops a post that already went', async () => {
    await save(at(60));
    expect((await save({ kind: 'draft' })).body.post).toMatchObject({ status: 'draft', scheduledAt: null, media: { url: media } });
    expect(remote()[0]).toMatchObject({ isDraft: true });
    expect(Date.parse(remote()[0].scheduled_at)).toBeGreaterThan(now + 300 * 24 * 60 * MIN);
    remote()[0].status = 'processed'; // sent from Post for Me's own dashboard
    expect((await save({ kind: 'now' })).status).toBe(409);
    expect(remote()).toHaveLength(1);
  });

  it('saves drafts at any stage and asks again for an expired video', async () => {
    expect((await save({ kind: 'draft' }, { accounts: [], title: '' })).body.post.status).toBe('draft');
    expect(remote()).toHaveLength(0);
    now += 24 * 60 * MIN;
    expect((await save(at(60))).body.error).toContain('expired');
    media = (await request(app).post('/api/publish/upload').set(auth)).body.mediaUrl;
    await save({ kind: 'draft' });
    expect(remote()).toHaveLength(1); // held there, so its video is kept
    now += 72 * 60 * MIN;
    await publish.tick();
    expect((await save(at(60))).body.post.status).toBe('scheduled');
  });

  it('posts now only when told to, and deletes there as well as here', async () => {
    expect((await save({ kind: 'now' })).body.post.status).toBe('processing');
    expect(remote()[0].scheduled_at).toBeNull();
    const b = 'post-bbbb-2222';
    await save(at(60), {}, null, b);
    await request(app).delete(`/api/publish/posts/${b}`).set(auth);
    expect(await one(b)).toBeUndefined();
    expect(remote().map((p) => p.id)).toEqual(['sp_1']);
  });

  it('keeps a post when Post for Me can’t be reached to delete it', async () => {
    await save(at(60));
    pfm.state.mode = 'down';
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect((await request(app).delete(`/api/publish/posts/${ID}`).set(auth)).status).toBe(502);
    err.mockRestore();
    expect((await one()).status).toBe('scheduled');
  });
});
