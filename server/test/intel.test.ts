import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { newChannel } from '@margin/shared';
import { openDb, type DB } from '../src/db';
import { createApp } from '../src/app';
import { buildMcpServer } from '../src/mcp';
import { createSocial, type Social } from '../src/social';
import { FetchProblem } from '../src/public-fetch';
import { aiBase } from '../src/intel/ai';
import { readHandle } from '../src/intel/creators';
import { readFeed, readGoogle, readMastodon, readWikipedia } from '../src/intel/read';

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR, T0 = Date.parse('2027-01-01T20:00:00Z'); // 7am in Sydney
const rss = (l: [string, string, number][]) => `<?xml version="1.0"?><rss version="2.0"><channel><title>N</title>${l.map(([t, u, at]) => `<item><title><![CDATA[${t}]]></title><link>${u}</link><pubDate>${new Date(at).toUTCString()}</pubDate></item>`).join('')}</channel></rss>`;
const google = (l: [string, string, string?][]) => `<rss version="2.0"><channel>${l.map(([t, n, news]) => `<item><title>${t}</title><ht:approx_traffic>${n}</ht:approx_traffic><pubDate>${new Date(now).toUTCString()}</pubDate>${news ? `<ht:news_item><ht:news_item_title>${news}</ht:news_item_title><ht:news_item_url>https://news.test/${encodeURIComponent(t)}</ht:news_item_url><ht:news_item_source>Test News</ht:news_item_source></ht:news_item>` : ''}</item>`).join('')}</channel></rss>`;

let db: DB, app: ReturnType<typeof createApp>, social: Social, now: number, notes: any[], asked: string[], calls: { url: string; body: any; auth: string | null }[], auth: { Authorization: string }, dir: string;
let trends: [string, string, string?][], down: Set<string>, reply: (url: URL, body: any) => { status?: number; json?: any } | null;
const read = async (u: string) => {
  asked.push(u);
  const h = new URL(u).hostname;
  if (down.has(h)) throw new FetchProblem('status', 'The site answered with error 503.', 503);
  if (h === 'trends.google.com') return google(u.endsWith('PH') ? trends : [['ashes test', '500+', 'Ashes test begins']]);
  if (h === 'wikimedia.org' && u.includes('top-per-country')) return JSON.stringify({ items: [{ articles: [{ article: 'Main_Page', project: 'en.wikipedia', views_ceil: 9e6 }, { article: 'Sinulog', project: 'en.wikipedia', views_ceil: 4200 }] }] });
  if (h === 'wikimedia.org') return JSON.stringify({ items: Array.from({ length: 400 }, (_, i) => ({ timestamp: new Date(now - (400 - i) * DAY).toISOString().slice(0, 10).replace(/-/g, '') + '00', views: 900 + new Date(now - (400 - i) * DAY).getUTCDay() * 10 })) });
  if (h.endsWith('wikipedia.org')) { const q = new URL(u).searchParams.get('gsrsearch')!; return JSON.stringify({ query: { pages: [{ title: q[0].toUpperCase() + q.slice(1), index: 1, langlinks: [{ lang: 'es' }] }] } }); }
  if (h === 'public.api.bsky.app') return JSON.stringify({ trends: [] });
  if (h === 'mastodon.social') return '[]';
  if (h === 'hn.algolia.com') return JSON.stringify({ hits: [] });
  return rss([['Rice price rises in Manila', `https://${h}/rice`, now - HOUR], ['A cat sat', `https://${h}/cat`, now - HOUR]]);
};
const net = async (u: string, init: RequestInit) => {
  const url = new URL(u), body = typeof init.body === 'string' ? (() => { try { return JSON.parse(init.body as string); } catch { return init.body; } })() : null; calls.push({ url: u, body, auth: (init.headers as any).Authorization ?? (init.headers as any)['x-api-key'] ?? null });
  const r = reply(url, body) ?? { json: {} };
  return new Response(JSON.stringify(r.json ?? {}), { status: r.status ?? 200 });
};
const signup = async (email: string) => ({ Authorization: `Bearer ${(await request(app).post('/api/auth/signup').send({ email, password: 'correct horse battery', tz: 'Australia/Sydney' })).body.token}` });
const go = async (m: 'get' | 'post' | 'put' | 'delete', p: string, body?: object, a = auth) => { const r = request(app)[m](`/api/social/intel${p}`).set(a); return body ? r.send(body) : r; };
const { id: _i, createdAt: _c, updatedAt: _u, ...base } = newChannel('x', 'x');
const CH = 'channel-1', stats = { ...base, name: 'StatsPh', keywords: ['rice', 'inflation'], pillars: ['Prices'], languages: ['tl'] };
const settle = async () => { for (let i = 0; i < 6; i++) { await social.intel.drain(40); now += MIN; } };
const connect = (platform: string, id = 'acc-1') => { const u = (db.prepare('SELECT id FROM users LIMIT 1').get() as any).id; const sealed = (social as any).accounts; db.prepare(`INSERT INTO social_accounts (id,user_id,platform,remote_id,name,handle,scopes,access,created_at) VALUES (?,?,?,?,?,?,'instagram_manage_insights',?,?)`).run(id, u, platform, 'r1', 'Noynoy Films', 'noynoy', sealed.ctx && vaultSeal(id), new Date(now).toISOString()); };
let vaultSeal: (id: string) => string;

