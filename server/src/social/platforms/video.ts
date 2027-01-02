// YouTube, TikTok and Pinterest. Files go up straight from the server's disk in
// slices, never held in memory whole.

import fs from 'node:fs';
import { good, SocialError, trusted, type Explain, type Reply } from '../http';
import type { MediaFile } from '../media';
import { DAY, findSent, MIN, n, query, SEC, type Ctx, type Job, type PlatformApi, type PlatformApp, type Tokens } from './types';

export const slice = async (m: MediaFile, from = 0, to = m.size) => (await fs.openAsBlob(m.file(), { type: m.mime })).slice(from, to, m.mime);
const MB = 1024 * 1024;

// --- YouTube ------------------------------------------------------------------------
const YT = 'https://www.googleapis.com/youtube/v3';
const ytExplain: Explain = (r: Reply) => {
  const e = r.data?.error;
  if (typeof e === 'string') return e === 'invalid_grant' ? new SocialError('auth', 'Google ended Margin’s access to this channel.') : new SocialError(r.status >= 500 ? 'lost' : 'refused', String(r.data.error_description || e));
  const why = e?.errors?.[0]?.reason as string | undefined;
  if (!why) return null;
  if (why === 'quotaExceeded' || why === 'dailyLimitExceeded') return new SocialError('rate', 'Your Google project’s YouTube allowance for today is used up. It resets at midnight Pacific time.', 3 * 60 * MIN);
  if (why === 'rateLimitExceeded' || why === 'userRateLimitExceeded') return new SocialError('rate', 'YouTube asked Margin to slow down.', 5 * MIN);
  if (why === 'uploadLimitExceeded') return new SocialError('rate', 'This channel has reached YouTube’s upload limit for the day.', 6 * 60 * MIN);
  if (why === 'youtubeSignupRequired') return new SocialError('refused', 'That Google account has no YouTube channel yet.');
  return null;
};
export const yt = async (c: Ctx, path: string, token: string, q: Record<string, any>) => good(await c.http(`${YT}/${path}`, { token, query: q }), ytExplain).data;
export const googleTokens = async (c: Ctx, form: Record<string, string>): Promise<Tokens> => {
  const d = good(await c.http('https://oauth2.googleapis.com/token', { form }), ytExplain).data;
  return { access: d.access_token, refresh: d.refresh_token, expiresAt: c.now() + (n(d.expires_in) || 3600) * 1000, refreshExpiresAt: n(d.refresh_token_expires_in) ? c.now() + n(d.refresh_token_expires_in)! * 1000 : undefined, scopes: d.scope ? String(d.scope).split(' ').map((s) => s.replace('https://www.googleapis.com/auth/', '')) : undefined };
};
/** where an upload stands: finished, or how many bytes arrived */
async function ytSession(j: Job): Promise<{ id: string } | { at: number } | null> {
  const size = j.media[0].size, r = await j.http(j.state.session, { method: 'PUT', token: j.account.token, headers: { 'Content-Range': `bytes */${size}` }, body: '' });
  if (r.status === 200 || r.status === 201) return { id: String(r.data.id) };
  if (r.status === 308) { const m = /-(\d+)$/.exec(r.headers.get('range') || ''); return { at: m ? Number(m[1]) + 1 : 0 }; }
  if (r.status === 404 || r.status === 410) return null;
  good(r, ytExplain);
  return null;
}
export const youtube: PlatformApi = {
  platform: 'youtube', renewMs: 5 * MIN,
  authorize: ({ app, redirect, state, challenge }) => query('https://accounts.google.com/o/oauth2/v2/auth', { client_id: app.id, redirect_uri: redirect, response_type: 'code', state, access_type: 'offline', prompt: 'consent select_account', code_challenge: challenge, code_challenge_method: 'S256', scope: 'https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.readonly' }),
  async exchange(c, { app, redirect, code, verifier }) {
    const t = await googleTokens(c, { grant_type: 'authorization_code', code, redirect_uri: redirect, client_id: app.id, client_secret: app.secret, code_verifier: verifier });
    if (!t.refresh) throw new SocialError('refused', 'Google didn’t give lasting access. Connect again.');
    if (t.scopes && !t.scopes.includes('youtube.upload')) throw new SocialError('refused', 'Google wasn’t given permission to upload. Connect again and tick every box.');
    const d = await yt(c, 'channels', t.access, { part: 'snippet,statistics', mine: 'true' });
    if (!d.items?.length) throw new SocialError('refused', 'That Google account has no YouTube channel.');
    return d.items.map((x: any) => ({ remoteId: x.id, name: x.snippet.title, handle: x.snippet.customUrl || x.snippet.title, photo: x.snippet.thumbnails?.default?.url || null, followers: x.statistics?.hiddenSubscriberCount ? null : n(x.statistics?.subscriberCount), tokens: t }));
  },
  refresh: (c, app, t) => googleTokens(c, { grant_type: 'refresh_token', refresh_token: t.refresh!, client_id: app!.id, client_secret: app!.secret }),
  revoke: (c, _a, t) => c.http('https://oauth2.googleapis.com/revoke', { form: { token: t.refresh || t.access } }),
  async publish(j) {
    const [m] = j.media, token = j.account.token, url = (id: string) => (m.width && m.height && m.height >= m.width && (m.duration ?? 999) <= 180 ? `https://www.youtube.com/shorts/${id}` : `https://www.youtube.com/watch?v=${id}`);
    if (!j.state.video) {
      let from = 0;
      if (j.state.session) { const s = await ytSession(j); if (!s) j.save({ session: undefined }); else if ('id' in s) j.save({ video: s.id, sent: true }); else from = s.at; }
      if (!j.state.session) {
        const r = good(await j.http('https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet%2Cstatus', {
          token, headers: { 'X-Upload-Content-Length': String(m.size), 'X-Upload-Content-Type': m.mime },
          json: { snippet: { title: j.content.title.trim(), description: j.text, categoryId: '22' }, status: { privacyStatus: j.content.youtube.privacy, selfDeclaredMadeForKids: !!j.content.youtube.kids, containsSyntheticMedia: j.content.ai } },
        }), ytExplain);
        j.save({ session: trusted(r.headers.get('location'), ['googleapis.com']) });
      }
      if (!j.state.video) {
        // the video exists once the last byte lands, so the whole upload is the step to be careful with
        const r = await j.commit(async () => good(await j.http(j.state.session, { method: 'PUT', token, headers: { 'Content-Type': m.mime, ...(from ? { 'Content-Range': `bytes ${from}-${m.size - 1}/${m.size}` } : {}) }, body: await slice(m, from), timeout: 25 * MIN }), ytExplain));
        j.save({ video: String(r.data.id), sent: true });
      }
    }
    const id: string = j.state.video, v = (await yt(j, 'videos', token, { part: 'status,processingDetails', id })).items?.[0];
    const why = v?.status?.rejectionReason || v?.status?.failureReason;
    if (why) throw new SocialError('failed', `YouTube rejected the video: ${String(why).replace(/([A-Z])/g, ' $1').toLowerCase()}.`);
    const ready = v?.status?.uploadStatus === 'processed';
    if (!j.state.uploadedAt) j.save({ uploadedAt: j.now() });
    const note: string[] = [];
    if (j.thumbnail && !j.state.thumb) {
      if (!ready && j.now() - j.state.uploadedAt < 30 * MIN) return { wait: 30 * SEC };
      try { good(await j.http('https://www.googleapis.com/upload/youtube/v3/thumbnails/set', { method: 'POST', query: { videoId: id }, token, headers: { 'Content-Type': j.thumbnail.mime }, body: await slice(j.thumbnail), timeout: 2 * MIN }), ytExplain); }
      catch { note.push('YouTube didn’t accept the thumbnail. Custom thumbnails need a verified phone number on the channel.'); }
      j.save({ thumb: true });
    }
    if (!ready && j.now() - j.state.uploadedAt < 10 * MIN) return { wait: 30 * SEC };
    if (!ready) note.push('YouTube is still processing it.');
    if (v?.status?.privacyStatus && v.status.privacyStatus !== j.content.youtube.privacy) note.push(`YouTube set it to ${v.status.privacyStatus}.`);
    return { done: true, remoteId: id, url: url(id), note: note.join(' ') || null };
  },
  async settle(j) {
    if (!j.state.session) return 'absent';
    const s = await ytSession(j);
    if (!s) return 'unknown';
    if ('id' in s) { j.save({ video: s.id, sent: true }); return { wait: SEC }; }
    return 'absent'; // part-way: publish() carries on from the last byte
  },
  canStats: () => true,
  async stats(c, a) {
    const ch = (await yt(c, 'channels', a.token, { part: 'statistics,contentDetails', id: a.remoteId })).items?.[0];
    const list = ch?.contentDetails?.relatedPlaylists?.uploads, ids: string[] = list ? ((await yt(c, 'playlistItems', a.token, { part: 'contentDetails', playlistId: list, maxResults: 50 }).catch((e) => { if (e instanceof SocialError && e.kind === 'refused') return { items: [] }; throw e; })).items || []).map((x: any) => x.contentDetails.videoId) : [];
    const vids = ids.length ? (await yt(c, 'videos', a.token, { part: 'snippet,statistics', id: ids.join(',') })).items || [] : [];
    return { followers: ch?.statistics?.hiddenSubscriberCount ? null : n(ch?.statistics?.subscriberCount), items: vids.map((v: any) => ({ remoteId: v.id, url: `https://www.youtube.com/watch?v=${v.id}`, text: [v.snippet.title, v.snippet.description].filter(Boolean).join('\n'), at: v.snippet.publishedAt, metrics: { views: n(v.statistics?.viewCount), likes: n(v.statistics?.likeCount), comments: n(v.statistics?.commentCount) } })) };
  },
};

