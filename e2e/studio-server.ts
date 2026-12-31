// Margin with pretend platforms, for e2e/studio.py. Nothing here reaches the internet.
// npx tsx e2e/studio-server.ts <fresh data dir>
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { openDb } from '../server/src/db';
import { createApp } from '../server/src/app';
import { createSocial } from '../server/src/social';
import { APIS } from '../server/src/social/platforms';

const dir = process.argv[2]; fs.mkdirSync(dir, { recursive: true });
const sent: { host: string; path: string; body: any }[] = [], H = 3600_000, now = Date.now();
let lose = false;
const jwt = (s: number) => `h.${Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + s })).toString('base64url')}.s`;
const said = ['Bakit laging trapik sa EDSA? #pinoy #animation', 'Magkano na ang bigas ngayon? #presyo #pinoy', 'Paano nabuo ang Panguil Bay #mindanao', 'Ang pinakamahabang tulay #mindanao #pinoy', 'Lola vs. smartphone #pinoy #comedy'];
const past = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `old${i}`, text: said[i % said.length], at: new Date(now - (i * 2.3 + 0.4) * 24 * H - (i % 3) * 5 * H).toISOString(), views: 400 + ((i * 7919) % 900) + (i % 5 === 0 ? 2600 : 0) }));
const answer = (u: URL, m: string, body: any): { status?: number; json?: any; headers?: any } => {
  const p = u.pathname, h = u.hostname;
  if (p.endsWith('createSession')) return body.password === 'good-pass' ? { json: { did: 'did:plc:me', handle: body.identifier, accessJwt: jwt(7200), refreshJwt: jwt(9e6), didDoc: { service: [{ id: '#atproto_pds', serviceEndpoint: 'https://pds.host.bsky.network' }] } } } : { status: 401, json: { error: 'AuthenticationRequired' } };
  if (p.endsWith('getProfile')) return { json: { displayName: 'Noynoy Films', followersCount: 312 } };
  if (p.endsWith('getAuthorFeed')) return { json: { feed: [] } };
  if (p.endsWith('getServiceAuth')) return { json: { token: 'PASS' } };
  if (p.endsWith('uploadVideo')) return { json: { jobId: 'J' } };
  if (p.endsWith('getJobStatus')) return { json: { jobStatus: { state: 'JOB_STATE_COMPLETED', blob: { ref: 2 } } } };
  if (p.endsWith('uploadBlob')) return { json: { blob: { ref: 1 } } };
  if (p.endsWith('createRecord')) { if (lose) { lose = false; throw new Error('gone'); } return { json: { uri: 'at://x' } }; }
  if (p.endsWith('getRecord')) return { json: { uri: `at://did:plc:me/app.bsky.feed.post/${u.searchParams.get('rkey')}` } };
  if (h === 'oauth2.googleapis.com') return { json: { access_token: 'SECRET-G', refresh_token: 'SECRET-GR', expires_in: 3600, scope: 'https://www.googleapis.com/auth/youtube.upload' } };
  if (p.endsWith('/channels')) return { json: { items: [{ id: 'UC1', snippet: { title: 'Noynoy Films' }, statistics: { subscriberCount: '1840' }, contentDetails: { relatedPlaylists: { uploads: 'UU1' } } }] } };
  if (p.endsWith('/playlistItems')) return { json: { items: past(40).map((x) => ({ contentDetails: { videoId: x.id } })) } };
  if (p === '/upload/youtube/v3/videos' && m === 'POST') return { json: {}, headers: { Location: 'https://www.googleapis.com/upload/youtube/v3/videos?upload_id=1' } };
  if (p === '/upload/youtube/v3/videos') return { status: 201, json: { id: 'VIDEO123' } };
  if (p.endsWith('/videos') && u.searchParams.get('part')?.includes('statistics')) return { json: { items: past(40).map((x) => ({ id: x.id, snippet: { title: x.text, publishedAt: x.at }, statistics: { viewCount: String(x.views), likeCount: String(Math.round(x.views / 18)), commentCount: String(Math.round(x.views / 90)) } })) } };
  if (p.endsWith('/videos')) return { json: { items: [{ status: { uploadStatus: 'processed', privacyStatus: 'public' } }] } };
  if (p.endsWith('/oauth/token/')) return { json: { open_id: 'O1', access_token: 'SECRET-T', refresh_token: 'SECRET-TR', expires_in: 7200, refresh_expires_in: 9e6, scope: 'user.info.basic,user.info.profile,user.info.stats,video.list,video.upload' } };
  if (p.endsWith('/user/info/')) return { json: { data: { user: { display_name: 'Noynoy Films', username: 'noynoyfilms', follower_count: 5210 } }, error: { code: 'ok' } } };
  if (p.endsWith('/video/list/')) return { json: { data: { videos: past(20).map((x, i) => ({ id: `7${i}`, video_description: x.text, create_time: Date.parse(x.at) / 1000, share_url: 'https://www.tiktok.com/@n/video/7', view_count: x.views * 3, like_count: 40, comment_count: 4, share_count: 9 })) }, error: { code: 'ok' } } };
  if (p.endsWith('/init/')) return { json: { data: { publish_id: 'v_inbox_1', upload_url: 'https://open-upload.tiktokapis.com/u' }, error: { code: 'ok' } } };
  if (p.endsWith('/status/fetch/')) return { json: { data: { status: 'SEND_TO_USER_INBOX' }, error: { code: 'ok' } } };
  if (h === 'graph.facebook.com' && p.endsWith('access_token')) return { json: { access_token: 'SECRET-F' } };
  if (h === 'graph.facebook.com' && p.endsWith('accounts')) return { json: { data: [{ id: '1', name: 'Noynoy Films', access_token: 'SECRET-P', tasks: ['CREATE_CONTENT'], followers_count: 960 }] } };
  if (h === 'graph.facebook.com' && p.endsWith('/feed')) return { status: 400, json: { error: { code: 100, message: 'Pretend Facebook says no.' } } };
  if (h === 'graph.facebook.com') return { json: { followers_count: 960, data: [] } };
  return { json: {} };
};
const db = openDb(path.join(dir, 'margin.db'));
// every platform's sign-in page is ours, and says yes
const apis = Object.fromEntries(Object.entries(APIS).map(([k, a]) => [k, { ...a, ...(a.authorize ? { authorize: (o: any) => a.authorize!(o).replace(/^https:\/\/[^?]+/, 'http://localhost:8787/api/test/yes') } : {}) }]));
const social = createSocial(db, { dataDir: dir, mediaMb: 60, apis: apis as any, fetch: async (url, init) => {
  const u = new URL(url); let body: any = init.body; if (typeof body === 'string') try { body = JSON.parse(body); } catch { body = Object.fromEntries(new URLSearchParams(body)); } else if (body instanceof Blob) body = { bytes: (await body.arrayBuffer()).byteLength };
  if (init.method !== 'GET') sent.push({ host: u.hostname, path: u.pathname, body });
  const a = answer(u, init.method!, body); return new Response(JSON.stringify(a.json ?? {}), { status: a.status || 200, headers: a.headers });
} });
const outer = express(), app = outer;
app.get('/api/test/yes', (q, r) => r.redirect(`${q.query.redirect_uri}?code=CODE&state=${q.query.state}`));
app.get('/api/test/sent', (_q, r) => r.json(sent)); app.post('/api/test/lose', (_q, r) => { lose = true; r.json({}); });
app.post('/api/test/stats', async (_q, r) => { db.prepare('UPDATE social_accounts SET stats_at=0').run(); for (let i = 0; i < 6; i++) await social.stats.tick(); for (const a of db.prepare('SELECT id, followers FROM social_accounts WHERE followers IS NOT NULL').all() as any[]) for (let i = 1; i < 28; i++) db.prepare('INSERT OR REPLACE INTO social_followers VALUES (?,?,?)').run(a.id, new Date(now - i * 24 * H).toISOString().slice(0, 10), Math.round(a.followers - i * 6 - (i % 4) * 3)); r.json({}); });
app.use(createApp({ db, social, webDir: path.resolve('web/dist') }));
social.start(700);
app.listen(8787, () => console.log('ready'));