beforeEach(async () => {
  now = T0; notes = []; asked = []; calls = []; down = new Set(); reply = () => null; trends = [['rice price', '2000+', 'Rice price hits new high'], ['wizards vs spurs', '5000+']];
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'margin-intel-')); db = openDb(':memory:');
  const { createVault } = await import('../src/social/vault'); const vault = createVault(dir); vaultSeal = (id) => vault.seal('TOKEN', `access:${id}`);
  social = createSocial(db, { dataDir: dir, publicUrl: 'https://margin.test', now: () => now, notify: async (_u, n) => { notes.push(n); }, fetch: net, read });
  app = createApp({ db, social, allowSignup: true, publicUrl: 'https://margin.test' }); auth = await signup('me@example.com');
});

describe('reading', () => {
  it('reads nothing until there’s a channel, then every source once', async () => {
    await social.intel.drain(40); expect(asked).toEqual([]);
    expect((await go('put', `/channels/${CH}`, stats)).status).toBe(200); await settle();
    const d = (await go('get', '')).body; expect(d.sources.length).toBeGreaterThan(12); expect(d.sources.every((s: any) => s.okAt && !s.error)).toBe(true);
    expect(asked.filter((u) => u.includes('geo=PH'))).toHaveLength(1);
  });
  it('carries on when a source is down, tries less and less often, and says so once', async () => {
    down.add('www.rappler.com'); await go('put', `/channels/${CH}`, stats);
    for (let i = 0; i < 60; i++) { await social.intel.drain(40); now += 30 * MIN; }
    const n = asked.filter((u) => u.includes('rappler')).length, ok = asked.filter((u) => u.includes('philstar')).length; expect(n).toBeLessThan(ok / 2); expect(n).toBeGreaterThan(3);
    const d = (await go('get', '')).body; expect(d.alerts.filter((a: any) => a.kind === 'source')).toHaveLength(1); expect(d.sources.find((s: any) => s.name === 'Rappler').error).toMatch(/503/);
    down.clear(); now += DAY; await settle(); expect((await go('get', '')).body.sources.find((s: any) => s.name === 'Rappler')).toMatchObject({ error: null, fails: 0 });
  });
  it('a restart carries on where it was', async () => { await go('put', `/channels/${CH}`, stats); await settle(); const before = asked.length; const again = createSocial(db, { dataDir: dir, now: () => now, fetch: net, read }); await again.intel.drain(40); expect(asked.slice(before).filter((u) => u.includes('geo='))).toEqual([]); });
  it('understands each feed, and refuses what isn’t one', () => {
    expect(readGoogle(google([['a &amp; b', '20,000+', 'N &#8217;s']]))[0]).toMatchObject({ title: 'a & b', value: 20000, refs: [{ title: 'N ’s' }] }); expect(() => readGoogle('<html>')).toThrow();
    expect(readWikipedia(JSON.stringify({ items: [{ articles: [{ article: 'Special:Search', project: 'en.wikipedia', views_ceil: 1 }, { article: 'José_Rizal', project: 'tl.wikipedia', views_ceil: 300 }, { article: 'X', project: 'de.wikipedia', views_ceil: 9 }] }] })).map((x) => x.title)).toEqual(['José Rizal']);
    expect(readMastodon(JSON.stringify([{ name: 'FensterFreitag', history: [{ uses: '10' }, { uses: '100' }] }]), 43200_000)[0]).toMatchObject({ title: 'Fenster Freitag', value: 60 });
    expect(readFeed('<feed><entry><title>Hi</title><link rel="alternate" href="https://a.b/1"/><updated>2026-01-01T00:00:00Z</updated></entry></feed>', T0)).toEqual([{ title: 'Hi', url: 'https://a.b/1', at: Date.parse('2026-01-01') }]); expect(() => readFeed('{"a":1}', T0)).toThrow(/RSS/);
  });
  it('a hostile feed can’t stall it', () => { const t = Date.now(); try { readFeed('<rss>' + '<item>'.repeat(200_000), T0); readFeed('<rss>' + '<item><title>'.repeat(50_000) + '</item>', T0); } catch { /* fine */ } expect(Date.now() - t).toBeLessThan(1500); });
  it('own feeds: public https only', async () => {
    await go('put', `/channels/${CH}`, stats);
    for (const url of ['http://a.test/feed', 'https://127.0.0.1/x', 'https://localhost/x', 'https://u:p@a.test/', 'file:///etc/passwd']) expect((await go('post', '/sources', { url, name: '', region: 'PH' })).status).toBe(400);
    const r = await go('post', '/sources', { url: 'https://my.test/feed', name: 'Mine', region: 'PH' }); expect(r.body.sources.find((s: any) => s.name === 'Mine').own).toBe(true);
  });
});

