// Each adapter against a stand-in that answers the way the platform's docs say it does.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { emptySocial, type Platform, type SocialContent, type SocialFormat } from '@margin/shared';
import { createHttp, SocialError } from '../src/social/http';
import { APIS, type Acct, type Job, type Outcome } from '../src/social/platforms';
import { facets, littleText, tid } from '../src/social/platforms/text';
import type { MediaFile } from '../src/social/media';

interface Seen { method: string; url: URL; path: string; headers: Headers; body: any; bytes: number }
type Reply = { status?: number; json?: any; text?: string; headers?: Record<string, string> } | Error;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'margin-plat-'));
let k = 0;
const file = (kind: 'image' | 'video', size = 1000, more: Partial<MediaFile> = {}): MediaFile => {
  const f = path.join(dir, `f${++k}`); fs.writeFileSync(f, Buffer.alloc(size, 5)); fs.writeFileSync(`${f}.small`, Buffer.alloc(500, 5));
  return { id: `m${k}`, name: `m${k}`, kind, mime: kind === 'video' ? 'video/mp4' : 'image/jpeg', size, width: 1080, height: 1920, duration: kind === 'video' ? 30 : null, alt: `alt ${k}`, ready: true, keep: false, createdAt: '', file: (v = '') => (v ? `${f}.${v}` : f), has: (v) => v === 'small', ...more };
};
function world(platform: Platform, answer: (s: Seen) => Reply, o: { content?: Partial<SocialContent>; text?: string; media?: MediaFile[]; format?: SocialFormat; account?: Partial<Acct>; board?: string; options?: Record<string, boolean>; thumbnail?: MediaFile; claimed?: string[] } = {}) {
  const seen: Seen[] = [];
  let t = Date.parse('2027-01-01T00:00:00Z');
  const http = createHttp(async (url, init) => {
    const u = new URL(url), raw = init.body as any, headers = new Headers(init.headers); let body: any = raw, bytes = 0;
    if (typeof raw === 'string') { try { body = JSON.parse(raw); } catch { body = Object.fromEntries(new URLSearchParams(raw)); } }
    else if (raw instanceof Blob) { bytes = (await raw.arrayBuffer()).byteLength; body = null; }
    else if (raw instanceof FormData) { body = Object.fromEntries([...(raw as any)].map(([a, b]) => [a, typeof b === 'string' ? b : `file:${(b as File).size}`])); }
    const s = { method: init.method!, url: u, path: u.pathname, headers, body, bytes }; seen.push(s);
    const r = answer(s); if (r instanceof Error) throw r;
    return new Response([204, 304].includes(r.status || 200) ? null : r.text ?? JSON.stringify(r.json ?? {}), { status: r.status || 200, headers: r.headers });
  });
  const state: Record<string, any> = {}, account: Acct = { id: 'acc', remoteId: 'ACC', name: 'Noynoy', handle: 'noynoy', token: 'TOKEN', scopes: [], meta: {}, ...o.account }, content = { ...emptySocial(), ...o.content };
  const job: Job = { http, now: () => t, account, app: { id: 'APP', secret: 'SECRET', options: o.options || {} }, content, text: o.text ?? 'Hello #world', format: o.format || 'post', board: o.board, claimed: (id) => (o.claimed || []).includes(id), media: o.media || [], thumbnail: o.thumbnail, startedAt: t, state, save: (p) => { Object.assign(state, p); },
    async commit(go) { state.commit = t; try { return await go(); } catch (e) { if (e instanceof SocialError && e.kind !== 'lost') state.commit = undefined; throw e; } }, address: (m, v) => `https://margin.test/file/${m.id}${v ? `-${v}` : ''}.jpg` };
  const api = APIS[platform];
  /** run it the way the engine does, through every wait */
  const go = async (max = 20): Promise<Extract<Outcome, { done: true }>> => { for (let i = 0; i < max; i++) { const r = await api.publish(job); if ('done' in r) return r; state.commit = undefined; t += r.wait; } throw new Error('never finished'); };
  const calls = () => seen.map((s) => `${s.method} ${s.path}`);
  return { job, api, go, seen, calls, state, later: (ms: number) => { t += ms; }, find: (p: RegExp, m?: string) => seen.find((s) => p.test(s.path) && (!m || s.method === m))! };
}
const lost = () => new Error('socket hang up');

