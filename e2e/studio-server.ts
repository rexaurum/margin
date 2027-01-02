// Margin with pretend platforms, for e2e/studio.py. Nothing here reaches the internet.
// npx tsx e2e/studio-server.ts <fresh data dir>
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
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
// a pretend Google Drive with two videos in it
const clip = (n: string, ...a: string[]) => { const f = path.join(dir, n); execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'mandelbrot=size=540x960:rate=12', ...a, f]); return fs.readFileSync(f); };
const film = clip('film.mp4', '-t', '4', '-pix_fmt', 'yuv420p'), frame = clip('frame.jpg', '-frames:v', '1'), inDrive = ['Alamat ng pinya.mp4', 'Lola at ang robot.mp4'].map((name, i) => ({ id: `drive-file-${i}`, name, mimeType: 'video/mp4', size: String(film.length), md5Checksum: crypto.createHash('md5').update(film).digest('hex'), webViewLink: `https://drive.google.com/file/d/${i}/view`, thumbnailLink: 'https://lh3.googleusercontent.com/t=s220', videoMediaMetadata: { width: 540, height: 960, durationMillis: '4000' } }));
const jwt = (s: number) => `h.${Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + s })).toString('base64url')}.s`;
const said = ['Bakit laging trapik sa EDSA? #pinoy #animation', 'Magkano na ang bigas ngayon? #presyo #pinoy', 'Paano nabuo ang Panguil Bay #mindanao', 'Ang pinakamahabang tulay #mindanao #pinoy', 'Lola vs. smartphone #pinoy #comedy'];
const past = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `old${i}`, text: said[i % said.length], at: new Date(now - (i + 1) * 24 * H).toISOString(), views: 700 + ((i * 7919) % 500) + (i % 7 === 5 ? 1900 : i % 7 === 2 ? 700 : 0) }));
const answer = (u: URL, m: string, body: any): { status?: number; json?: any; headers?: any; raw?: Buffer } => {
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
  if (h === 'lh3.googleusercontent.com') return { raw: frame };
  if (p.endsWith('/drive/v3/about')) return { json: { user: { permissionId: 'D1', emailAddress: 'noynoy@example.com' } } };
  if (p.includes('/drive/v3/files/')) return u.searchParams.get('alt') === 'media' ? { raw: film } : { json: inDrive.find((x) => p.endsWith(x.id)) };
  if (h === 'oauth2.googleapis.com' && lastPick) return { json: { access_token: 'SECRET-D', refresh_token: 'SECRET-DR', expires_in: 3600, scope: 'https://www.googleapis.com/auth/drive.file' } };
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
// Research reads these instead of the internet; /api/test/later moves its clock
let skew = 0, hot = 2000, blind = false;
const clock = () => Date.now() + skew, rss = (l: string[], host: string) => `<rss><channel>${l.map((t, i) => `<item><title>${t}</title><link>https://${host}/${i}</link><pubDate>${new Date(clock() - (i + 1) * H).toUTCString()}</pubDate></item>`).join('')}</channel></rss>`;
const read = async (u: string) => {
  const x = new URL(u), h = x.hostname, ph = u.includes('PH');
  if (blind) throw new Error('gone');
  if (h === 'trends.google.com') return `<rss><channel>${(ph ? [['rice price', hot, 'Rice price rises before the holidays'], ['sinulog 2027', 5000, 'Cebu prepares for Sinulog 2027'], ['wizards vs spurs', 20000, 'Spurs beat Wizards'], ['magkano ang sibuyas', 1000, 'Onion price falls in Nueva Ecija']] : [['minimum wage 2027', 2000, 'Minimum wage rises for 2027'], ['ashes test', 50000, 'Ashes test begins']]).map(([t, n, r]) => `<item><title>${t}</title><ht:approx_traffic>${n}+</ht:approx_traffic><pubDate>${new Date(clock() - 2 * H).toUTCString()}</pubDate><ht:news_item><ht:news_item_title>${r}</ht:news_item_title><ht:news_item_url>https://news.example/${encodeURIComponent(String(t))}</ht:news_item_url><ht:news_item_source>Example News</ht:news_item_source></ht:news_item></item>`).join('')}</channel></rss>`;
  if (u.includes('top-per-country')) return JSON.stringify({ items: [{ articles: [{ article: 'Typhoon_Tino', project: 'en.wikipedia', views_ceil: 8200 }, { article: 'José_Rizal', project: 'en.wikipedia', views_ceil: 3100 }] }] });
  if (h === 'wikimedia.org') return JSON.stringify({ items: Array.from({ length: 400 }, (_, i) => { const d = new Date(clock() - (400 - i) * 24 * H), left = 399 - i; return { timestamp: d.toISOString().slice(0, 10).replace(/-/g, '') + '00', views: Math.round(600 + d.getUTCDay() * 25 + ((i * 37) % 60) + (left > 345 && left < 356 ? 3200 : 0)) }; }) });
  if (h.endsWith('wikipedia.org')) { const q = x.searchParams.get('gsrsearch')!; return JSON.stringify({ query: { pages: [{ title: q[0].toUpperCase() + q.slice(1), index: 1, langlinks: [{ lang: 'es' }] }] } }); }
  if (h === 'public.api.bsky.app') return JSON.stringify({ trends: [{ displayName: 'Typhoon season', postCount: 420, category: 'news', startedAt: new Date(clock() - 5 * H).toISOString(), link: '/x' }] });
  if (h === 'mastodon.social') return JSON.stringify([{ name: 'FotoFriday', url: 'https://mastodon.social/tags/x', history: [{ uses: '80' }, { uses: '60' }] }]);
  if (h === 'hn.algolia.com') return JSON.stringify({ hits: [] });
  if (h === 'www.sbs.com.au') { const e: any = new Error('The site answered with error 503.'); throw e; }
  return rss(ph || /rappler|gma|philstar|inquirer/.test(h) ? ['Rice price rises before the holidays, farmers say', 'Two killed in bus crash on province road', 'Senate opens session'] : ['Minimum wage rises for 2027', 'Beach crowds'], h);
};
const social = createSocial(db, { dataDir: dir, mediaMb: 60, now: clock, read, apis: apis as any, fetch: async (url, init) => {
  const u = new URL(url); let body: any = init.body; if (typeof body === 'string') try { body = JSON.parse(body); } catch { body = Object.fromEntries(new URLSearchParams(body)); } else if (body instanceof Blob) body = { bytes: (await body.arrayBuffer()).byteLength };
  if (init.method && init.method !== 'GET') sent.push({ host: u.hostname, path: u.pathname, body });
  const a = answer(u, init.method || 'GET', body); return new Response(a.raw ? new Uint8Array(a.raw) : JSON.stringify(a.json ?? {}), { status: a.status || 200, headers: a.headers });
} });
let lastPick = false;
const outer = express(), app = outer;
app.use((_q, r, next) => { const go = r.redirect.bind(r) as any; (r as any).redirect = (...a: any[]) => go(...a.map((x) => (typeof x === 'string' ? x.replace(/^https:\/\/accounts\.google\.com[^?]+/, '/api/test/pick') : x))); next(); });
app.get('/api/test/pick', (q, r) => r.type('html').send(`<h1>Pretend Google picker</h1><a href="/api/test/picked?${new URLSearchParams({ to: String(q.query.redirect_uri), state: String(q.query.state) })}">Choose both</a>`));
app.get('/api/test/picked', (q, r) => { lastPick = true; setTimeout(() => { lastPick = false; }, 1500); r.redirect(`${q.query.to}?code=CODE&state=${q.query.state}&picked_file_ids=${inDrive.map((x) => x.id).join(',')}`); });
app.get('/api/test/yes', (q, r) => r.redirect(`${q.query.redirect_uri}?code=CODE&state=${q.query.state}`));
app.post('/api/test/later', async (q, r) => { const until = skew + Number(q.query.minutes || 0) * 60_000; if (q.query.hot) hot = Number(q.query.hot); while (skew < until) { skew = Math.min(until, skew + 30 * 60_000); for (let i = 0; i < 4; i++) await social.intel.drain(40); } for (let i = 0; i < 30; i++) { await social.intel.drain(40); skew += 50_000; } r.json({}); });
app.get('/api/test/sent', (_q, r) => r.json(sent)); app.post('/api/test/lose', (_q, r) => { lose = true; r.json({}); });
app.post('/api/test/stats', async (_q, r) => { db.prepare('UPDATE social_accounts SET stats_at=0').run(); for (let i = 0; i < 6; i++) await social.stats.tick(); for (const a of db.prepare('SELECT id, followers FROM social_accounts WHERE followers IS NOT NULL').all() as any[]) for (let i = 1; i < 28; i++) db.prepare('INSERT OR REPLACE INTO social_followers VALUES (?,?,?)').run(a.id, new Date(now - i * 24 * H).toISOString().slice(0, 10), Math.round(a.followers - i * 6 - (i % 4) * 3)); r.json({}); });
app.use(createApp({ db, social, webDir: path.resolve('web/dist') }));
social.start(700);
app.listen(8787, () => console.log('ready'));