describe('openings and ideas', () => {
  beforeEach(async () => { await go('put', `/channels/${CH}`, stats); await settle(); });
  it('ranks what fits the channel first, with reasons, and hides nothing it doesn’t know', async () => {
    const d = (await go('get', `/discover?channel=${CH}`)).body, top = d.topics[0]; expect(top.title).toMatch(/rice price/i); expect(top.scores.opportunity.parts.length).toBeGreaterThan(2); expect(top.scores.viral.missing.join()).toMatch(/retention/);
    expect(d.topics.find((t: any) => t.title === 'wizards vs spurs').scores.opportunity.value).toBeLessThanOrEqual(25);
  });
  it('suggests each subject once, and says when there’s no more', async () => {
    const a = (await go('post', '/recommend', { channelId: CH })).body; expect(a.made.length).toBeGreaterThan(0); expect(a.made.length).toBeLessThan(10); expect(a.note).toMatch(/Only \d/);
    const i = a.ideas[0]; expect(i.brief.script).toBe(''); expect(i.brief.refs.length).toBeGreaterThan(0); expect(i.score.why.length).toBeGreaterThan(0);
    expect((await go('post', '/recommend', { channelId: CH })).body.made).toEqual([]);
    for (const id of a.made) await go('delete', `/ideas/${id}`); expect((await go('post', '/recommend', { channelId: CH })).body.made).toEqual([]); // turned down stays turned down
  });
  it('growth shows up over time', async () => {
    for (const n of ['5000+', '20000+', '50000+']) { trends = [['rice price', n, 'Rice price hits new high']]; now += 65 * MIN; await settle(); }
    const t = (await go('get', `/discover?channel=${CH}`)).body.topics.find((x: any) => x.title === 'rice price'); expect(t.scores.stage).toBe('breakout'); expect(t.readings.filter((r: any) => r.source === 'google').length).toBeGreaterThanOrEqual(4);
    expect(notes.some((n) => /rice price.*breakout/i.test(n.title))).toBe(true); const before = notes.length; now += 65 * MIN; await settle(); expect(notes.length).toBe(before); // told once
  });
  it('becomes a note, a task with its dates, and a draft post, once each, and never posts', async () => {
    const id = (await go('post', '/ideas', { channelId: CH, subject: 'Rice in Tangub' })).body.idea.id; await go('put', `/ideas/${id}`, { publishOn: '2027-01-08', due: '2027-01-05', brief: { caption: 'Bigas!', script: 'Isa. Dalawa.' } });
    const n = (await go('post', `/ideas/${id}/note`)).body.idea, t = (await go('post', `/ideas/${id}/task`, {})).body.idea, p = (await go('post', `/ideas/${id}/post`)).body.idea; expect([n.noteId, t.taskId, p.postId].every(Boolean)).toBe(true);
    expect((await go('post', `/ideas/${id}/note`)).body.idea.noteId).toBe(n.noteId); expect((await go('post', `/ideas/${id}/post`)).body.idea.postId).toBe(p.postId);
    const sync = (await request(app).get('/api/sync/pull?since=0').set(auth)).body.records, task = sync.find((r: any) => r.kind === 'task').data; expect(task).toMatchObject({ date: '2027-01-05', deadline: '2027-01-08' }); expect(JSON.stringify(sync.find((r: any) => r.kind === 'note').data.blocks)).toMatch(/Dalawa/);
    const posts = (await request(app).get('/api/social').set(auth)).body.posts; expect(posts).toHaveLength(1); expect(posts[0]).toMatchObject({ status: 'draft', text: 'Bigas!' });
    await go('put', `/ideas/${id}`, { due: '2027-01-06' }); expect((await request(app).get('/api/sync/pull?since=0').set(auth)).body.records.filter((r: any) => r.kind === 'task').pop().data.date).toBe('2027-01-06');
  });
  it('follows its post: scheduled, published, then the result', async () => {
    const i = (await go('post', '/ideas', { channelId: CH, subject: 'Rice' })).body.idea; const post = (await go('post', `/ideas/${i.id}/post`)).body.idea.postId; connect('tiktok'); const u = (db.prepare('SELECT id FROM users').get() as any).id, stage = async () => (await go('get', '')).body.ideas.find((x: any) => x.id === i.id);
    db.prepare(`UPDATE social_posts SET status='scheduled' WHERE id=?`).run(post); expect((await stage()).stage).toBe('scheduled'); db.prepare(`UPDATE social_posts SET status='posted' WHERE id=?`).run(post); expect((await stage()).stage).toBe('published');
    db.prepare(`INSERT INTO social_deliveries (id,post_id,user_id,account_id,platform,name,status,next_at,remote_id) VALUES ('d',?,?,'acc-1','tiktok','N','posted',0,'vid')`).run(post, u); const put = db.prepare(`INSERT INTO social_items VALUES ('acc-1',?,null,'x',?,?,'now')`); for (const [k, v] of [['vid', 3000], ['a', 1000], ['b', 1000], ['c', 900]] as const) put.run(k, now - 3 * DAY, JSON.stringify({ views: v }));
    const r = await stage(); expect(r.stage).toBe('analysis'); expect(r.result.views).toBe(3000); expect(r.result.lift).toBeCloseTo(3, 1);
  });
  it('makes other formats and adapts for another channel', async () => {
    await go('put', '/channels/channel-2', { ...stats, name: 'Other', languages: ['en'], format: 'carousel' }); const id = (await go('post', '/ideas', { channelId: CH, subject: 'Rice' })).body.idea.id, r = (await go('post', `/ideas/${id}/copy`, { kind: 'shorts' })).body; expect(r.made).toHaveLength(5); expect(r.ideas.filter((i: any) => i.parentId === id)).toHaveLength(5);
    const two = (await go('post', `/ideas/${id}/copy`, { channelId: 'channel-2' })).body; expect(two.ideas.find((i: any) => i.id === two.made[0])).toMatchObject({ channelId: 'channel-2', brief: { lang: 'en', format: 'carousel' } });
  });
  it('writes the daily report by itself in the morning, once, and it becomes a note', async () => {
    now = Date.parse('2027-01-02T18:50:00Z'); await settle(); const d = (await go('get', '')).body, mine = d.reports.filter((r: any) => r.date === '2027-01-03'); expect(mine).toHaveLength(1); expect(mine[0].sections[0].title).toBe('What to make'); expect(d.alerts.some((a: any) => a.kind === 'report')).toBe(true); expect((await go('post', `/reports/${mine[0].id}/note`)).body.noteId).toMatch(/^n_/);
    expect((await go('post', '/reports', { channelId: CH, kind: 'weekly' })).body.report.sections[0].note).toMatch(/Nothing was posted/);
  });
  it('looks a subject up over a year, and keeps the forecast to check', async () => {
    const d = (await go('get', `/discover?channel=${CH}`)).body.topics.find((t: any) => t.title === 'rice price'); await go('post', `/topics/${d.id}/look`); const t = (await go('get', `/topics/${d.id}?channel=${CH}`)).body; expect(t.history.days.length).toBe(90); expect(t.forecast.points).toHaveLength(14); expect(t.forecast.evergreen).toBe(true);
    expect((await go('get', '')).body.accuracy.checked).toBe(0); now += 9 * DAY; await go('post', `/topics/${d.id}/look`); expect((await go('get', '')).body.accuracy).toMatchObject({ checked: 1, inside: 1 });
  });
});