describe('Facebook', () => {
  it('posts text with a link, one photo, and several photos', async () => {
    const reply = (s: Seen): Reply => (s.path.endsWith('/photos') ? { json: s.body.published === 'false' ? { id: `ph${s.body.url.slice(-6, -4)}` } : { id: 'ph', post_id: 'ACC_9' } } : s.path.endsWith('/feed') ? { json: { id: 'ACC_7' } } : { json: { permalink_url: 'https://www.facebook.com/noynoy/posts/7' } });
    let w = world('facebook', reply, { content: { link: 'https://a.test/x' } }); expect(await w.go()).toMatchObject({ remoteId: 'ACC_7', url: 'https://www.facebook.com/noynoy/posts/7' });
    expect(w.find(/feed/).body).toEqual({ message: 'Hello #world', link: 'https://a.test/x' }); expect(w.find(/feed/).headers.get('authorization')).toBe('Bearer TOKEN'); expect(w.seen.every((s) => !s.url.search.includes('TOKEN'))).toBe(true);
    w = world('facebook', reply, { media: [file('image')] }); expect((await w.go()).remoteId).toBe('ACC_9'); expect(w.find(/photos/).body.alt_text_custom).toMatch(/^alt/);
    w = world('facebook', reply, { media: [file('image'), file('image')] }); await w.go(); expect(JSON.parse(w.find(/feed/).body.attached_media).length).toBe(2);
  });
  it('sends a Reel in three steps and waits for it to be published', async () => {
    let polls = 0; const w = world('facebook', (s) => (s.path.endsWith('/video_reels') ? { json: s.body.upload_phase === 'start' ? { video_id: 'V1', upload_url: 'https://rupload.facebook.com/video-upload/v25.0/V1' } : { success: true } } : s.url.hostname === 'rupload.facebook.com' ? { json: { success: true } } : s.url.searchParams.get('fields') === 'status' ? { json: { status: { video_status: 'processing', publishing_phase: { status: ++polls > 1 ? 'complete' : 'in_progress' } } } } : { json: { permalink_url: '/reel/V1' } }), { media: [file('video')], format: 'reel' });
    expect(await w.go()).toMatchObject({ remoteId: 'V1', url: 'https://www.facebook.com/reel/V1' }); const up = w.find(/video-upload/); expect(up.headers.get('file_url')).toContain('https://margin.test/file/'); expect(up.headers.get('authorization')).toBe('OAuth TOKEN');
    expect(w.seen.filter((s) => s.body?.upload_phase === 'finish').length).toBe(1);
  });
  it('refuses an upload address that isn’t Facebook’s, and reads its errors', async () => {
    await expect(world('facebook', () => ({ json: { video_id: 'V', upload_url: 'https://evil.test/x' } }), { media: [file('video')], format: 'reel' }).go()).rejects.toThrow(/doesn’t recognise/);
    const err = async (code: number, status = 400) => world('facebook', () => ({ status, json: { error: { code, message: 'no' } } })).go().catch((e) => e.kind); expect([await err(190), await err(4), await err(100), await err(2, 500)]).toEqual(['auth', 'rate', 'refused', 'lost']);
  });
  it('finds a post whose answer was lost', async () => {
    const w = world('facebook', (s) => (s.path.endsWith('/feed') ? lost() : { json: { data: [{ id: 'ACC_1', message: 'Something else', created_time: '2027-01-01T00:00:05+0000' }, { id: 'ACC_2', message: 'Hello #world', created_time: '2027-01-01T00:00:05+0000', permalink_url: 'https://www.facebook.com/2' }] } }));
    await expect(w.go()).rejects.toMatchObject({ kind: 'lost' }); expect(await w.api.settle(w.job)).toMatchObject({ done: true, remoteId: 'ACC_2' });
    const old = world('facebook', () => ({ json: { data: [{ id: 'ACC_2', message: 'Hello #world', created_time: '2026-12-20T00:00:05+0000' }] } })); old.state.commit = old.job.now(); expect(await old.api.settle(old.job)).toBe('unseen');
    const same = world('facebook', () => ({ json: { data: [{ id: 'ACC_2', message: 'Hello #world', created_time: '2027-01-01T00:00:05+0000' }] } }), { claimed: ['ACC_2'] }); same.state.commit = same.job.now(); expect(await same.api.settle(same.job)).toBe('unseen'); // another post's receipt
  });
});

describe('Facebook, when in doubt', () => {
  it('never calls a video or a story absent just because it isn’t listed', async () => {
    for (const [media, format] of [[file('video'), 'post'], [file('image'), 'story']] as const) { const w = world('facebook', () => ({ json: { data: [] } }), { media: [media], format }); w.state.commit = w.job.now(); expect(await w.api.settle(w.job)).toBe('unknown'); }
    const two = world('facebook', () => ({ json: { data: ['1', '2'].map((id) => ({ id, message: 'Hello #world', created_time: '2027-01-01T00:00:05+0000' })) } })); two.state.commit = two.job.now(); expect(await two.api.settle(two.job)).toBe('unknown');
  });
});

