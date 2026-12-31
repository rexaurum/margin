// X, LinkedIn and Bluesky.

import crypto from 'node:crypto';
import fs from 'node:fs';
import { good, SocialError, trusted, type Explain } from '../http';
import type { MediaFile } from '../media';
import { findSent, MIN, n, query, SEC, type Acct, type Ctx, type Job, type Outcome, type PlatformApi, type PlatformApp, type Tokens } from './types';
import { slice } from './video';

const MB = 1024 * 1024;

// --- X --------------------------------------------------------------------------------
const X = 'https://api.x.com/2';
const xExplain: Explain = (r) => {
  const text = String(r.data?.detail || r.data?.title || '');
  if (r.status === 402 || /credit|spend(ing)? (cap|limit)/i.test(text)) return new SocialError('refused', 'Your X developer account is out of credit. Add credit at console.x.com, then try again.');
  if (r.status === 403 && /duplicate/i.test(text)) return new SocialError('refused', 'X already has a post with these exact words. Change the caption and try again.');
  return null;
};
const xCall = async (c: Ctx, path: string, token: string, o: object = {}) => good(await c.http(`${X}${path}`, { token, ...o }), xExplain).data;
const xTokens = async (c: Ctx, app: PlatformApp, form: Record<string, string>): Promise<Tokens> => {
  const d = good(await c.http(`${X}/oauth2/token`, { headers: { Authorization: `Basic ${Buffer.from(`${encodeURIComponent(app.id)}:${encodeURIComponent(app.secret)}`).toString('base64')}` }, form }), (r) => (r.status === 400 && form.grant_type === 'refresh_token' ? new SocialError('auth', 'X ended Margin’s access to this account.') : null)).data;
  return { access: d.access_token, refresh: d.refresh_token, expiresAt: c.now() + (n(d.expires_in) || 7200) * 1000, scopes: d.scope ? String(d.scope).split(' ') : undefined };
};
async function xMedia(j: Job, m: MediaFile): Promise<{ id: string; wait?: number }> {
  const token = j.account.token, up = await xCall(j, '/media/upload/initialize', token, { json: { media_type: m.mime, total_bytes: m.size, media_category: m.kind === 'video' ? 'tweet_video' : 'tweet_image' } }), id = String(up.data.id);
  for (let i = 0; i * 4 * MB < m.size; i++) {
    const f = new FormData(); f.set('segment_index', String(i)); f.set('media', await slice(m, i * 4 * MB, Math.min(m.size, (i + 1) * 4 * MB)), 'media');
    await xCall(j, `/media/upload/${id}/append`, token, { method: 'POST', body: f, timeout: 5 * MIN });
  }
  const f = await xCall(j, `/media/upload/${id}/finalize`, token, { method: 'POST' });
  if (m.alt) await xCall(j, '/media/metadata', token, { json: { id, metadata: { alt_text: { text: m.alt.slice(0, 1000) } } } }).catch(() => {});
  return { id, wait: f.data?.processing_info ? (n(f.data.processing_info.check_after_secs) || 5) * SEC : undefined };
}
export const x: PlatformApi = {
  platform: 'x', renewMs: 10 * MIN,
  authorize: ({ app, redirect, state, challenge }) => query('https://x.com/i/oauth2/authorize', { response_type: 'code', client_id: app.id, redirect_uri: redirect, state, code_challenge: challenge, code_challenge_method: 'S256', scope: 'tweet.read tweet.write users.read media.write offline.access' }),
  async exchange(c, { app, redirect, code, verifier }) {
    const t = await xTokens(c, app, { grant_type: 'authorization_code', code, redirect_uri: redirect, code_verifier: verifier });
    const u = (await xCall(c, '/users/me', t.access, { query: { 'user.fields': 'profile_image_url,public_metrics' } })).data;
    return [{ remoteId: String(u.id), name: u.name, handle: u.username, photo: u.profile_image_url || null, followers: n(u.public_metrics?.followers_count), tokens: t }];
  },
  refresh: (c, app, t) => xTokens(c, app!, { grant_type: 'refresh_token', refresh_token: t.refresh! }),
  revoke: (c, app, t) => c.http(`${X}/oauth2/revoke`, { headers: { Authorization: `Basic ${Buffer.from(`${app?.id}:${app?.secret}`).toString('base64')}` }, form: { token: t.refresh || t.access } }),
  async publish(j) {
    const ids: string[] = j.state.media || [];
    for (const m of j.media.slice(ids.length)) { const u = await xMedia(j, m); ids.push(u.id); j.save({ media: ids, ...(u.wait ? { check: u.id } : {}) }); if (u.wait) return { wait: u.wait }; }
    if (j.state.check) {
      const p = (await xCall(j, '/media/upload', j.account.token, { query: { command: 'STATUS', media_id: j.state.check } })).data?.processing_info;
      if (p?.state === 'failed') throw new SocialError('refused', `X couldn’t process this video: ${p.error?.message || 'no reason given'}`);
      if (p && p.state !== 'succeeded') return { wait: (n(p.check_after_secs) || 5) * SEC };
      j.save({ check: undefined });
      if (ids.length < j.media.length) return { wait: SEC };
    }
    const d = (await j.commit(() => xCall(j, '/tweets', j.account.token, { json: { text: j.text, ...(ids.length ? { media: { media_ids: ids } } : {}) } }))).data;
    return { done: true, remoteId: String(d.id), url: `https://x.com/${j.account.handle}/status/${d.id}` };
  },
  async settle(j) {
    const d = await xCall(j, `/users/${j.account.remoteId}/tweets`, j.account.token, { query: { max_results: 5, 'tweet.fields': 'created_at' } });
    const hit = findSent<any>(d.data || [], j, (t) => ({ id: String(t.id), text: String(t.text).replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>'), at: t.created_at }));
    return hit === 'unseen' || hit === 'unknown' ? hit : { done: true, remoteId: String(hit.id), url: `https://x.com/${j.account.handle}/status/${hit.id}` };
  },
  canStats: () => true,
  async stats(c, a) {
    const u = (await xCall(c, '/users/me', a.token, { query: { 'user.fields': 'public_metrics' } })).data;
    const d = await xCall(c, `/users/${a.remoteId}/tweets`, a.token, { query: { max_results: 25, exclude: 'retweets,replies', 'tweet.fields': 'created_at,public_metrics' } });
    return { followers: n(u.public_metrics?.followers_count), items: (d.data || []).map((t: any) => { const m = t.public_metrics || {}; return { remoteId: String(t.id), url: `https://x.com/${a.handle}/status/${t.id}`, text: t.text, at: t.created_at, metrics: { impressions: n(m.impression_count), likes: n(m.like_count), comments: n(m.reply_count), shares: (n(m.retweet_count) ?? 0) + (n(m.quote_count) ?? 0), saves: n(m.bookmark_count) } }; }) };
  },
};

// --- LinkedIn ---------------------------------------------------------------------------
const LI = 'https://api.linkedin.com/rest';
/** a version works for about a year; when one is switched off, the next newest is tried */
let liVersion = process.env.MARGIN_LINKEDIN_VERSION || '202611';
const liNext = (now: number, tried: Set<string>): string | null => { for (let k = 1; k <= 11; k++) { const d = new Date(now); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() - k); const v = `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}`; if (!tried.has(v)) return v; } return null; };
const liExplain: Explain = (r) => {
  if (r.status === 403) return new SocialError('refused', 'LinkedIn says this app or person isn’t allowed to post here. Check the app’s products, then connect again.');
  return null;
};
async function li(c: Ctx, path: string, token: string, o: { method?: string; json?: unknown; headers?: Record<string, string> } = {}) {
  const tried = new Set<string>();
  for (;;) {
    const r = await c.http(`${LI}${path}`, { token, ...o, headers: { 'Linkedin-Version': liVersion, 'X-Restli-Protocol-Version': '2.0.0', ...o.headers } });
    if (r.status !== 426) return good(r, liExplain);
    tried.add(liVersion);
    const next = liNext(c.now(), tried);
    if (!next) return good(r, liExplain);
    liVersion = next;
  }
}
const esc = (s: string) => s.replace(/[\\|{}@[\]()<>#*_~]/g, '\\$&');
/** LinkedIn's "little text": reserved characters escaped, hashtags marked up */
export const littleText = (s: string) => s.split(/((?<![\p{L}\p{N}_&/])#[\p{L}\p{N}\p{M}_]+)/u).map((p, i) => (i % 2 ? `{hashtag|\\#|${esc(p.slice(1))}}` : esc(p))).join('');
const etag = (v: string | null) => (v || '').replace(/^W\//, '').replace(/^"|"$/g, '');
const liUrl = (urn: string) => `https://www.linkedin.com/feed/update/${urn}/`;
export const linkedin: PlatformApi = {
  platform: 'linkedin',
  authorize: ({ app, redirect, state }) => query('https://www.linkedin.com/oauth/v2/authorization', { response_type: 'code', client_id: app.id, redirect_uri: redirect, state, scope: app.options.pages ? 'w_member_social w_organization_social r_organization_social rw_organization_admin' : 'openid profile w_member_social' }),
  async exchange(c, { app, redirect, code }) {
    const d = good(await c.http('https://www.linkedin.com/oauth/v2/accessToken', { form: { grant_type: 'authorization_code', code, redirect_uri: redirect, client_id: app.id, client_secret: app.secret } })).data;
    const tokens: Tokens = { access: d.access_token, refresh: d.refresh_token || null, expiresAt: c.now() + (n(d.expires_in) || 60 * 86400) * 1000, refreshExpiresAt: n(d.refresh_token_expires_in) ? c.now() + n(d.refresh_token_expires_in)! * 1000 : null, scopes: String(d.scope || '').split(/[ ,]+/).filter(Boolean) };
    if (!app.options.pages) {
      const u = good(await c.http('https://api.linkedin.com/v2/userinfo', { token: tokens.access })).data;
      return [{ remoteId: `urn:li:person:${u.sub}`, name: u.name, handle: u.name, photo: u.picture || null, extra: { kind: 'person' }, tokens }];
    }
    const acl = (await li(c, '/organizationAcls?q=roleAssignee&role=ADMINISTRATOR&state=APPROVED', tokens.access)).data, out = [];
    for (const e of (acl.elements || []).slice(0, 25)) { const urn = String(e.organization), o = (await li(c, `/organizations/${urn.split(':').pop()}`, tokens.access)).data; out.push({ remoteId: urn, name: o.localizedName, handle: o.vanityName || o.localizedName, photo: null, extra: { kind: 'page' }, tokens }); }
    if (!out.length) throw new SocialError('refused', 'You don’t manage a LinkedIn page that this app can post to.');
    return out;
  },
  refresh: async (c, app, t) => {
    if (!t.refresh) throw new SocialError('auth', 'LinkedIn access lasts 60 days and has ended. Connect it again.');
    const d = good(await c.http('https://www.linkedin.com/oauth/v2/accessToken', { form: { grant_type: 'refresh_token', refresh_token: t.refresh, client_id: app!.id, client_secret: app!.secret } }), (r) => (r.status === 400 ? new SocialError('auth', 'LinkedIn ended Margin’s access.') : null)).data;
    return { access: d.access_token, refresh: d.refresh_token || t.refresh, expiresAt: c.now() + (n(d.expires_in) || 60 * 86400) * 1000 };
  },
  renewMs: 5 * MIN,
  async publish(j) {
    const token = j.account.token, owner = j.account.remoteId, urns: string[] = j.state.urns || [];
    for (const m of j.media.slice(urns.length)) {
      if (m.kind === 'image') {
        const v = (await li(j, '/images?action=initializeUpload', token, { json: { initializeUploadRequest: { owner } } })).data.value;
        good(await j.http(trusted(v.uploadUrl, ['linkedin.com', 'licdn.com']), { method: 'PUT', token, headers: { 'Content-Type': m.mime }, body: await slice(m), timeout: 5 * MIN }));
        urns.push(v.image);
      } else {
        const v = (await li(j, '/videos?action=initializeUpload', token, { json: { initializeUploadRequest: { owner, fileSizeBytes: m.size, uploadCaptions: false, uploadThumbnail: false } } })).data.value, parts: string[] = [];
        for (const p of v.uploadInstructions) parts.push(etag(good(await j.http(trusted(p.uploadUrl, ['linkedin.com', 'licdn.com']), { method: 'PUT', headers: { 'Content-Type': 'application/octet-stream' }, body: await slice(m, p.firstByte, p.lastByte + 1), timeout: 5 * MIN })).headers.get('etag')));
        await li(j, '/videos?action=finalizeUpload', token, { json: { finalizeUploadRequest: { video: v.video, uploadToken: v.uploadToken || '', uploadedPartIds: parts } } });
        urns.push(v.video);
      }
      j.save({ urns });
    }
    for (const u of urns) {
      const s = (await li(j, `/${u.includes(':video:') ? 'videos' : 'images'}/${encodeURIComponent(u)}`, token)).data.status;
      if (s === 'PROCESSING_FAILED') throw new SocialError('refused', 'LinkedIn couldn’t process this media.');
      if (s !== 'AVAILABLE') return { wait: 10 * SEC };
    }
    const alt = (i: number) => j.media[i].alt.slice(0, 4000) || undefined, link = j.content.link.trim(), title = j.content.title.trim();
    const content = urns.length > 1 ? { multiImage: { images: urns.map((id, i) => ({ id, altText: alt(i) })) } } : urns.length ? { media: { id: urns[0], ...(j.media[0].kind === 'image' ? { altText: alt(0) } : { title: title || undefined }) } } : link ? { article: { source: link, title: title || new URL(link).hostname.replace(/^www\./, '') } } : undefined;
    const r = await j.commit(() => li(j, '/posts', token, { json: { author: owner, commentary: littleText(j.text), visibility: 'PUBLIC', distribution: { feedDistribution: 'MAIN_FEED', targetEntities: [], thirdPartyDistributionChannels: [] }, lifecycleState: 'PUBLISHED', isReshareDisabledByAuthor: false, ...(content ? { content } : {}) } }).catch((e) => {
      // LinkedIn names the existing post when the same thing is sent twice
      const dup = e instanceof SocialError && j.state.again ? /urn:li:(share|ugcPost):\d+/.exec(e.message) : null;
      if (dup) return { headers: new Headers({ 'x-restli-id': dup[0] }) };
      throw e;
    }));
    const urn = r.headers.get('x-restli-id') || '';
    if (!urn) throw new SocialError('lost', 'LinkedIn didn’t say which post it made.');
    return { done: true, remoteId: urn, url: liUrl(urn) };
  },
  async settle(j) {
    // a person's own posts can't be read back, but a page's can
    if (!j.account.scopes.includes('r_organization_social') || !j.account.remoteId.includes(':organization:')) return 'unknown';
    const d = (await li(j, `/posts?q=author&author=${encodeURIComponent(j.account.remoteId)}&count=10&sortBy=CREATED`, j.account.token, { headers: { 'X-RestLi-Method': 'FINDER' } })).data;
    const want = littleText(j.text), hit = (d.elements || []).find((p: any) => p.commentary === want && !j.claimed(p.id) && Number(p.createdAt) >= (j.state.commit || j.startedAt) - 90 * SEC);
    return hit ? { done: true, remoteId: hit.id, url: liUrl(hit.id) } : 'unseen';
  },
  canStats: (s) => s.includes('rw_organization_admin'), // a person's own numbers aren't available to small apps
  async stats(c, a, sent) {
    const org = encodeURIComponent(a.remoteId), size = (await li(c, `/networkSizes/${org}?edgeType=COMPANY_FOLLOWED_BY_MEMBER`, a.token)).data, items = [];
    for (const kind of ['share', 'ugcPost'] as const) { // two calls cover everything sent lately
      const mine = sent.filter((p) => p.remoteId.startsWith(`urn:li:${kind}:`));
      if (!mine.length) continue;
      const d = (await li(c, `/organizationalEntityShareStatistics?q=organizationalEntity&organizationalEntity=${org}&${kind}s=List(${mine.map((p) => encodeURIComponent(p.remoteId)).join(',')})`, a.token)).data;
      for (const p of mine) { const t = (d.elements || []).find((e: any) => e[kind] === p.remoteId)?.totalShareStatistics; if (t) items.push({ ...p, metrics: { impressions: n(t.impressionCount), reach: n(t.uniqueImpressionsCount), likes: n(t.likeCount), comments: n(t.commentCount), shares: n(t.shareCount) } }); }
    }
    return { followers: n(size?.firstDegreeSize), items };
  },
};

// --- Bluesky ----------------------------------------------------------------------------
const bsExplain: Explain = (r) => {
  const e = r.data?.error;
  if (e === 'ExpiredToken' || e === 'InvalidToken') return new SocialError('auth', 'Bluesky ended Margin’s access.');
  if (e === 'AuthenticationRequired' || e === 'AuthFactorTokenRequired') return new SocialError('refused', 'Bluesky didn’t accept that handle and app password. Create an app password in Bluesky under Settings → Privacy and security.');
  return null;
};
const bs = async (c: Ctx, base: string, method: string, token: string | undefined, o: object = {}) => good(await c.http(`${base}/xrpc/${method}`, { token, ...o }), bsExplain).data;
const jwtEnd = (jwt: string): number | null => { try { return JSON.parse(Buffer.from(jwt.split('.')[1], 'base64url').toString()).exp * 1000 || null; } catch { return null; } };
const PUBLIC = 'https://public.api.bsky.app';
const B32 = '234567abcdefghijklmnopqrstuvwxyz';
/** a record key in Bluesky's own time-ordered form. Chosen here, once, so sending twice can't make two posts */
export function tid(ms: number): string { let v = (BigInt(ms) * 1000n << 10n) | BigInt(crypto.randomInt(1024)), s = ''; for (let i = 0; i < 13; i++) { s = B32[Number(v & 31n)] + s; v >>= 5n; } return s; }
const bytes = (s: string) => Buffer.byteLength(s, 'utf8');
/** links and hashtags have to be marked by where their bytes are */
export function facets(text: string) {
  const out: { index: { byteStart: number; byteEnd: number }; features: object[] }[] = [];
  const add = (at: number, s: string, f: object) => out.push({ index: { byteStart: bytes(text.slice(0, at)), byteEnd: bytes(text.slice(0, at)) + bytes(s) }, features: [f] });
  for (const m of text.matchAll(/https?:\/\/[^\s]+/g)) { const u = m[0].replace(/[.,;:!?)\]]+$/, ''); add(m.index!, u, { $type: 'app.bsky.richtext.facet#link', uri: u }); }
  for (const m of text.matchAll(/(?<![\p{L}\p{N}_/&])#([\p{L}\p{N}\p{M}_]+)/gu)) if (!out.some((f) => bytes(text.slice(0, m.index!)) >= f.index.byteStart && bytes(text.slice(0, m.index!)) < f.index.byteEnd)) add(m.index!, m[0], { $type: 'app.bsky.richtext.facet#tag', tag: m[1] });
  return out;
}
const bsUrl = (a: Acct, rkey: string) => `https://bsky.app/profile/${a.handle || a.remoteId}/post/${rkey}`;
export const bluesky: PlatformApi = {
  platform: 'bluesky', renewMs: 5 * MIN,
  async password(c, handle, password) {
    const id = handle.trim().replace(/^@/, ''), s = await bs(c, 'https://bsky.social', 'com.atproto.server.createSession', undefined, { json: { identifier: id, password } });
    const pds = trusted(s.didDoc?.service?.find((x: any) => String(x.id).endsWith('#atproto_pds'))?.serviceEndpoint || 'https://bsky.social', ['bsky.network', 'bsky.social']).replace(/\/$/, '');
    const p = await bs(c, PUBLIC, 'app.bsky.actor.getProfile', undefined, { query: { actor: s.did } }).catch(() => null);
    return [{ remoteId: s.did, name: p?.displayName || s.handle, handle: s.handle, photo: p?.avatar || null, followers: n(p?.followersCount), meta: { pds }, tokens: { access: s.accessJwt, refresh: s.refreshJwt, expiresAt: jwtEnd(s.accessJwt) || c.now() + 60 * MIN, refreshExpiresAt: jwtEnd(s.refreshJwt), scopes: ['post'] } }];
  },
  async refresh(c, _app, t, meta) { const s = await bs(c, meta.pds, 'com.atproto.server.refreshSession', t.refresh!, { method: 'POST' }); return { access: s.accessJwt, refresh: s.refreshJwt, expiresAt: jwtEnd(s.accessJwt) || c.now() + 60 * MIN, refreshExpiresAt: jwtEnd(s.refreshJwt) }; },
  revoke: (c, _app, t, meta) => c.http(`${meta.pds}/xrpc/com.atproto.server.deleteSession`, { method: 'POST', token: t.refresh || '' }),
  async publish(j): Promise<Outcome> {
    const { token, remoteId: did, meta } = j.account, pds: string = meta.pds, ratio = (m: MediaFile) => (m.width && m.height ? { aspectRatio: { width: m.width, height: m.height } } : {});
    let embed: object | undefined;
    const [first] = j.media, link = j.content.link.trim();
    if (first?.kind === 'video') {
      if (!j.state.blob) {
        if (!j.state.job) {
          const service = await bs(j, pds, 'com.atproto.server.getServiceAuth', token, { query: { aud: `did:web:${new URL(pds).hostname}`, lxm: 'com.atproto.repo.uploadBlob', exp: Math.floor(j.now() / 1000) + 1800 } });
          const r = await j.http('https://video.bsky.app/xrpc/app.bsky.video.uploadVideo', { method: 'POST', token: service.token, query: { did, name: `${j.account.id.slice(0, 8)}.mp4` }, headers: { 'Content-Type': 'video/mp4' }, body: await slice(first), timeout: 15 * MIN });
          const s = r.data?.jobStatus || r.data;
          if (!s?.jobId) good(r, bsExplain);
          if (!s?.jobId) throw new SocialError('refused', 'Bluesky didn’t accept the video.');
          j.save({ job: s.jobId, blob: s.blob });
        }
        if (!j.state.blob) {
          const s = (await bs(j, 'https://video.bsky.app', 'app.bsky.video.getJobStatus', undefined, { query: { jobId: j.state.job } })).jobStatus;
          if (s.blob) j.save({ blob: s.blob });
          else if (s.state === 'JOB_STATE_FAILED') throw new SocialError('refused', `Bluesky couldn’t process this video: ${s.error || s.message || 'no reason given'}`);
          else return { wait: 5 * SEC };
        }
      }
      embed = { $type: 'app.bsky.embed.video', video: j.state.blob, alt: first.alt || undefined, ...ratio(first) };
    } else if (first) {
      const blobs: object[] = j.state.blobs || [];
      for (const m of j.media.slice(blobs.length)) {
        const small = m.size > 1_000_000;
        if (small && !m.has('small')) throw new SocialError('refused', `${m.name} is too large for Bluesky (about 1 MB). Add it to the library again so Margin can make a smaller copy.`);
        const blob = await fs.openAsBlob(m.file(small ? 'small' : ''));
        blobs.push((await bs(j, pds, 'com.atproto.repo.uploadBlob', token, { method: 'POST', headers: { 'Content-Type': small ? 'image/jpeg' : m.mime }, body: blob, timeout: 2 * MIN })).blob); j.save({ blobs });
      }
      embed = { $type: 'app.bsky.embed.images', images: j.media.map((m, i) => ({ alt: m.alt, image: blobs[i], ...ratio(m) })) };
    } else if (link) embed = { $type: 'app.bsky.embed.external', external: { uri: link, title: j.content.title.trim() || new URL(link).hostname.replace(/^www\./, ''), description: '' } };
    if (!j.state.rkey) j.save({ rkey: tid(j.now()), createdAt: new Date(j.now()).toISOString() });
    await j.commit(() => bs(j, pds, 'com.atproto.repo.createRecord', token, { json: { repo: did, collection: 'app.bsky.feed.post', rkey: j.state.rkey, record: { $type: 'app.bsky.feed.post', text: j.text, createdAt: j.state.createdAt, facets: facets(j.text), ...(embed ? { embed } : {}) } } }));
    return { done: true, remoteId: `at://${did}/app.bsky.feed.post/${j.state.rkey}`, url: bsUrl(j.account, j.state.rkey) };
  },
  async settle(j) {
    if (!j.state.rkey) return 'absent';
    const r = await j.http(`${j.account.meta.pds}/xrpc/com.atproto.repo.getRecord`, { query: { repo: j.account.remoteId, collection: 'app.bsky.feed.post', rkey: j.state.rkey } });
    if (r.status === 200) return { done: true, remoteId: r.data.uri, url: bsUrl(j.account, j.state.rkey) };
    if (r.status === 404 || r.data?.error === 'RecordNotFound') return 'absent';
    good(r, bsExplain);
    return 'unknown';
  },
  canStats: () => true,
  async stats(c, a) {
    const p = await bs(c, PUBLIC, 'app.bsky.actor.getProfile', undefined, { query: { actor: a.remoteId } });
    const d = await bs(c, PUBLIC, 'app.bsky.feed.getAuthorFeed', undefined, { query: { actor: a.remoteId, limit: 50, filter: 'posts_no_replies' } });
    return { followers: n(p.followersCount), items: (d.feed || []).filter((f: any) => !f.reason && f.post.author.did === a.remoteId).map(({ post }: any) => ({ remoteId: post.uri, url: bsUrl(a, post.uri.split('/').pop()), text: post.record?.text || '', at: post.indexedAt, metrics: { likes: n(post.likeCount), comments: n(post.replyCount), shares: (n(post.repostCount) ?? 0) + (n(post.quoteCount) ?? 0), saves: n(post.bookmarkCount) } })) };
  },
};