describe('creators', () => {
  const vids = (n: number, big = 0) => Array.from({ length: n }, (_, i) => ({ creator: 'Ana', platform: 'tiktok', title: `Video ${i}`, url: `https://www.tiktok.com/@ana/video/${i}`, date: new Date(now - (i + 3) * DAY).toISOString(), views: i === 0 && big ? big : 5000 }));
  beforeEach(async () => { await go('put', `/channels/${CH}`, stats); });
  it('imports figures and finds the 100× post', async () => {
    const r = (await go('post', '/import', { text: JSON.stringify(vids(9, 500_000)), channels: [CH] })).body; expect([r.imported, r.skipped]).toEqual([9, 0]); expect((await go('get', '/posts')).body.outliers[0].multiple).toBe(100); await settle(); expect(notes.some((n) => /Ana has a 100× post/.test(n.title))).toBe(true);
    await go('post', '/import', { text: JSON.stringify(vids(9, 500_000)), channels: [CH] }); expect((await go('get', '')).body.creators).toHaveLength(1); expect((await go('post', '/import', { text: 'hello there', channels: [] })).status).toBe(400);
  });
  it('shows YouTube’s numbers as they are, and works nothing out from them without YouTube’s approval', async () => {
    connect('youtube'); reply = (u) => u.pathname.endsWith('/channels') ? { json: { items: [{ id: 'UC1', snippet: { title: 'Rival' }, statistics: { subscriberCount: '900' }, contentDetails: { relatedPlaylists: { uploads: 'UU1' } } }] } } : u.pathname.endsWith('/playlistItems') ? { json: { items: Array.from({ length: 9 }, (_, i) => ({ contentDetails: { videoId: `v${i}` } })) } } : u.pathname.endsWith('/videos') ? { json: { items: Array.from({ length: 9 }, (_, i) => ({ id: `v${i}`, snippet: { title: 'Rice', publishedAt: new Date(now - (i + 3) * DAY).toISOString() }, statistics: { viewCount: i ? '1000' : '90000' }, contentDetails: { duration: 'PT45S' } })) } } : null;
    const r = (await go('post', '/creators', { who: 'https://www.youtube.com/@rival', platform: null, channels: [] })).body; expect(r.creators[0]).toMatchObject({ name: 'Rival', raw: true, stats: null, gained: null }); const p = (await go('get', '/posts')).body; expect(p.outliers).toEqual([]); expect(p.posts[0].metrics.views).toBe(90000);
    expect(calls[0].url).toContain('forHandle=%40rival'); expect(calls.every((c) => c.auth === 'Bearer TOKEN')).toBe(true); expect(r.usage.find((x: any) => x.provider === 'youtube').units).toBe(3);
    await go('put', '/limits', { dayUsd: 1, monthUsd: 5, ytDerived: true }); expect((await go('get', '/posts')).body.outliers[0].multiple).toBe(90);
    now += 31 * DAY; reply = () => ({ status: 500 }); for (let i = 0; i < 3; i++) { social.intel.tidy(); now += 13 * HOUR; } expect((await go('get', '/posts')).body.posts).toEqual([]); // YouTube's 30 days
  });
  it('asks Instagram again without view counts if it won’t give them', async () => {
    connect('instagram'); reply = (u) => u.searchParams.get('fields')?.includes('view_count') ? { status: 400, json: { error: { code: 100, message: '(#100) Tried accessing nonexisting field (view_count)' } } } : { json: { business_discovery: { id: '9', username: 'ben', name: 'Ben', followers_count: 50, media: { data: [{ id: 'm', caption: 'Hi', timestamp: new Date(now - DAY).toISOString(), permalink: 'https://www.instagram.com/p/x/', media_type: 'IMAGE', like_count: 4 }] } } } };
    const r = (await go('post', '/creators', { who: 'instagram.com/ben', platform: null, channels: [] })).body; expect(r.creators[0]).toMatchObject({ name: 'Ben', followers: 50, raw: false });
  });
  it('limits searches to what YouTube allows, and remembers an answer for an hour', async () => {
    connect('youtube'); reply = () => ({ json: { items: [] } }); await go('get', '/youtube/search?q=rice'); await go('get', '/youtube/search?q=rice'); expect(calls.filter((c) => c.url.includes('/search'))).toHaveLength(1);
    const u = (db.prepare('SELECT id FROM users').get() as any).id; db.prepare(`UPDATE intel_usage SET calls=90 WHERE provider='youtube-search' AND user_id=?`).run(u); expect((await go('get', '/youtube/search?q=corn')).status).toBe(429);
  });
  it('reads links and handles, and is honest about platforms that don’t share', async () => {
    expect([readHandle('https://youtube.com/@Ana', null), readHandle('www.instagram.com/ana/reels', null), readHandle('https://bsky.app/profile/a.bsky.social', null), readHandle('ana', 'youtube'), readHandle('https://evil.test/@ana', 'youtube'), readHandle('https://youtube.com/watch?v=1', null)]).toEqual([{ platform: 'youtube', handle: '@Ana' }, { platform: 'instagram', handle: 'ana' }, { platform: 'bluesky', handle: 'a.bsky.social' }, { platform: 'youtube', handle: '@ana' }, null, null]);
    expect((await go('post', '/creators', { who: 'ana', platform: 'tiktok', channels: [] })).body.error).toMatch(/doesn’t share/); expect((await go('post', '/creators', { who: '@ana', platform: 'youtube', channels: [] })).body.error).toMatch(/Connect one of your own/);
  });
});