describe('Instagram and Threads', () => {
  const meta = (f: 'status_code' | 'status') => { let n = 0; const polls: Record<string, number> = {}, published = new Set<string>(); return { published, answer: (s: Seen): Reply => {
    if (/\/(media_publish|threads_publish)$/.test(s.path)) { published.add(s.body.creation_id); return { json: { id: 'POST' } }; }
    if (/content_publishing_limit/.test(s.path)) return { json: { data: [{ quota_usage: 1, config: { quota_total: 50 } }] } };
    if (s.method === 'POST') return { json: { id: `C${++n}` } };
    if (/\/C\d+$/.test(s.path)) { const id = s.path.split('/').pop()!; return { json: { [f]: published.has(id) ? 'PUBLISHED' : (polls[id] = (polls[id] || 0) + 1) < 2 ? 'IN_PROGRESS' : 'FINISHED' } }; }
    if (/\/(me\/threads|ACC\/media)$/.test(s.path)) return { json: { data: [{ id: 'POST', caption: 'Hello #world', text: 'Hello #world', timestamp: '2027-01-01T00:00:10+0000', permalink: 'https://p.test/1' }] } };
    return { json: { permalink: 'https://p.test/1' } }; } }; };
  it('Instagram: Reel, picture, story and a mixed carousel', async () => {
    let w = world('instagram', meta('status_code').answer, { media: [file('video')], format: 'reel' }); expect(await w.go()).toMatchObject({ remoteId: 'POST', url: 'https://p.test/1' }); expect(w.find(/\/media$/, 'POST').body).toMatchObject({ media_type: 'REELS', caption: 'Hello #world' }); expect(w.seen.every((s) => s.url.hostname === 'graph.facebook.com')).toBe(true);
    w = world('instagram', meta('status_code').answer, { media: [file('image')], format: 'story' }); await w.go(); expect(w.find(/\/media$/, 'POST').body).toMatchObject({ media_type: 'STORIES' }); expect(w.find(/\/media$/, 'POST').body.caption).toBeUndefined();
    w = world('instagram', meta('status_code').answer, { media: [file('image'), file('video')] }); await w.go(); const made = w.seen.filter((s) => s.method === 'POST' && s.path.endsWith('/media')).map((s) => s.body); expect(made.length).toBe(3); expect(made[1]).toMatchObject({ is_carousel_item: 'true', media_type: 'VIDEO' }); expect(made[2]).toMatchObject({ media_type: 'CAROUSEL', children: 'C1,C2', caption: 'Hello #world' });
  });
  it('Instagram: waits when the day’s allowance is used, and explains bad media', async () => {
    await expect(world('instagram', () => ({ json: { data: [{ quota_usage: 50, config: { quota_total: 50 } }] } }), { media: [file('image')] }).go()).rejects.toMatchObject({ kind: 'rate' });
    await expect(world('instagram', (s) => (s.method === 'POST' ? { json: { id: 'C1' } } : { json: { status_code: 'ERROR', status: 'Error: bad codec' } }), { media: [file('video')], format: 'reel' }).go()).rejects.toThrow(/bad codec/);
  });
  it('a lost publish is looked up by its container, never repeated blindly', async () => {
    for (const [p, f] of [['instagram', 'status_code'], ['threads', 'status']] as const) for (const arrived of [true, false]) {
      const m = meta(f), w = world(p, (s) => { if (/_publish$/.test(s.path)) { if (arrived) m.published.add(s.body.creation_id); return lost(); } return m.answer(s); }, { media: [file('image')] });
      await expect(w.go()).rejects.toMatchObject({ kind: 'lost' }); const r = await w.api.settle(w.job); if (arrived) expect(r).toMatchObject({ remoteId: 'POST' }); else expect(r).toBe('absent');
    }
  });
  it('Threads: text with a link card, and a picture', async () => {
    let w = world('threads', meta('status').answer, { content: { link: 'https://a.test' } }); await w.go(); expect(w.find(/\/threads$/, 'POST').body).toEqual({ media_type: 'TEXT', text: 'Hello #world', link_attachment: 'https://a.test' });
    w = world('threads', meta('status').answer, { media: [file('image')] }); await w.go(); expect(w.find(/\/threads$/, 'POST').body.image_url).toContain('margin.test');
  });
});

