import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { openDb, type DB } from '../src/db';
import { createApp } from '../src/app';
import { buildMcpServer } from '../src/mcp';
import { createSocial, type Social } from '../src/social';
import { probe } from '../src/social/mp4';
import type { Job, PlatformApi } from '../src/social/platforms';

const MIN = 60_000, HOUR = 60 * MIN, FILE = path.join(__dirname, 'files/short.mp4'), FILM = fs.readFileSync(FILE), STILL = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(500, 1)]);
let db: DB, social: Social, app: ReturnType<typeof createApp>, now: number, auth: { Authorization: string }, acc: string, notes: any[], sent: Buffer[], tool: (name: string, args?: object) => Promise<string>;
const api: PlatformApi = {
  platform: 'bluesky', password: async (c, handle) => [{ remoteId: `did:${handle}`, name: handle, handle, photo: null, tokens: { access: 'x', refresh: 'y', expiresAt: c.now() + 9e11, scopes: [] } }],
  async publish(j: Job) { const id = await j.commit(async () => { sent.push(fs.readFileSync(j.media[0].file())); return `r${sent.length}`; }); return { done: true, remoteId: id }; }, settle: async () => 'absent', canStats: () => false,
};
const studio = async (a = auth) => (await request(app).get('/api/social').set(a)).body, wait = async (ms: number) => { now += ms; await social.tick(); };
const signup = async (email: string) => ({ Authorization: `Bearer ${(await request(app).post('/api/auth/signup').send({ email, password: 'correct horse battery', tz: 'Australia/Sydney' })).body.token}` });
/** what an assistant does with the address it is given */
async function bring(name = 'Lola.mp4', body = FILM, claim = body.length) { const t = await tool('add_social_video', { file_name: name, size_bytes: claim }), id = /Media id: (\S+)/.exec(t)?.[1]; if (!id) return { t, id: '', at: '', r: null as any }; const at = new URL(/curl -sS -T FILE "([^"]+)"/.exec(t)![1]).pathname, r = await request(app).put(at).send(body); return { t, id, at, r }; }
const ago = (d: number, h: number) => { const t = new Date(now + d * 24 * HOUR); return { suggested_date: t.toISOString().slice(0, 10), suggested_time: `${String(h).padStart(2, '0')}:00` }; };
const draft = (media: string[], f: object = {}) => tool('draft_social_post', { text: 'Kumusta', account_ids: [acc], media_ids: media, ...ago(1, 18), ...f });
const waiting = async () => (await studio()).posts.filter((p: any) => p.by === 'assistant' && p.status === 'draft');
const approve = (ps: any[], a = auth) => request(app).post('/api/social/posts/approve').set(a).send({ items: ps.map((p) => ({ id: p.id, updatedAt: p.updatedAt })) });

beforeEach(async () => {
  // the assistant's tools go by the real clock, so these tests start from it
  now = Date.now(); notes = []; sent = []; db = openDb(':memory:');
  social = createSocial(db, { dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'margin-as-')), publicUrl: 'https://margin.test', now: () => now, notify: async (_u, n) => { notes.push(n); }, apis: { bluesky: api }, mediaMb: 1, freeBytes: () => 1e10 }); app = createApp({ db, social, allowSignup: true, publicUrl: 'https://margin.test' });
  auth = await signup('me@example.com'); acc = (await request(app).post('/api/social/password/bluesky').set(auth).send({ handle: 'n.test', password: 'abcd-efgh' })).body.accounts[0].id;
  const u = db.prepare('SELECT id, email, tz, locale FROM users').get() as any, client = new Client({ name: 't', version: '1' }), [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([buildMcpServer(db, u, 'https://margin.test', social).connect(a), client.connect(b)]);
  tool = async (name, args = {}) => ((await client.callTool({ name, arguments: args as any })).content as any)[0].text;
});