describe('AI', () => {
  const answer = { concept: 'C', titles: ['T1', 'T2'], hooks: ['H1', 'H2'], script: 'S', voiceover: 'S', scenes: [{ shot: 'x' }], thumbnails: ['th'], caption: 'cap', check: ['fact'] };
  const local = { name: 'Local', base: 'https://ai.test/v1/', model: 'm', secret: 'SECRET-KEY', priceIn: 1, priceOut: 2, active: true };
  let id: string;
  beforeEach(async () => { await go('put', `/channels/${CH}`, stats); id = (await go('post', '/ideas', { channelId: CH, subject: 'Rice' })).body.idea.id; });
  it('works without any AI, and says what to do', async () => { const r = await go('post', `/ideas/${id}/write`); expect(r.status).toBe(409); expect(r.body.error).toMatch(/connected assistant/); expect(calls).toEqual([]); });
  it('fills in a brief, counts the cost, and never shows the key', async () => {
    await go('put', '/ai/provider-1', local); reply = () => ({ json: { choices: [{ message: { content: '```json\n' + JSON.stringify(answer) + '\n```' } }], usage: { prompt_tokens: 1000, completion_tokens: 2000 } } }); await go('put', '/limits', { dayUsd: 1, monthUsd: 5, ytDerived: false });
    const r = (await go('post', `/ideas/${id}/write`)).body; expect(r.idea).toMatchObject({ by: 'ai', brief: { script: 'S', caption: 'cap', lang: 'tl' } }); expect(r.usd).toBeCloseTo(0.005); expect(calls[0]).toMatchObject({ url: 'https://ai.test/v1/chat/completions', auth: 'Bearer SECRET-KEY' }); expect(JSON.stringify(r)).not.toContain('SECRET'); expect(JSON.stringify(db.prepare('SELECT * FROM intel_ai').all())).not.toContain('SECRET');
    expect((await go('put', '/ai/provider-1', { ...local, secret: null, base: 'https://thief.test/v1' })).status).toBe(400); // the key stays with its address
  });
  it('stops at the limit before spending, and falls back to one that’s free', async () => {
    await go('put', '/ai/provider-1', { ...local, priceIn: 100, priceOut: 500 }); await go('put', '/limits', { dayUsd: 0.5, monthUsd: 5, ytDerived: false }); const r = await go('post', `/ideas/${id}/write`); expect(r.status).toBe(409); expect(r.body.error).toMatch(/spending limit/); expect(calls).toEqual([]);
    await go('put', '/ai/provider-2', { ...local, name: 'Home', base: 'http://localhost:11434/v1', secret: null, priceIn: 0, priceOut: 0 }); reply = () => ({ json: { choices: [{ message: { content: JSON.stringify(answer) } }] } }); expect((await go('post', `/ideas/${id}/write`)).body.provider).toBe('Home'); expect(calls[0].auth).toBeNull();
  });
  it('moves on when one fails, and keeps the old words if nobody can', async () => {
    await go('put', '/ai/provider-1', { ...local, priceIn: 0, priceOut: 0 }); await go('put', '/ai/provider-2', { ...local, name: 'Second', base: 'https://two.test/v1', priceIn: 0, priceOut: 0 }); reply = (u) => u.hostname === 'ai.test' ? { status: 500 } : { json: { choices: [{ message: { content: JSON.stringify(answer) } }] } };
    expect((await go('post', `/ideas/${id}/write`)).body.provider).toBe('Second'); reply = () => ({ json: { choices: [{ message: { content: 'sorry' } }] } }); expect((await go('post', `/ideas/${id}/write`)).status).toBe(502); expect((await go('get', '')).body.ideas[0].brief.script).toBe('S');
  });
  it('doesn’t lose an edit made while it was writing', async () => {
    await go('put', '/ai/provider-1', { ...local, priceIn: 0, priceOut: 0 }); reply = () => { db.prepare(`UPDATE intel_ideas SET data=json_set(data,'$.notes','mine') WHERE id=?`).run(id); return { json: { choices: [{ message: { content: JSON.stringify(answer) } }] } }; }; await go('post', `/ideas/${id}/write`); expect((await go('get', '')).body.ideas[0]).toMatchObject({ notes: 'mine', brief: { script: 'S' } });
  });
  it('only takes sensible addresses', () => { expect(aiBase('https://a.b/v1/chat/completions')).toBe('https://a.b/v1'); expect(aiBase('http://192.168.1.5:1234/v1')).toBe('http://192.168.1.5:1234/v1'); for (const u of ['http://a.b/v1', 'ftp://a.b', 'https://x:y@a.b', 'hello']) expect(() => aiBase(u)).toThrow(); });
});