describe('YouTube', () => {
  const base = { content: { title: 'My video', youtube: { privacy: 'unlisted' as const, kids: false, thumbnail: null }, ai: true } };
  const yt = (o: { drop?: number; status?: any } = {}) => { let got = 0, dropped = false; return (s: Seen): Reply => {
    if (s.path.endsWith('/upload/youtube/v3/videos') && s.method === 'POST') return { headers: { Location: 'https://www.googleapis.com/upload/youtube/v3/videos?upload_id=U1' }, text: '' };
    if (s.method === 'PUT') { const range = s.headers.get('content-range') || ''; if (range.startsWith('bytes */')) return got >= 1000 ? { status: 201, json: { id: 'VID' } } : { status: 308, headers: got ? { Range: `bytes=0-${got - 1}` } : {} }; if (o.drop != null && !dropped) { dropped = true; got = o.drop; return lost(); } got += s.bytes; return { status: 201, json: { id: 'VID' } }; }
    return { json: { items: [{ status: { uploadStatus: 'processed', privacyStatus: 'unlisted', ...o.status } }] } }; }; };
  it('always states who can see it, and gives a Shorts link for upright clips', async () => {
    const w = world('youtube', yt(), { ...base, media: [file('video')] }); expect(await w.go()).toMatchObject({ remoteId: 'VID', url: 'https://www.youtube.com/shorts/VID', note: null });
    expect(w.seen[0].body).toMatchObject({ snippet: { title: 'My video', description: 'Hello #world' }, status: { privacyStatus: 'unlisted', selfDeclaredMadeForKids: false, containsSyntheticMedia: true } }); expect(w.seen[0].headers.get('x-upload-content-length')).toBe('1000'); expect(w.seen[1].bytes).toBe(1000);
  });
  it('carries on from the last byte after a dropped upload', async () => {
    const w = world('youtube', yt({ drop: 400 }), { ...base, media: [file('video')] }); await expect(w.go()).rejects.toMatchObject({ kind: 'lost' }); expect(await w.api.settle(w.job)).toBe('absent'); w.state.commit = undefined; expect((await w.go()).remoteId).toBe('VID');
    const puts = w.seen.filter((s) => s.method === 'PUT' && s.bytes); expect(puts.map((s) => s.bytes)).toEqual([1000, 600]); expect(puts[1].headers.get('content-range')).toBe('bytes 400-999/1000');
  });
  it('notices when the lost upload had finished', async () => { const w = world('youtube', yt({ drop: 1000 }), { ...base, media: [file('video')] }); await expect(w.go()).rejects.toMatchObject({ kind: 'lost' }); expect(await w.api.settle(w.job)).toMatchObject({ wait: 1000 }); await w.go(); expect(w.seen.filter((s) => s.bytes === 1000).length).toBe(1); });
  it('sets a thumbnail, reports rejections, and says when YouTube changed the audience', async () => {
    const w = world('youtube', yt({ status: { privacyStatus: 'private' } }), { ...base, media: [file('video')], thumbnail: file('image') }); expect((await w.go()).note).toContain('YouTube set it to private'); expect(w.find(/thumbnails\/set/).url.searchParams.get('videoId')).toBe('VID');
    await expect(world('youtube', yt({ status: { rejectionReason: 'copyright' } }), { ...base, media: [file('video')] }).go()).rejects.toMatchObject({ kind: 'failed', message: expect.stringContaining('copyright') });
    await expect(world('youtube', () => ({ status: 403, json: { error: { errors: [{ reason: 'quotaExceeded' }] } } }), { ...base, media: [file('video')] }).go()).rejects.toMatchObject({ kind: 'rate' });
  });
});

describe('TikTok', () => {
  const tt = (o: { status?: string; raw?: string; error?: string } = {}) => (s: Seen): Reply => {
    if (o.error && s.path.includes('/init/')) return { status: 403, json: { error: { code: o.error, message: 'x' } } };
    if (s.path.includes('/creator_info/')) return { json: { data: { privacy_level_options: ['SELF_ONLY', 'PUBLIC_TO_EVERYONE'] }, error: { code: 'ok' } } };
    if (s.path.includes('/init/')) return { json: { data: { publish_id: 'v_pub_1', upload_url: 'https://open-upload.tiktokapis.com/video/?upload_id=1' }, error: { code: 'ok' } } };
    if (s.method === 'PUT') return { status: 201, text: '' };
    return { text: o.raw || JSON.stringify({ data: { status: o.status || 'SEND_TO_USER_INBOX' }, error: { code: 'ok' } }) }; };
  it('sends to the inbox by default, and says what’s left to do', async () => { const w = world('tiktok', tt(), { media: [file('video')] }), r = await w.go(); expect(w.calls()[0]).toBe('POST /v2/post/publish/inbox/video/init/'); expect(r.note).toContain('inbox'); expect(r.url).toBeNull(); expect(w.find(/\/video\/$/, 'PUT').headers.get('content-range')).toBe('bytes 0-999/1000'); });
  it('posts directly with every choice the person made, and keeps the long post number exact', async () => {
    const t = { mode: 'direct' as const, privacy: 'PUBLIC_TO_EVERYONE', comment: true, duet: false, stitch: false, ownBrand: true, paidBrand: false }, w = world('tiktok', tt({ raw: '{"data":{"status":"PUBLISH_COMPLETE","publicaly_available_post_id":[7512345678901234567]},"error":{"code":"ok"}}' }), { media: [file('video')], content: { tiktok: t }, account: { scopes: ['video.publish'] } });
    expect((await w.go()).url).toBe('https://www.tiktok.com/@noynoy/video/7512345678901234567'); expect(w.find(/video\/init/).body.post_info).toMatchObject({ privacy_level: 'PUBLIC_TO_EVERYONE', disable_comment: false, disable_duet: true, disable_stitch: true, brand_organic_toggle: true, brand_content_toggle: false });
  });
  it('sends large files in pieces, the last one taking the rest', async () => { const size = 100 * 1024 * 1024, w = world('tiktok', tt(), { media: [file('video', size)] }); await w.go(); const p = w.seen.filter((s) => s.method === 'PUT'); expect(w.seen[0].body.source_info.total_chunk_count).toBe(3); expect(p.length).toBe(3); expect(p.reduce((n, s) => n + s.bytes, 0)).toBe(size); }, 30_000);
  it('doesn’t assume an upload failed when TikTok doesn’t say', async () => { const w = world('tiktok', tt({ status: 'PROCESSING_UPLOAD' }), { media: [file('video')] }); w.state.publishId = 'v'; expect(await w.api.settle(w.job)).toMatchObject({ wait: 5000 }); expect(w.state.sent).toBe(true); });
  it('explains the unapproved-app rule in plain words', async () => { await expect(world('tiktok', tt({ error: 'unaudited_client_can_only_post_to_private_accounts' }), { media: [file('video')] }).go()).rejects.toThrow(/inbox/); });
});