describe('a video from an assistant', () => {
  it('arrives through a one-time address, and the server measures it itself', async () => {
    const v = await bring(); expect(v.r.status).toBe(200); expect(v.r.body).toEqual({ media_id: v.id, ready: true, got: FILM.length, of: FILM.length, width: 270, height: 480, seconds: expect.closeTo(4, 0) });
    expect((await request(app).put(`${v.at}/still`).send(STILL)).status).toBe(200); const m = (await studio()).media[0]; expect(m).toMatchObject({ id: v.id, name: 'Lola.mp4', kind: 'video', ready: true, width: 270, height: 480 }); expect(m.poster).toBeTruthy(); expect((await request(app).get(new URL(m.url, 'https://x').pathname)).body.equals(FILM)).toBe(true);
  });
  it('can’t be swapped for another once it is in', async () => {
    const v = await bring(); await request(app).put(`${v.at}/still`).send(STILL); const other = Buffer.from(FILM); other[FILM.length - 9] ^= 255;
    expect((await request(app).put(v.at).send(other)).status).toBe(409); expect((await request(app).put(`${v.at}?at=${FILM.length}`).send(other)).status).toBe(409); await request(app).put(`${v.at}/still`).send(Buffer.concat([STILL, STILL]));
    const m = (await studio()).media[0]; expect((await request(app).get(new URL(m.url, 'https://x').pathname)).body.equals(FILM)).toBe(true); expect((await request(app).get(new URL(m.poster, 'https://x').pathname)).body.equals(STILL)).toBe(true);
  });
  it('carries on after a cut-off upload', async () => {
    const t = await tool('add_social_video', { file_name: 'a.mp4', size_bytes: FILM.length }), at = new URL(/-T FILE "([^"]+)"/.exec(t)![1]).pathname; await request(app).put(at).send(FILM.subarray(0, 3000)); const s = (await request(app).get(at)).body; expect(s).toMatchObject({ ready: false, got: 3000, of: FILM.length });
    expect((await request(app).put(at).send(FILM)).status).toBe(409); expect((await request(app).put(`${at}?at=3000`).send(FILM.subarray(3000))).body.ready).toBe(true);
  });
  it('refuses what it shouldn’t take', async () => {
    expect((await bring('a.mp4', Buffer.alloc(4000, 1))).r.status).toBe(400); expect((await bring('a.mp4', FILM, FILM.length - 10)).r.status).toBe(400); expect((await bring('big.mp4', FILM, 5e6)).t).toContain('isn’t room'); expect((await studio()).media.length).toBe(0);
    const v = await bring('b.mp4'), [id, until, sig] = v.at.split('/').pop()!.split('.'), w = await bring('c.mp4');
    for (const bad of [`${id}.${until}.${sig.slice(0, -2)}xx`, `${w.id}.${until}.${sig}`, `${id}.${(now + 9 * HOUR).toString(36)}.${sig}`, id, '..', 'x']) expect([404, 410]).toContain((await request(app).get(`/api/social/in/${bad}`)).status);
    now += 2 * HOUR; expect((await request(app).get(v.at)).status).toBe(410); expect((await request(app).put(v.at).send(FILM)).status).toBe(410);
  });
  it('opens nothing else with the address', async () => { const v = await bring(), token = v.at.split('/').pop()!; expect((await request(app).get(`/api/social/file/${token}/media.mp4`)).status).toBe(404); const m = (await studio()).media[0]; expect((await request(app).put(`/api/social/in/${m.url.split('/')[4]}`).send(FILM)).status).toBe(410); expect((await request(app).delete(v.at)).status).toBe(401); });
  it('says when a file may be refused or is cut off', () => { const f = path.join(os.tmpdir(), `cut-${now}.mp4`); fs.writeFileSync(f, FILM.subarray(0, FILM.length - 50)); expect(probe(f).cut).toBe(true); expect(probe(FILE)).toMatchObject({ video: 'avc1', audio: 'mp4a', cut: false }); fs.writeFileSync(f, Buffer.alloc(900, 255)); expect(probe(f)).toMatchObject({ width: null, duration: null }); });
});