describe('privacy and care', () => {
  it('another person on the server sees and changes nothing of yours', async () => {
    await go('put', `/channels/${CH}`, stats); await settle(); const mine = (await go('post', '/ideas', { channelId: CH, subject: 'Rice' })).body.idea, other = await signup('you@example.com'), o = (await go('get', '', undefined, other)).body; expect([o.channels, o.ideas, o.sources, o.creators, o.alerts]).toEqual([[], [], [], [], []]);
    expect((await go('get', `/discover?channel=${CH}`, undefined, other)).status).toBe(404); expect((await go('put', `/ideas/${mine.id}`, { title: 'x' }, other)).status).toBe(404); expect((await go('put', `/channels/${CH}`, { ...stats, name: 'Stolen' }, other)).status).toBe(404); await go('delete', `/channels/${CH}`, undefined, other); await go('delete', `/ideas/${mine.id}`, undefined, other); expect((await go('get', '')).body.ideas[0].title).toBe(mine.title);
    for (const [m, p, b] of [['put', '/limits', { dayUsd: 1, monthUsd: 1, ytDerived: true }], ['put', '/ai/provider-9', { name: 'a', base: 'https://a.b', model: 'm', secret: null, priceIn: 0, priceOut: 0, active: true }]] as const) expect((await go(m, p, b, other)).status).toBe(403);
  });
  it('needs a person, not a key, and not a stranger', async () => { expect((await request(app).get('/api/social/intel')).status).toBe(401); const t = (await request(app).post('/api/tokens').set(auth).send({ kind: 'api' })).body.token; expect((await request(app).get('/api/social/intel').set({ Authorization: `Bearer ${t}` })).status).toBe(401); });
  it('tidies up after itself', async () => { await go('put', `/channels/${CH}`, stats); await settle(); const count = (t: string) => (db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get() as any).n; expect(count('intel_topics')).toBeGreaterThan(0); db.prepare('UPDATE intel_sources SET active=0').run(); now += 100 * DAY; social.intel.tidy(); expect([count('intel_topics'), count('intel_points'), count('intel_headlines')]).toEqual([0, 0, 0]); });
  it('adds its tables to the live layout without touching what’s there', () => {
    const f = path.join(dir, 'old.db'), a = openDb(f); a.prepare(`INSERT INTO users VALUES ('u','a@b.c','x','UTC','en','2026')`).run(); for (const t of a.prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'intel_%'`).all() as any[]) { a.pragma('foreign_keys = OFF'); a.exec(`DROP TABLE ${t.name}`); } a.pragma('user_version = 6'); a.close();
    const b = openDb(f); expect(b.pragma('user_version', { simple: true })).toBe(7); expect((b.prepare('SELECT email FROM users').get() as any).email).toBe('a@b.c'); expect(b.prepare('SELECT COUNT(*) AS n FROM intel_ideas').get()).toEqual({ n: 0 }); expect(b.pragma('integrity_check', { simple: true })).toBe('ok'); b.close(); expect(Database).toBeTruthy();
  });
});

describe('a connected assistant', () => {
  const client = async () => { const u = db.prepare('SELECT id, email, tz, locale FROM users LIMIT 1').get() as any, [a, b] = InMemoryTransport.createLinkedPair(), c = new Client({ name: 't', version: '1' }); await buildMcpServer(db, u, 'https://margin.test', social).connect(a); await c.connect(b); return async (name: string, args: object = {}) => { const r = await c.callTool({ name, arguments: args as any }) as any; return { text: r.content[0].text as string, bad: !!r.isError }; }; };
  it('reads the research, writes a brief, and can’t post', async () => {
    const call = await client(); expect((await call('content_research')).text).toMatch(/No channels/); await go('put', `/channels/${CH}`, stats); await settle(); await go('post', '/recommend', { channelId: CH });
    const r = (await call('content_research', { channel: 'stats' })).text; expect(r).toMatch(/rice price/i); expect(r).toMatch(/missing script/); const id = /id:([\w-]{36}) ·.*missing/.exec(r)![1];
    expect((await call('save_content_idea', { id, script: 'Kumpleto', caption: 'Bigas', refs: [{ title: 'PSA', url: 'https://psa.gov.ph/' }] })).text).toMatch(/Saved/); const i = (await go('get', '')).body.ideas.find((x: any) => x.id === id); expect(i).toMatchObject({ by: 'assistant', brief: { script: 'Kumpleto' } }); expect(i.brief.hooks.length).toBe(5); expect(i.brief.refs[0].url).toBe('https://psa.gov.ph/');
    expect((await call('content_idea', { id })).text).toMatch(/Kumpleto/); expect((await call('save_content_idea', { title: 'x' })).bad).toBe(true); expect((await request(app).get('/api/social').set(auth)).body.posts).toEqual([]);
  });
  it('brings in trends, sounds and one-off breakout posts from places with no free feed', async () => {
    await go('put', `/channels/${CH}`, stats); const call = await client(), date = new Date(now - 4 * DAY).toISOString();
    expect((await call('save_trends', { source: 'vidIQ', platform: 'tiktok', region: 'PH', subjects: [{ title: 'Rice price cap', views: 900000 }], sounds: [{ title: 'Ulti', artist: 'Grizzy', uses_per_day: 116, growth_percent: 123.5, over_days: 14, url: 'https://www.tiktok.com/music/x-1' }] })).text).toMatch(/1 subject and 1 sound from TikTok, Philippines/);
    const post = (creator: string, views: number, usual_views?: number) => ({ creator, platform: 'instagram', title: `${creator} rice`, url: `https://www.instagram.com/reel/${creator}`, date, views, usual_views });
    expect((await call('save_creator_posts', { source: 'vidIQ', posts: [post('nerdy', 140400, 1900), post('alone', 5000)] })).text).toMatch(/73\.9× usual \(1,900\) · nerdy/);
    const d = (await go('get', '')).body; expect(d.sounds).toMatchObject([{ title: 'Ulti', artist: 'Grizzy', usesPerDay: 116, source: 'vidIQ', region: 'PH' }]); expect(d.creators.map((x: any) => [x.name, x.via]).sort()).toEqual([['alone', 'import'], ['nerdy', 'found']]);
    expect((await call('content_research', {})).text).toMatch(/Ulti by Grizzy · TikTok · Philippines · 116 new videos a day · views an hour \+124%/);
    const t = (await go('get', `/discover?channel=${CH}`)).body.topics.find((x: any) => x.title === 'Rice price cap'); expect(t.seen[0]).toMatchObject({ source: 'tiktok', value: 900000 });
    now += 3 * HOUR; await call('save_trends', { source: 'vidIQ', platform: 'tiktok', region: 'PH', subjects: [{ title: 'Rice price cap', views: 1800000 }] }); expect((await go('get', `/topics/${t.id}?channel=${CH}`)).body.topic.readings).toHaveLength(2);
    expect((await call('save_trends', { source: 'vidIQ', platform: 'tiktok', region: 'Mars', subjects: [{ title: 'No such place' }] })).bad).toBe(true); expect((await call('save_trends', { source: 'vidIQ', platform: 'x' })).bad).toBe(true);
    expect((await go('post', '/seen', { platform: 'x', region: 'AU', kind: 'sounds', text: '1. Dahan by December Avenue https://x.com/a\n\nSolo' })).body).toMatchObject({ added: 2 }); const own = (await go('get', '')).body.sounds.find((s: any) => s.title === 'Dahan'); expect(own).toMatchObject({ artist: 'December Avenue', url: 'https://x.com/a', source: 'you', usesPerDay: null });
    await go('delete', `/sounds/${own.id}`); expect((await go('get', '')).body.sounds).toHaveLength(2);
    now += 31 * DAY; social.intel.tidy(); const later = (await go('get', '')).body; expect(later.sounds).toEqual([]); expect(later.creators.map((x: any) => x.name)).toEqual(['alone']);
  });
  it('brings figures in, named for where they came from', async () => {
    await go('put', `/channels/${CH}`, stats); const call = await client(), posts = Array.from({ length: 8 }, (_, i) => ({ creator: 'Cai', platform: 'youtube', title: `V${i}`, date: new Date(now - (i + 3) * DAY).toISOString(), views: i ? 100 : 5000 })); expect((await call('save_creator_posts', { source: 'vidIQ', posts })).text).toMatch(/50\.0× usual/); expect((await go('get', '')).body.creators[0]).toMatchObject({ via: 'import', raw: false, note: 'From vidIQ, by your assistant' });
  });
});