describe('Pinterest', () => {
  it('pins a picture with a link, several pictures, and a video', async () => {
    const pi = (s: Seen): Reply => (s.path === '/v5/media' ? { status: 201, json: { media_id: '55', upload_url: 'https://pinterest-media-upload.s3-accelerate.amazonaws.com/', upload_parameters: { key: 'k', policy: 'p' } } } : s.path === '/v5/media/55' ? { json: { status: 'succeeded' } } : s.path === '/v5/pins' ? { status: 201, json: { id: '999' } } : { status: 204 });
    let w = world('pinterest', pi, { media: [file('image')], board: 'B1', content: { title: 'T', link: 'https://a.test' } }); expect(await w.go()).toMatchObject({ url: 'https://www.pinterest.com/pin/999/' }); expect(w.find(/pins/).body).toMatchObject({ board_id: 'B1', title: 'T', link: 'https://a.test', media_source: { source_type: 'image_url' } });
    w = world('pinterest', pi, { media: [file('image'), file('image')], board: 'B1' }); await w.go(); expect(w.find(/pins/).body.media_source.items.length).toBe(2);
    w = world('pinterest', pi, { media: [file('video')], board: 'B1' }); await w.go(); const up = w.seen.find((s) => s.url.hostname.endsWith('amazonaws.com'))!; expect(up.headers.has('authorization')).toBe(false); expect(up.body).toMatchObject({ key: 'k', file: 'file:1000' }); expect(w.find(/pins$/).body.media_source).toMatchObject({ source_type: 'video_id', media_id: '55' });
  });
  it('explains Trial access', async () => { await expect(world('pinterest', () => ({ status: 403, json: { code: 29, message: 'x' } }), { media: [file('image')], board: 'B' }).go()).rejects.toThrow(/Trial/); });
});

describe('X', () => {
  const x = (s: Seen): Reply => (s.path.endsWith('/initialize') ? { json: { data: { id: '77' } } } : s.path.endsWith('/finalize') ? { json: { data: { processing_info: { state: 'pending', check_after_secs: 2 } } } } : s.url.searchParams.get('command') === 'STATUS' ? { json: { data: { processing_info: { state: 'succeeded' } } } } : s.path === '/2/tweets' ? { status: 201, json: { data: { id: '1234567890123456789' } } } : { json: {} });
  it('uploads video in pieces, waits for it, then posts', async () => { const w = world('x', x, { media: [file('video', 9 * 1024 * 1024)] }); expect(await w.go()).toMatchObject({ url: 'https://x.com/noynoy/status/1234567890123456789' }); expect(w.seen.filter((s) => s.path.endsWith('/append')).map((s) => s.body.segment_index)).toEqual(['0', '1', '2']); expect(w.find(/tweets/).body).toEqual({ text: 'Hello #world', media: { media_ids: ['77'] } }); });
  it('says when credit has run out or the words are a repeat', async () => { await expect(world('x', () => ({ status: 402, json: { title: 'CreditsDepleted' } })).go()).rejects.toThrow(/out of credit/); await expect(world('x', () => ({ status: 403, json: { detail: 'You are not allowed to create a Tweet with duplicate content.' } })).go()).rejects.toThrow(/exact words/); });
  it('looks at the timeline when an answer is lost', async () => { const w = world('x', (s) => (s.path === '/2/tweets' ? lost() : { json: { data: [{ id: '5', text: 'Hello #world', created_at: '2027-01-01T00:00:02Z' }] } })); await expect(w.go()).rejects.toMatchObject({ kind: 'lost' }); expect(await w.api.settle(w.job)).toMatchObject({ remoteId: '5' }); });
});