describe('waiting for an OK', () => {
  it('goes out at its time only after a person approves it, with that very video', async () => {
    const v = await bring(), t = await draft([v.id]); expect(t).toContain('https://margin.test/studio/approve'); expect(t).toContain('won’t go out without it'); const [p] = await waiting(); expect(p.media).toEqual([v.id]);
    expect((await approve([p])).body).toMatchObject({ approved: [p.id], held: [] }); expect(sent.length).toBe(0); await wait(Date.parse(p.scheduledAt) - now - MIN); expect(sent.length).toBe(0); await wait(2 * MIN); expect(sent.length).toBe(1); expect(sent[0].equals(FILM)).toBe(true); await wait(HOUR); expect(sent.length).toBe(1);
  });
  it('never goes out without one', async () => { await draft([(await bring()).id]); for (let i = 0; i < 30; i++) await wait(2 * HOUR); expect(sent.length).toBe(0); expect((await waiting()).length).toBe(1); expect((await approve(await waiting())).body.held[0].error).toContain('time has passed'); });
  it('approves only what was on the screen', async () => {
    await draft([(await bring()).id]); const [p] = await waiting(); const { id, status: _s, scheduledAt, tz, seriesId: _i, by: _b, deliveries: _d, createdAt: _c, updatedAt, ...content } = p;
    await request(app).put(`/api/social/posts/${id}`).set(auth).send({ content: { ...content, text: 'Something else' }, when: { kind: 'draft', at: scheduledAt }, tz, updatedAt }).expect(200);
    const r = await approve([p]); expect(r.body.approved).toEqual([]); expect(r.body.held[0].error).toContain('changed somewhere else'); expect((await studio()).posts[0]).toMatchObject({ status: 'draft', by: 'person' });
  });
  it('approves the good ones and holds the rest', async () => {
    const v = await bring(); await draft([v.id], { text: 'One' }); await draft([v.id], { text: 'x'.repeat(900), ...ago(1, 19) }); const ps = await waiting(), r = await approve(ps); expect(r.body.approved.length).toBe(1); expect(r.body.held[0].error).toContain('too long'); expect((await waiting()).length).toBe(1);
  });
  it('can’t be approved by anyone else, or with an assistant’s key', async () => {
    await draft([(await bring()).id]); const ps = await waiting(), other = await signup('b@example.com'), key = (await request(app).post('/api/tokens').set(auth).send({ kind: 'mcp', name: 'k' })).body.token; expect((await approve(ps, other)).body.approved).toEqual([]); expect((await approve(ps, { Authorization: `Bearer ${key}` })).status).toBe(401); expect((await waiting()).length).toBe(1);
  });
  it('sends one message for a batch, then one reminder near the time', async () => {
    const v = await bring(); for (let i = 0; i < 3; i++) await draft([v.id], { text: `Post ${i}`, ...ago(2, 10 + i) }); await wait(1000); expect(notes.length).toBe(0); await wait(20_000); expect(notes).toEqual([expect.objectContaining({ title: '3 posts are waiting for your OK', url: '/studio/approve', tag: 'social:approve' })]); await wait(MIN); expect(notes.length).toBe(1);
    const p = (await waiting()).sort((a: any, b: any) => a.scheduledAt.localeCompare(b.scheduledAt))[0]; await wait(Date.parse(p.scheduledAt) - now - 90 * MIN); expect(notes.at(-1).title).toContain('still need'); const n = notes.length; await wait(61 * MIN); expect(notes.length).toBe(n);
  });
  it('tells the assistant what is missing', async () => {
    expect(await draft(['nope'])).toContain('isn’t in the library'); const t = await tool('add_social_video', { file_name: 'a.mp4', size_bytes: 500 }); expect(await draft([/Media id: (\S+)/.exec(t)![1]])).toContain('hasn’t finished'); expect(await tool('draft_social_post', { text: 'No time', account_ids: [acc] })).toContain('no time yet'); await wait(MIN); expect(notes.length).toBe(0);
  });
});