// --- TikTok ---------------------------------------------------------------------------
const TT = 'https://open.tiktokapis.com/v2';
const TT_SAY: Record<string, string> = {
  unaudited_client_can_only_post_to_private_accounts: 'TikTok hasn’t approved your developer app, so it can only post as “Only me” to a private account. Use “Send to my TikTok inbox” instead.',
  privacy_level_option_mismatch: 'TikTok doesn’t allow that audience for this account right now. Choose again.',
  spam_risk_too_many_pending_share: 'Five uploads are already waiting in your TikTok inbox. Finish or delete some first.',
  spam_risk_user_banned_from_posting: 'TikTok has stopped this account from posting.',
  duration_check_failed: 'TikTok says the video is too long or too short.', file_format_check_failed: 'TikTok can’t read this video format. Use an H.264 MP4.', frame_rate_check_failed: 'TikTok needs 23 to 60 frames a second.', picture_size_check_failed: 'TikTok needs each side of the video between 360 and 4096 pixels.',
};
const ttError = (code: string, message = ''): SocialError => {
  if (['access_token_invalid', 'scope_not_authorized', 'auth_removed', 'invalid_grant'].includes(code)) return new SocialError('auth', 'TikTok ended Margin’s access to this account.');
  if (code === 'rate_limit_exceeded') return new SocialError('rate', 'TikTok asked Margin to slow down.', 2 * MIN);
  if (['spam_risk_too_many_posts', 'reached_active_user_cap'].includes(code)) return new SocialError('rate', 'TikTok’s posting limit for the day is used up.', 6 * 60 * MIN);
  if (code === 'internal_error' || code === 'internal') return new SocialError('lost', 'TikTok had a problem.');
  return new SocialError('refused', TT_SAY[code] || `TikTok refused this: ${message || code.replace(/_/g, ' ')}`.slice(0, 300));
};
const ttExplain: Explain = (r) => {
  const e = r.data?.error;
  if (typeof e === 'string' && e) return ttError(e, r.data.error_description);
  if (e?.code && e.code !== 'ok') return ttError(e.code, e.message);
  return null;
};
const tt = async (c: Ctx, path: string, token: string, json?: unknown) => good(await c.http(`${TT}${path}`, { token, ...(json === undefined ? {} : { json }), headers: json === undefined ? {} : { 'Content-Type': 'application/json; charset=UTF-8' } }), ttExplain);
const ttTokens = async (c: Ctx, app: PlatformApp, form: Record<string, string>) => {
  const d = good(await c.http(`${TT}/oauth/token/`, { form: { client_key: app.id, client_secret: app.secret, ...form } }), ttExplain).data;
  return { openId: String(d.open_id), access: d.access_token, refresh: d.refresh_token, expiresAt: c.now() + (n(d.expires_in) || 7200) * 1000, refreshExpiresAt: c.now() + (n(d.refresh_expires_in) || 180 * 86400) * 1000, scopes: String(d.scope || '').split(',').filter(Boolean) };
};
export const tiktok: PlatformApi = {
  platform: 'tiktok', renewMs: 10 * MIN,
  authorize: ({ app, redirect, state }) => query('https://www.tiktok.com/v2/auth/authorize/', { client_key: app.id, redirect_uri: redirect, response_type: 'code', state, disable_auto_auth: '1', scope: ['user.info.basic', 'user.info.profile', 'user.info.stats', 'video.list', 'video.upload', ...(app.options.direct ? ['video.publish'] : [])].join(',') }),
  async exchange(c, { app, redirect, code }) {
    const { openId, ...t } = await ttTokens(c, app, { grant_type: 'authorization_code', code, redirect_uri: redirect });
    if (!t.scopes.includes('video.upload') && !t.scopes.includes('video.publish')) throw new SocialError('refused', 'TikTok wasn’t given permission to upload. Connect again and leave everything switched on.');
    const u = (await tt(c, `/user/info/?fields=open_id,display_name,avatar_url${t.scopes.includes('user.info.profile') ? ',username' : ''}${t.scopes.includes('user.info.stats') ? ',follower_count' : ''}`, t.access)).data.data.user;
    return [{ remoteId: openId, name: u.display_name || u.username, handle: u.username || u.display_name, photo: u.avatar_url || null, followers: n(u.follower_count), tokens: t }];
  },
  async refresh(c, app, t) { const { openId: _, ...x } = await ttTokens(c, app!, { grant_type: 'refresh_token', refresh_token: t.refresh! }); return x; },
  revoke: (c, app, t) => c.http(`${TT}/oauth/revoke/`, { form: { client_key: app?.id, client_secret: app?.secret, token: t.access } }),
  async extra(c, a) {
    if (!a.scopes.includes('video.publish')) return {};
    const d = (await tt(c, '/post/publish/creator_info/query/', a.token, {})).data.data;
    return { privacy: d.privacy_level_options, noComment: d.comment_disabled, noDuet: d.duet_disabled, noStitch: d.stitch_disabled, maxSec: n(d.max_video_post_duration_sec) ?? undefined };
  },
  async publish(j) {
    const [m] = j.media, o = j.content.tiktok, token = j.account.token, direct = o.mode === 'direct';
    if (!j.state.sent) {
      // one piece up to 64 MB; larger files in 32 MB pieces, the last one taking the rest
      const chunk = m.size <= 64 * MB ? m.size : 32 * MB, count = Math.floor(m.size / chunk) || 1;
      if (direct) {
        if (!j.account.scopes.includes('video.publish')) throw new SocialError('refused', 'This connection can only send to the TikTok inbox. Turn on direct posting in Accounts, then connect TikTok again.');
        const x = await tiktok.extra!(j, j.account);
        if (!o.privacy || (x.privacy && !x.privacy.includes(o.privacy))) throw ttError('privacy_level_option_mismatch');
      }
      const source_info = { source: 'FILE_UPLOAD', video_size: m.size, chunk_size: chunk, total_chunk_count: count };
      const d = (await tt(j, direct ? '/post/publish/video/init/' : '/post/publish/inbox/video/init/', token, direct ? { post_info: { title: j.text, privacy_level: o.privacy, disable_comment: !o.comment, disable_duet: !o.duet, disable_stitch: !o.stitch, brand_organic_toggle: o.ownBrand, brand_content_toggle: o.paidBrand, is_aigc: j.content.ai }, source_info } : { source_info })).data.data;
      const to = trusted(d.upload_url, ['tiktokapis.com', 'tiktok.com']);
      j.save({ publishId: String(d.publish_id) });
      await j.commit(async () => {
        for (let i = 0; i < count; i++) {
          const a = i * chunk, b = i === count - 1 ? m.size : a + chunk;
          good(await j.http(to, { method: 'PUT', headers: { 'Content-Type': m.mime, 'Content-Range': `bytes ${a}-${b - 1}/${m.size}` }, body: await slice(m, a, b), timeout: 15 * MIN }));
        }
      });
      j.save({ sent: true });
      return { wait: 10 * SEC };
    }
    const r = await tt(j, '/post/publish/status/fetch/', token, { publish_id: j.state.publishId }), s = r.data.data;
    if (s.status === 'FAILED') throw new SocialError('failed', ttError(String(s.fail_reason || 'failed')).message);
    if (s.status === 'SEND_TO_USER_INBOX') return { done: true, remoteId: j.state.publishId, url: null, note: 'It’s in your TikTok inbox. Open TikTok, tap the notification, paste the caption and post it.' };
    if (s.status === 'PUBLISH_COMPLETE') {
      const id = /"publicaly_available_post_id"\s*:\s*\[\s*"?(\d+)/.exec(r.text)?.[1]; // too long for a JSON number
      return { done: true, remoteId: id || j.state.publishId, url: id ? `https://www.tiktok.com/@${j.account.handle.replace(/^@/, '')}/video/${id}` : null, note: id ? null : 'Posted. TikTok gives a link only for posts everyone can see.' };
    }
    return { wait: 20 * SEC };
  },
  async settle(j) {
    if (!j.state.publishId) return 'absent';
    const s = (await tt(j, '/post/publish/status/fetch/', j.account.token, { publish_id: j.state.publishId })).data.data;
    if (s.status === 'PROCESSING_UPLOAD' && n(s.uploaded_bytes) != null && n(s.uploaded_bytes)! < j.media[0].size) return 'absent'; // it never got the whole file, so this one can't post
    if (s.status === 'FAILED') return 'absent';
    j.save({ sent: true });
    return { wait: 5 * SEC };
  },
  canStats: (s) => s.includes('video.list'),
  async stats(c, a) {
    const u = a.scopes.includes('user.info.stats') ? (await tt(c, '/user/info/?fields=follower_count', a.token)).data.data.user : null;
    const d = (await tt(c, '/video/list/?fields=id,title,video_description,create_time,share_url,view_count,like_count,comment_count,share_count', a.token, { max_count: 20 })).data.data;
    return { followers: n(u?.follower_count), items: (d.videos || []).map((v: any) => ({ remoteId: String(v.id), url: v.share_url || null, text: v.video_description || v.title || '', at: new Date(Number(v.create_time) * 1000).toISOString(), metrics: { views: n(v.view_count), likes: n(v.like_count), comments: n(v.comment_count), shares: n(v.share_count) } })) };
  },
};

// --- Pinterest ------------------------------------------------------------------------
const PI = 'https://api.pinterest.com/v5';
const piExplain: Explain = (r) => {
  if (r.status === 403 && r.data?.code === 29) return new SocialError('refused', 'Your Pinterest app still has Trial access, which can’t make public Pins. Ask Pinterest for Standard access in your app’s settings.');
  if (r.status === 403 && /PINNER_DATA_ACCESS_DENIED/.test(r.text)) return new SocialError('refused', 'Pinterest only lets new apps post to business accounts. Switch this account to a free business account.');
  return null;
};
const pi = async (c: Ctx, path: string, token: string, o: { json?: unknown; query?: Record<string, any> } = {}) => good(await c.http(`${PI}${path}`, { token, ...o }), piExplain).data;
const piTokens = async (c: Ctx, app: PlatformApp, form: Record<string, string>): Promise<Tokens> => {
  const d = good(await c.http(`${PI}/oauth/token`, { headers: { Authorization: `Basic ${Buffer.from(`${app.id}:${app.secret}`).toString('base64')}` }, form }), (r) => (r.status === 400 && form.grant_type === 'refresh_token' ? new SocialError('auth', 'Pinterest ended Margin’s access.') : null)).data;
  return { access: d.access_token, refresh: d.refresh_token, expiresAt: c.now() + (n(d.expires_in) || 30 * 86400) * 1000, refreshExpiresAt: n(d.refresh_token_expires_in) ? c.now() + n(d.refresh_token_expires_in)! * 1000 : undefined, scopes: d.scope ? String(d.scope).split(/[ ,]+/) : undefined };
};
async function boards(c: Ctx, token: string) {
  const out: { id: string; name: string }[] = [];
  let bookmark: string | undefined;
  do { const d = await pi(c, '/boards', token, { query: { page_size: 250, bookmark } }); out.push(...(d.items || []).map((b: any) => ({ id: String(b.id), name: b.name }))); bookmark = d.bookmark || undefined; } while (bookmark && out.length < 1000);
  return out;
}
export const pinterest: PlatformApi = {
  platform: 'pinterest', renewMs: 10 * DAY,
  authorize: ({ app, redirect, state }) => query('https://www.pinterest.com/oauth/', { client_id: app.id, redirect_uri: redirect, response_type: 'code', state, scope: 'boards:read,boards:write,pins:read,pins:write,user_accounts:read' }),
  async exchange(c, { app, redirect, code }) {
    const t = await piTokens(c, app, { grant_type: 'authorization_code', code, redirect_uri: redirect }), u = await pi(c, '/user_account', t.access);
    return [{ remoteId: String(u.id || u.username), name: u.business_name || u.username, handle: u.username, photo: u.profile_image || null, followers: n(u.follower_count), extra: { boards: await boards(c, t.access), kind: u.account_type }, tokens: t }];
  },
  refresh: (c, app, t) => piTokens(c, app!, { grant_type: 'refresh_token', refresh_token: t.refresh! }),
  extra: async (c, a) => ({ boards: await boards(c, a.token) }),
  async publish(j) {
    const [m] = j.media, token = j.account.token;
    let media_source: Record<string, unknown>;
    if (m.kind === 'video') {
      if (!j.state.media) {
        const d = await pi(j, '/media', token, { json: { media_type: 'video' } }), form = new FormData();
        for (const [k, v] of Object.entries(d.upload_parameters || {})) form.set(k, String(v));
        form.set('file', await slice(m), 'video.mp4');
        good(await j.http(trusted(d.upload_url, ['amazonaws.com', 'pinterest.com', 'pinimg.com']), { method: 'POST', body: form, timeout: 20 * MIN }));
        j.save({ media: String(d.media_id) });
      }
      const s = (await pi(j, `/media/${j.state.media}`, token)).status;
      if (s === 'failed') throw new SocialError('refused', 'Pinterest couldn’t process this video.');
      if (s !== 'succeeded') return { wait: 15 * SEC };
      media_source = { source_type: 'video_id', media_id: j.state.media, ...(m.has('poster') ? { cover_image_url: j.address(m, 'poster') } : { cover_image_key_frame_time: 1 }) };
    } else media_source = j.media.length > 1 ? { source_type: 'multiple_image_urls', items: j.media.map((x) => ({ url: j.address(x) })) } : { source_type: 'image_url', url: j.address(m) };
    const r = await j.commit(() => pi(j, '/pins', token, { json: { board_id: j.board, title: j.content.title.trim() || undefined, description: j.text || undefined, link: j.content.link.trim() || undefined, alt_text: m.alt.slice(0, 500) || undefined, media_source } }));
    return { done: true, remoteId: String(r.id), url: `https://www.pinterest.com/pin/${r.id}/` };
  },
  async settle(j) {
    const d = await pi(j, `/boards/${j.board}/pins`, j.account.token, { query: { page_size: 25 } });
    const hit = findSent<any>(d.items || [], j, (p) => ({ id: String(p.id), text: p.description || '', at: /Z|[+-]\d\d:?\d\d$/.test(p.created_at) ? p.created_at : `${p.created_at}Z` }));
    return hit === 'unseen' || hit === 'unknown' ? hit : { done: true, remoteId: String(hit.id), url: `https://www.pinterest.com/pin/${hit.id}/` };
  },
  canStats: () => true,
  async stats(c, a) {
    const u = await pi(c, '/user_account', a.token), d = await pi(c, '/pins', a.token, { query: { page_size: 50, pin_metrics: 'true' } });
    return { followers: n(u.follower_count), items: (d.items || []).filter((p: any) => p.is_owner !== false).map((p: any) => { const m = p.pin_metrics?.lifetime_metrics || p.pin_metrics?.all_time || {}; return { remoteId: String(p.id), url: `https://www.pinterest.com/pin/${p.id}/`, text: [p.title, p.description].filter(Boolean).join('\n'), at: new Date(/Z|[+-]\d\d:?\d\d$/.test(p.created_at) ? p.created_at : `${p.created_at}Z`).toISOString(), metrics: { impressions: n(m.impression), likes: n(m.reaction), comments: n(m.comment), saves: n(m.save) } }; }) };
  },
};