describe('LinkedIn', () => {
  it('escapes reserved characters and marks up hashtags', () => { expect(littleText('Hi (all) a_b #Two_words')).toBe('Hi \\(all\\) a\\_b {hashtag|\\#|Two\\_words}'); });
  it('uploads a video by the given ranges, waits, posts, and reads the post’s name from the header', async () => {
    let n = 0; const w = world('linkedin', (s): Reply => (s.url.search.includes('initializeUpload') ? { json: { value: { video: 'urn:li:video:1', uploadToken: '', uploadInstructions: [{ uploadUrl: 'https://www.linkedin.com/dms-uploads/a', firstByte: 0, lastByte: 599 }, { uploadUrl: 'https://www.linkedin.com/dms-uploads/b', firstByte: 600, lastByte: 999 }] } } } : s.method === 'PUT' ? { text: '', headers: { ETag: `"e${++n}"` } } : s.path.includes('/videos/') ? { json: { status: 'AVAILABLE' } } : s.path.endsWith('/posts') ? { status: 201, text: '', headers: { 'x-restli-id': 'urn:li:ugcPost:42' } } : { json: {} }), { media: [file('video')], account: { remoteId: 'urn:li:person:p' } });
    expect(await w.go()).toMatchObject({ remoteId: 'urn:li:ugcPost:42', url: 'https://www.linkedin.com/feed/update/urn:li:ugcPost:42/' }); expect(w.seen.filter((s) => s.method === 'PUT').map((s) => s.bytes)).toEqual([600, 400]); expect(w.seen.find((s) => s.url.search.includes('finalizeUpload'))!.body.finalizeUploadRequest.uploadedPartIds).toEqual(['e1', 'e2']); expect(w.find(/posts/).headers.get('linkedin-version')).toMatch(/^\d{6}$/);
  });
  it('moves on when an API version is retired, and never guesses about a lost post', async () => {
    let old = ''; const w = world('linkedin', (s): Reply => { const v = s.headers.get('linkedin-version')!; if (!old) old = v; return v === old ? { status: 426, json: { code: 'NONEXISTENT_VERSION' } } : { status: 201, text: '', headers: { 'x-restli-id': 'urn:li:share:1' } }; }, { account: { remoteId: 'urn:li:person:p' } }); await w.go(); expect(w.seen.length).toBe(2);
    const l = world('linkedin', () => lost(), { account: { remoteId: 'urn:li:person:p' } }); await expect(l.go()).rejects.toMatchObject({ kind: 'lost' }); expect(await l.api.settle(l.job)).toBe('unknown');
  });
});

describe('Bluesky', () => {
  const acc = { remoteId: 'did:plc:abc', handle: 'noynoy.bsky.social', meta: { pds: 'https://amanita.us-east.host.bsky.network' } };
  it('marks links and tags by byte, even after emoji', () => { const t = 'Hoy 🌴 #Mindanao https://a.test/x.', f = facets(t), b = Buffer.from(t); expect(f.map((x) => b.subarray(x.index.byteStart, x.index.byteEnd).toString())).toEqual(['https://a.test/x', '#Mindanao']); });
  it('makes record keys Bluesky accepts', () => { expect(tid(Date.parse('2027-01-01'))).toMatch(/^[234567abcdefghij][234567abcdefghijklmnopqrstuvwxyz]{12}$/); expect(tid(2) > tid(1)).toBe(true); });
  it('uses the small copy of a big picture, and one key however often it’s sent', async () => {
    let drop = true; const w = world('bluesky', (s) => (s.path.endsWith('uploadBlob') ? { json: { blob: { ref: 'b' } } } : s.path.endsWith('createRecord') ? (drop ? lost() : { json: { uri: 'at://x', cid: 'c' } }) : { status: 400, json: { error: 'RecordNotFound' } }), { media: [file('image', 2_000_000)], account: acc });
    await expect(w.go()).rejects.toMatchObject({ kind: 'lost' }); expect(w.seen[0].bytes).toBe(500); expect(await w.api.settle(w.job)).toBe('absent'); drop = false; const r = await w.go(); const keys = w.seen.filter((s) => s.path.endsWith('createRecord')).map((s) => s.body.rkey); expect(new Set(keys).size).toBe(1); expect(r.url).toBe(`https://bsky.app/profile/noynoy.bsky.social/post/${keys[0]}`);
  });
  it('sends video through Bluesky’s video service with a pass for the person’s own server', async () => {
    const w = world('bluesky', (s) => (s.path.endsWith('getServiceAuth') ? { json: { token: 'PASS' } } : s.path.endsWith('uploadVideo') ? { json: { jobId: 'J' } } : s.path.endsWith('getJobStatus') ? { json: { jobStatus: { state: 'JOB_STATE_COMPLETED', blob: { ref: 'v' } } } } : { json: { uri: 'at://x' } }), { media: [file('video')], account: acc }); await w.go();
    expect(w.seen[0].url.searchParams.get('aud')).toBe('did:web:amanita.us-east.host.bsky.network'); expect(w.find(/uploadVideo/).headers.get('authorization')).toBe('Bearer PASS'); expect(w.find(/createRecord/).body.record.embed.$type).toBe('app.bsky.embed.video');
  });
});

describe('reading numbers', () => {
  it('maps each platform’s names and leaves out what isn’t reported', async () => {
    const read = async (p: Platform, answer: (s: Seen) => Reply, account: Partial<Acct> = {}) => { const w = world(p, answer, { account }); return w.api.stats!(w.job, w.job.account, []); };
    const yt = await read('youtube', (s) => (s.path.endsWith('/channels') ? { json: { items: [{ statistics: { subscriberCount: '120' }, contentDetails: { relatedPlaylists: { uploads: 'UU1' } } }] } } : s.path.endsWith('/playlistItems') ? { json: { items: [{ contentDetails: { videoId: 'a' } }] } } : { json: { items: [{ id: 'a', snippet: { title: 'T', publishedAt: '2026-12-01T00:00:00Z' }, statistics: { viewCount: '50', likeCount: '5' } }] } }));
    expect(yt).toMatchObject({ followers: 120, items: [{ remoteId: 'a', metrics: { views: 50, likes: 5, comments: null } }] });
    const fb = await read('facebook', (s) => (s.path.endsWith('/insights') ? { status: 400, json: { error: { code: 100, message: 'needs 100 likes' } } } : s.path.endsWith('/published_posts') ? { json: { data: [{ id: '1', message: 'm', created_time: '2026-12-01T00:00:00+0000', reactions: { summary: { total_count: 4 } }, comments: { summary: { total_count: 1 } } }] } } : { json: { followers_count: 80 } }));
    expect(fb.items[0].metrics).toMatchObject({ views: null, likes: 4, comments: 1 });
    const ig = await read('instagram', (s) => (s.path.endsWith('/ACC') ? { json: { followers_count: 12 } } : s.path.endsWith('/ACC/media') ? { json: { data: [{ id: '9', caption: 'c', timestamp: '2026-12-01T00:00:00+0000', like_count: 3, comments_count: 0 }] } } : { json: { data: [{ name: 'views', values: [{ value: 30 }] }, { name: 'saved', values: [{ value: 2 }] }] } })); expect(ig).toMatchObject({ followers: 12, items: [{ remoteId: '9', metrics: { views: 30, saves: 2, likes: 3, reach: null } }] });
    const bs = await read('bluesky', (s) => (s.path.endsWith('getProfile') ? { json: { followersCount: 9 } } : { json: { feed: [{ post: { uri: 'at://did:plc:abc/app.bsky.feed.post/3k', author: { did: 'did:plc:abc' }, record: { text: 'hi' }, indexedAt: '2026-12-01T00:00:00Z', likeCount: 2, replyCount: 0, repostCount: 1, quoteCount: 0 } }] } }), { remoteId: 'did:plc:abc' }); expect(bs.items[0].metrics).not.toHaveProperty('views'); expect(bs.items[0].metrics.shares).toBe(1);
  });
});

describe('Facebook numbers without every permission', () => {
  const no = (p: string): Reply => ({ status: 403, json: { error: { code: 10, type: 'OAuthException', message: `(#10) This endpoint requires the '${p}' permission or the 'Page Public Content Access' feature. Refer to https://developers.facebook.com/docs/apps/review/login-permissions#manage-pages and https://developers.facebook.com/docs/apps/review/feature#reference-PAGES_ACCESS for details.` } } });
  const run = (refuse: RegExp) => { const w = world('facebook', (s) => { if (s.path.endsWith('/insights')) return { json: { data: [{ name: 'post_media_view', values: [{ value: 90 }] }] } }; if (!s.path.endsWith('/published_posts')) return { json: { followers_count: 125 } }; const f = s.url.searchParams.get('fields')!; return refuse.test(f) ? no('pages_read_user_content') : { json: { data: [{ id: '1', message: 'm', created_time: '2026-12-01T00:00:00+0000', shares: { count: 2 }, ...(f.includes('reactions') ? { reactions: { summary: { total_count: 4 } } } : {}) }] } }; }); return { w, got: w.api.stats!(w.job, w.job.account, []) }; };
  it('keeps the rest when comments are refused', async () => {
    const { w, got } = run(/comments/); expect(await got).toMatchObject({ followers: 125, items: [{ remoteId: '1', metrics: { views: 90, likes: 4, comments: null, shares: 2 } }] }); expect(w.seen.filter((s) => s.path.endsWith('/published_posts')).length).toBe(2);
  });
  it('keeps the rest when reactions are refused too', async () => { expect((await run(/reactions|comments/).got).items[0].metrics).toMatchObject({ views: 90, likes: null, comments: null, shares: 2 }); });
  it('says why, without the web addresses, when the posts themselves are refused', async () => { const e = await run(/./).got.catch((x) => x); expect(e).toMatchObject({ kind: 'refused' }); expect(e.message).toContain('pages_read_user_content'); expect(e.message).not.toContain('http'); });
});

describe('connecting', () => {
  it('Instagram signs in on Facebook’s page, and asks for Pages a portfolio owns', () => {
    const u = new URL(APIS.instagram.authorize!({ app: { id: 'APP', secret: 'S', options: {} }, redirect: 'https://margin.test/cb', state: 'ST', challenge: 'C' })); expect(u.hostname).toBe('www.facebook.com');
    const scope = u.searchParams.get('scope')!.split(','); expect(scope).toEqual(expect.arrayContaining(['instagram_basic', 'instagram_content_publish', 'pages_show_list', 'business_management'])); expect(scope).not.toContain('ads_management'); // it can spend money
  });
  it('trades the code for lasting access on every platform that uses one', async () => {
    const ex = async (p: Platform, answer: (s: Seen) => Reply, options = {}) => { const w = world(p, answer, { options }); return { found: await w.api.exchange!(w.job, { app: w.job.app!, redirect: 'https://margin.test/cb', code: 'CODE', verifier: 'VER' }), w }; };
    const fb = await ex('facebook', (s) => (s.path.endsWith('access_token') ? { json: { access_token: s.body.grant_type ? 'LONG' : 'SHORT' } } : { json: { data: [{ id: '1', name: 'Noynoy Films', access_token: 'PAGE1', tasks: ['CREATE_CONTENT'] }, { id: '2', name: 'Read only', access_token: 'P2', tasks: ['ANALYZE'] }] } })); expect(fb.found.map((f) => [f.name, f.tokens.access])).toEqual([['Noynoy Films', 'PAGE1']]);
    const igWorld = (pages: any[], status = 'granted') => (s: Seen): Reply => (s.path.endsWith('access_token') ? { json: { access_token: s.body.grant_type ? 'LONG' : 'SHORT' } } : s.path.endsWith('/me/permissions') ? { json: { data: [{ permission: 'instagram_basic', status: 'granted' }, { permission: 'instagram_content_publish', status }, { permission: 'instagram_manage_insights', status: 'declined' }] } } : { json: { data: pages } });
    const linked = { id: '1', name: 'Noynoy Films', access_token: 'PAGE1', tasks: ['CREATE_CONTENT'], instagram_business_account: { id: '17841400000000001', username: 'noynoy', followers_count: 7 } }, bare = { id: '2', name: 'No Instagram', access_token: 'PAGE2', tasks: ['CREATE_CONTENT'] };
    const ig = await ex('instagram', igWorld([linked, bare])); expect(ig.found).toEqual([expect.objectContaining({ remoteId: '17841400000000001', handle: 'noynoy', followers: 7, tokens: { access: 'PAGE1', expiresAt: null, scopes: ['instagram_basic', 'instagram_content_publish'] } })]); expect(APIS.instagram.canStats(ig.found[0].tokens.scopes!)).toBe(false);
    await expect(ex('instagram', igWorld([bare]))).rejects.toThrow(/Business or Creator account linked/); await expect(ex('instagram', igWorld([linked], 'declined'))).rejects.toThrow(/permission to publish/);
    const x = await ex('x', (s) => (s.path.endsWith('/token') ? { json: { access_token: 'A', refresh_token: 'R', expires_in: 7200, scope: 'tweet.write' } } : { json: { data: { id: '9', name: 'N', username: 'n' } } })); expect(x.w.seen[0].body).toMatchObject({ code_verifier: 'VER' }); expect(x.w.seen[0].headers.get('authorization')).toMatch(/^Basic /);
    const yt = await ex('youtube', (s) => (s.path === '/token' ? { json: { access_token: 'A', refresh_token: 'R', expires_in: 3599, scope: 'https://www.googleapis.com/auth/youtube.upload' } } : { json: { items: [{ id: 'UC1', snippet: { title: 'Noynoy' }, statistics: {} }] } })); expect(yt.found[0].tokens.scopes).toEqual(['youtube.upload']);
    const tk = await ex('tiktok', (s) => (s.path.endsWith('/token/') ? { json: { open_id: 'O', access_token: 'A', refresh_token: 'R', expires_in: 7200, refresh_expires_in: 1, scope: 'user.info.basic,video.upload' } } : { json: { data: { user: { display_name: 'N' } }, error: { code: 'ok' } } })); expect(tk.w.seen[0].body.client_key).toBe('APP');
    const li = await ex('linkedin', (s) => (s.path.endsWith('accessToken') ? { json: { access_token: 'A', expires_in: 5184000, scope: 'openid,profile,w_member_social' } } : { json: { sub: 'p', name: 'N' } })); expect(li.found[0]).toMatchObject({ remoteId: 'urn:li:person:p', tokens: { scopes: ['openid', 'profile', 'w_member_social'] } });
    const pi = await ex('pinterest', (s) => (s.path.endsWith('/token') ? { json: { access_token: 'A', refresh_token: 'R' } } : s.path.endsWith('/boards') ? { json: { items: [{ id: 'B', name: 'Board' }] } } : { json: { username: 'n' } })); expect(pi.found[0].extra).toMatchObject({ boards: [{ id: 'B', name: 'Board' }] });
  });
});
