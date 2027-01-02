// Facebook Pages, Instagram (professional accounts linked to a Page, through Facebook's sign-in) and Threads.
// All three fetch pictures and videos from an address, so Margin has to be on https.

import { good, SocialError, trusted, type Explain, type Reply } from '../http';
import { DAY, findSent, MIN, n, query, SEC, type Acct, type Ctx, type Found, type Job, type Outcome, type PlatformApi, type PlatformApp, type ReadItem, type Settled } from './types';

export const FB = 'https://graph.facebook.com/v25.0', TH = 'https://graph.threads.net/v1.0';

const explain: Explain = (r: Reply) => {
  const e = r.data?.error;
  if (!e || typeof e !== 'object') return null;
  const text = String(e.error_user_msg || e.message || '').replace(/\s*Refer to https?:.*$/s, '').slice(0, 300), code = Number(e.code);
  if (code === 190 || code === 102) return new SocialError('auth', 'Meta no longer accepts Margin’s access to this account.');
  if ([4, 17, 32, 613, 80001, 80002].includes(code)) return new SocialError('rate', 'Meta asked Margin to slow down.', 30 * MIN);
  if (code === 9 || Number(e.error_subcode) === 2207042) return new SocialError('rate', 'This account reached its posting limit for the day.', 3 * 60 * MIN);
  if (r.status >= 500 || code === 1 || code === 2 || e.is_transient) return new SocialError('lost', text || 'Meta had a problem.');
  if (code === 10 || (code >= 200 && code < 300)) return new SocialError('refused', `${text} Connect this account again and allow everything Margin asks for.`);
  return new SocialError('refused', text || 'Meta refused this.');
};
export const askMeta = async (c: Ctx, url: string, token: string, o: { query?: Record<string, any>; form?: Record<string, any>; timeout?: number } = {}) => good(await c.http(url, { token, timeout: 60_000, ...o }), explain).data;
const ask = askMeta;
const later = (sec: unknown) => (n(sec) ? n(sec)! * 1000 : null);

// --- Facebook -------------------------------------------------------------------
const fbLink = async (j: Job, id: string) => { try { const u = (await ask(j, `${FB}/${id}`, j.account.token, { query: { fields: 'permalink_url' } })).permalink_url; return u ? (u.startsWith('http') ? u : `https://www.facebook.com${u}`) : null; } catch { return null; } };
const phase = (v: any, k: string) => v?.status?.[`${k}_phase`]?.status;
async function fbVideo(j: Job, id: string): Promise<{ state: 'ready' | 'error' | 'busy' | 'idle'; why?: string }> {
  const v = await ask(j, `${FB}/${id}`, j.account.token, { query: { fields: 'status' } });
  const bad = ['uploading', 'processing', 'publishing'].map((p) => v.status?.[`${p}_phase`]?.error?.message).find(Boolean);
  if (v.status?.video_status === 'error' || bad) return { state: 'error', why: bad };
  if (phase(v, 'publishing') === 'complete' || v.status?.publishing_phase?.publish_status === 'published') return { state: 'ready' };
  return { state: phase(v, 'publishing') === 'not_started' ? 'idle' : v.status?.video_status === 'ready' ? 'ready' : 'busy' };
}
async function fbDone(j: Job): Promise<Outcome> {
  const v = await fbVideo(j, j.state.video);
  if (v.state === 'error') throw new SocialError('failed', v.why || 'Facebook couldn’t process this video.');
  if (v.state !== 'ready') return { wait: 20 * SEC };
  return { done: true, remoteId: j.state.post || j.state.video, url: (await fbLink(j, j.state.video)) || `https://www.facebook.com/${j.state.video}` };
}

/** the Pages shared in Facebook's sign-in, with access to each that doesn't run out */
async function signedIn(c: Ctx, { app, redirect, code }: { app: PlatformApp; redirect: string; code: string }, fields: string): Promise<{ pages: any[]; user: string }> {
  const get = async (q: Record<string, string>) => good(await c.http(`${FB}/oauth/access_token`, { form: { client_id: app.id, client_secret: app.secret, ...q } }), explain).data.access_token as string;
  const user = await get({ grant_type: 'fb_exchange_token', fb_exchange_token: await get({ redirect_uri: redirect, code }) });
  const all: any[] = [];
  let after: string | undefined;
  do { const d = await ask(c, `${FB}/me/accounts`, user, { query: { fields: `id,name,access_token,tasks,${fields}`, limit: 100, after } }); all.push(...(d.data || [])); after = d.paging?.next ? d.paging.cursors?.after : undefined; } while (after && all.length < 500);
  const pages = all.filter((p) => p.access_token && (!p.tasks || p.tasks.includes('CREATE_CONTENT')));
  if (!pages.length) throw new SocialError('refused', all.length ? 'You don’t have permission to create content on those Pages.' : 'No Facebook Page was shared. Connect again and tick the Pages you want.');
  return { pages, user };
}
export const facebook: PlatformApi = {
  platform: 'facebook',
  authorize: ({ app, redirect, state }) => query('https://www.facebook.com/v25.0/dialog/oauth', { client_id: app.id, redirect_uri: redirect, state, response_type: 'code', scope: 'pages_show_list,pages_read_engagement,pages_manage_posts,read_insights,business_management' }),
  async exchange(c, o) {
    const { pages: ok } = await signedIn(c, o, 'username,followers_count,picture{url}');
    return ok.map((p): Found => ({ remoteId: String(p.id), name: p.name, handle: p.username || p.name, photo: p.picture?.data?.url || null, followers: n(p.followers_count), tokens: { access: p.access_token, expiresAt: null, scopes: ['pages_manage_posts', 'read_insights'] } }));
  },
  async publish(j) {
    const { token, remoteId: page } = j.account, [m] = j.media, post = (path: string, form: Record<string, any>, timeout = 60_000) => ask(j, `${FB}/${page}/${path}`, token, { form, timeout });
    if (j.state.sent) return fbDone(j);
    if (j.format === 'story' && m.kind === 'image') {
      if (!j.state.photo) j.save({ photo: (await post('photos', { url: j.address(m), published: 'false' })).id });
      const r = await j.commit(() => post('photo_stories', { photo_id: j.state.photo }));
      return { done: true, remoteId: String(r.post_id || j.state.photo), url: `https://www.facebook.com/${page}` };
    }
    if (j.format === 'reel' || j.format === 'story') {
      const path = j.format === 'reel' ? 'video_reels' : 'video_stories';
      if (!j.state.video) { const s = await post(path, { upload_phase: 'start' }); j.save({ video: String(s.video_id), upload: trusted(s.upload_url, ['facebook.com']) }); }
      if (!j.state.uploaded) {
        good(await j.http(j.state.upload, { method: 'POST', headers: { Authorization: `OAuth ${token}`, file_url: j.address(m) }, timeout: 5 * MIN }), explain);
        j.save({ uploaded: true });
      }
      const r = await j.commit(() => post(path, { upload_phase: 'finish', video_id: j.state.video, ...(j.format === 'reel' ? { video_state: 'PUBLISHED', description: j.text, title: j.content.title.trim() || undefined } : {}) }));
      j.save({ sent: true, post: r.post_id ? String(r.post_id) : undefined });
      return { wait: 15 * SEC };
    }
    if (m?.kind === 'video') {
      const r = await j.commit(() => post('videos', { file_url: j.address(m), description: j.text, title: j.content.title.trim() || undefined }, 10 * MIN));
      j.save({ sent: true, video: String(r.id) });
      return { wait: 20 * SEC };
    }
    if (j.media.length === 1) {
      const r = await j.commit(() => post('photos', { url: j.address(m), message: j.text || undefined, alt_text_custom: m.alt || undefined }));
      const id = String(r.post_id || r.id);
      return { done: true, remoteId: id, url: (await fbLink(j, id)) || `https://www.facebook.com/${id}` };
    }
    const photos: string[] = j.state.photos || [];
    for (const x of j.media.slice(photos.length)) { photos.push(String((await post('photos', { url: j.address(x), published: 'false', alt_text_custom: x.alt || undefined })).id)); j.save({ photos }); }
    const link = j.content.link.trim();
    const r = await j.commit(() => post('feed', { message: j.text || undefined, ...(photos.length ? { attached_media: JSON.stringify(photos.map((id) => ({ media_fbid: id }))) } : link ? { link } : {}) }));
    return { done: true, remoteId: String(r.id), url: (await fbLink(j, r.id)) || `https://www.facebook.com/${r.id}` };
  },
  async settle(j): Promise<Settled> {
    if (j.state.video && !j.state.sent && j.format !== 'post') {
      const v = await fbVideo(j, j.state.video);
      if (v.state === 'idle') return 'absent';
      if (v.state === 'error') return 'absent';
      j.save({ sent: true });
      return { wait: 5 * SEC };
    }
    const video = j.media[0]?.kind === 'video';
    if (j.format === 'story') { // stories have their own list and no words: only one that's new and unclaimed counts
      const d = await ask(j, `${FB}/${j.account.remoteId}/stories`, j.account.token, { query: { fields: 'post_id,creation_time,url' } }), at = (x: any) => (Number(x.creation_time) ? Number(x.creation_time) * 1000 : Date.parse(x.creation_time)), l = (d.data || []).filter((x: any) => at(x) >= j.state.commit - 90 * SEC && !j.claimed(String(x.post_id)));
      return l.length === 1 ? { done: true, remoteId: String(l[0].post_id), url: l[0].url || null } : 'unknown';
    }
    const d = await ask(j, `${FB}/${j.account.remoteId}/${video ? 'videos' : 'published_posts'}`, j.account.token, { query: { fields: `id,${video ? 'description' : 'message'},created_time,permalink_url`, limit: 15 } });
    const hit = findSent<any>(d.data || [], j, (x) => ({ id: String(x.id), text: x.message || x.description || '', at: x.created_time }));
    if (hit === 'unseen') return video ? 'unknown' : 'unseen'; // a new video can take long to be listed
    if (hit === 'unknown') return hit;
    return { done: true, remoteId: String(hit.id), url: hit.permalink_url?.startsWith('http') ? hit.permalink_url : `https://www.facebook.com${hit.permalink_url || `/${hit.id}`}` };
  },
  canStats: () => true,
  async stats(c, a) {
    const page = await ask(c, `${FB}/${a.remoteId}`, a.token, { query: { fields: 'followers_count' } });
    // comments belong to the people who wrote them, so Facebook guards them with a permission Margin doesn't ask for; reactions may follow.
    // One refused field refuses the whole list: leave it out and keep the rest.
    let d: any;
    for (const [i, extra] of [',reactions.limit(0).summary(true),comments.limit(0).summary(true)', ',reactions.limit(0).summary(true)', ''].entries()) {
      try { d = await ask(c, `${FB}/${a.remoteId}/published_posts`, a.token, { query: { fields: `id,message,created_time,permalink_url,shares${extra}`, limit: 25 } }); break; } catch (e) { if (!(e instanceof SocialError) || e.kind !== 'refused' || i === 2) throw e; }
    }
    let insights = true;
    const items: ReadItem[] = [];
    for (const p of d.data || []) {
      const got: Record<string, number | null> = {};
      if (insights) try { for (const x of (await ask(c, `${FB}/${p.id}/insights`, a.token, { query: { metric: 'post_media_view,post_total_media_view_unique', period: 'lifetime' } })).data || []) got[x.name] = n(x.values?.[0]?.value); } catch (e) { if (e instanceof SocialError && e.kind !== 'refused') throw e; insights = false; } // Pages under 100 followers have none
      items.push({ remoteId: String(p.id), url: p.permalink_url || null, text: p.message || '', at: new Date(p.created_time).toISOString(), metrics: { views: got.post_media_view ?? null, reach: got.post_total_media_view_unique ?? null, likes: n(p.reactions?.summary?.total_count), comments: n(p.comments?.summary?.total_count), shares: n(p.shares?.count) ?? 0 } });
    }
    return { followers: n(page.followers_count), items };
  },
};

// --- containers: Instagram and Threads work the same way ---------------------------
interface Flavour { base: string; make: string; publish: string; status: string }
const IGF: Flavour = { base: FB, make: 'media', publish: 'media_publish', status: 'status_code' }, THF: Flavour = { base: TH, make: 'threads', publish: 'threads_publish', status: 'status' };

async function containerState(j: Job, f: Flavour, id: string): Promise<string> {
  const r = await ask(j, `${f.base}/${id}`, j.account.token, { query: { fields: f === IGF ? 'status_code,status' : 'status,error_message' } });
  const s = r[f.status];
  if (s === 'ERROR') throw new SocialError('refused', `${f === IGF ? 'Instagram' : 'Threads'} couldn’t use this media: ${String((f === IGF ? r.status : r.error_message) || 'no reason given').slice(0, 200)}`);
  return s;
}
async function containers(j: Job, f: Flavour, parts: Record<string, any>[], parent: ((children: string[]) => Record<string, any>) | null, link: (id: string) => Promise<string | null>): Promise<Outcome> {
  const { remoteId, token } = j.account, make = async (form: Record<string, any>) => String((await ask(j, `${f.base}/${remoteId}/${f.make}`, token, { form })).id);
  const kids: string[] = j.state.kids || [];
  for (const p of parts.slice(kids.length)) { kids.push(await make(p)); j.save({ kids, madeAt: j.now() }); }
  if (parent && !j.state.container) {
    for (const k of kids) if ((await containerState(j, f, k)) !== 'FINISHED') return { wait: 12 * SEC };
    j.save({ container: await make(parent(kids)) });
  }
  const id: string = parent ? j.state.container : kids[0], s = await containerState(j, f, id);
  if (s === 'EXPIRED') { j.save({ kids: undefined, container: undefined }); return { wait: 2 * SEC }; } // a day old: build it again
  if (s === 'IN_PROGRESS') return { wait: j.now() - (j.state.madeAt || 0) < 40 * SEC ? 8 * SEC : 30 * SEC };
  const r = await j.commit(() => ask(j, `${f.base}/${remoteId}/${f.publish}`, token, { form: { creation_id: id } }));
  return { done: true, remoteId: String(r.id), url: await link(String(r.id)) };
}
async function settleContainer(j: Job, f: Flavour, list: string, text: string): Promise<Settled> {
  const id = j.state.container || j.state.kids?.[0];
  if (!id) return 'absent';
  if ((await containerState(j, f, id)) !== 'PUBLISHED') return 'absent';
  const d = await ask(j, `${f.base}/${list}`, j.account.token, { query: { fields: `id,${text},timestamp,permalink`, limit: 10 } });
  const hit = findSent<any>(d.data || [], j, (x) => ({ id: String(x.id), text: x[text] || '', at: x.timestamp })), sure = typeof hit === 'object' ? hit : null; // it is out; this only finds its address
  return { done: true, remoteId: String(sure?.id || id), url: sure?.permalink || null };
}

// --- Instagram --------------------------------------------------------------------
const igLink = (j: Job) => async (id: string) => { try { return (await ask(j, `${FB}/${id}`, j.account.token, { query: { fields: 'permalink' } })).permalink || null; } catch { return null; } };
export const instagram: PlatformApi = {
  platform: 'instagram',
  // business_management and ads_read (view only) are for Pages a business portfolio owns
  authorize: ({ app, redirect, state }) => query('https://www.facebook.com/v25.0/dialog/oauth', { client_id: app.id, redirect_uri: redirect, state, response_type: 'code', scope: 'instagram_basic,instagram_content_publish,instagram_manage_insights,pages_show_list,pages_read_engagement,business_management,ads_read' }),
  async exchange(c, o) {
    const { pages, user } = await signedIn(c, o, 'instagram_business_account{id,username,name,profile_picture_url,followers_count}');
    const scopes: string[] = ((await ask(c, `${FB}/me/permissions`, user)).data || []).filter((p: any) => p.status === 'granted').map((p: any) => String(p.permission));
    if (!scopes.includes('instagram_content_publish')) throw new SocialError('refused', 'Instagram wasn’t given permission to publish. Connect again and leave everything switched on.');
    const linked = pages.filter((p) => p.instagram_business_account?.id);
    if (!linked.length) throw new SocialError('refused', 'None of those Pages has an Instagram account Margin can use. It has to be a Business or Creator account linked to the Page. Then connect again and tick both.');
    return linked.map((p): Found => { const a = p.instagram_business_account; return { remoteId: String(a.id), name: a.name || a.username || p.name, handle: a.username || p.name, photo: a.profile_picture_url || null, followers: n(a.followers_count), tokens: { access: p.access_token, expiresAt: null, scopes } }; });
  },
  async publish(j) {
    const caption = j.format === 'story' ? undefined : j.text || undefined, [m] = j.media;
    if (!j.state.kids) {
      // the allowance differs between accounts, so it's read rather than assumed
      const q = await ask(j, `${FB}/${j.account.remoteId}/content_publishing_limit`, j.account.token, { query: { fields: 'quota_usage,config' } }).catch(() => null), l = q?.data?.[0];
      if (l?.config?.quota_total && l.quota_usage >= l.config.quota_total) throw new SocialError('rate', 'Instagram’s posting limit for the day is used up.', 2 * 60 * MIN);
    }
    const src = (x: typeof m) => (x.kind === 'video' ? { video_url: j.address(x) } : { image_url: j.address(x), alt_text: x.alt || undefined });
    if (j.format === 'story') return containers(j, IGF, [{ media_type: 'STORIES', ...(m.kind === 'video' ? { video_url: j.address(m) } : { image_url: j.address(m) }) }], null, igLink(j));
    if (j.media.length === 1) return containers(j, IGF, [m.kind === 'video' ? { media_type: 'REELS', ...src(m), caption, share_to_feed: 'true' } : { ...src(m), caption }], null, igLink(j));
    return containers(j, IGF, j.media.map((x) => ({ is_carousel_item: 'true', ...(x.kind === 'video' ? { media_type: 'VIDEO' } : {}), ...src(x) })), (kids) => ({ media_type: 'CAROUSEL', children: kids.join(','), caption }), igLink(j));
  },
  settle: (j) => settleContainer(j, IGF, `${j.account.remoteId}/media`, 'caption'),
  canStats: (s) => s.includes('instagram_manage_insights'),
  async stats(c, a) {
    const me = await ask(c, `${FB}/${a.remoteId}`, a.token, { query: { fields: 'followers_count' } });
    const d = await ask(c, `${FB}/${a.remoteId}/media`, a.token, { query: { fields: 'id,caption,timestamp,permalink,like_count,comments_count', limit: 25 } });
    const items: ReadItem[] = [];
    for (const m of d.data || []) {
      const got: Record<string, number | null> = {};
      try { for (const x of (await ask(c, `${FB}/${m.id}/insights`, a.token, { query: { metric: 'views,reach,saved,shares' } })).data || []) got[x.name] = n(x.values?.[0]?.value); } catch (e) { if (e instanceof SocialError && e.kind !== 'refused') throw e; } // too few viewers, or older than the account's switch to professional
      items.push({ remoteId: String(m.id), url: m.permalink || null, text: m.caption || '', at: new Date(m.timestamp).toISOString(), metrics: { views: got.views ?? null, reach: got.reach ?? null, likes: n(m.like_count), comments: n(m.comments_count), shares: got.shares ?? null, saves: got.saved ?? null } });
    }
    return { followers: n(me.followers_count), items };
  },
};

// --- Threads ----------------------------------------------------------------------
const thLink = (j: Job) => async (id: string) => { try { return (await ask(j, `${TH}/${id}`, j.account.token, { query: { fields: 'permalink' } })).permalink || null; } catch { return null; } };
export const threads: PlatformApi = {
  platform: 'threads', renewMs: 25 * DAY,
  authorize: ({ app, redirect, state }) => query('https://threads.com/oauth/authorize', { client_id: app.id, redirect_uri: redirect, response_type: 'code', state, scope: 'threads_basic,threads_content_publish,threads_manage_insights' }),
  async exchange(c, { app, redirect, code }) {
    const s = good(await c.http('https://graph.threads.net/oauth/access_token', { form: { client_id: app.id, client_secret: app.secret, grant_type: 'authorization_code', redirect_uri: redirect, code: code.replace(/#_$/, '') } }), explain).data;
    const l = good(await c.http('https://graph.threads.net/access_token', { query: { grant_type: 'th_exchange_token', client_secret: app.secret, access_token: s.access_token } }), explain).data;
    const me = await ask(c, `${TH}/me`, l.access_token, { query: { fields: 'id,username,name,threads_profile_picture_url' } });
    return [{ remoteId: String(me.id), name: me.name || me.username, handle: me.username, photo: me.threads_profile_picture_url || null, tokens: { access: l.access_token, expiresAt: c.now() + (later(l.expires_in) || 60 * DAY), scopes: ['threads_content_publish', 'threads_manage_insights'] } }];
  },
  async refresh(c, _app, t) { const d = good(await c.http('https://graph.threads.net/refresh_access_token', { query: { grant_type: 'th_refresh_token', access_token: t.access } }), explain).data; return { access: d.access_token, expiresAt: c.now() + (later(d.expires_in) || 60 * DAY) }; },
  async publish(j) {
    const text = j.text || undefined, link = j.content.link.trim(), part = (x: Job['media'][number]) => ({ media_type: x.kind === 'video' ? 'VIDEO' : 'IMAGE', [x.kind === 'video' ? 'video_url' : 'image_url']: j.address(x), alt_text: x.alt || undefined });
    if (!j.media.length) return containers(j, THF, [{ media_type: 'TEXT', text, link_attachment: link || undefined }], null, thLink(j));
    if (j.media.length === 1) return containers(j, THF, [{ ...part(j.media[0]), text }], null, thLink(j));
    return containers(j, THF, j.media.map((x) => ({ ...part(x), is_carousel_item: 'true' })), (kids) => ({ media_type: 'CAROUSEL', children: kids.join(','), text }), thLink(j));
  },
  settle: (j) => settleContainer(j, THF, 'me/threads', 'text'),
  canStats: (s) => s.includes('threads_manage_insights'),
  async stats(c: Ctx, a: Acct) {
    const f = await ask(c, `${TH}/me/threads_insights`, a.token, { query: { metric: 'followers_count' } }).catch(() => null);
    const d = await ask(c, `${TH}/me/threads`, a.token, { query: { fields: 'id,text,timestamp,permalink,media_type', limit: 25 } });
    const items: ReadItem[] = [];
    for (const t of (d.data || []).filter((x: any) => x.media_type !== 'REPOST_FACADE')) {
      const got: Record<string, number | null> = {};
      try { for (const x of (await ask(c, `${TH}/${t.id}/insights`, a.token, { query: { metric: 'views,likes,replies,reposts,quotes,shares' } })).data || []) got[x.name] = n(x.values?.[0]?.value); } catch (e) { if (e instanceof SocialError && e.kind !== 'refused') throw e; }
      const shares = [got.reposts, got.quotes, got.shares].filter((x): x is number => x != null);
      items.push({ remoteId: String(t.id), url: t.permalink || null, text: t.text || '', at: new Date(t.timestamp).toISOString(), metrics: { views: got.views ?? null, likes: got.likes ?? null, comments: got.replies ?? null, shares: shares.length ? shares.reduce((x, y) => x + y, 0) : null } });
    }
    return { followers: n(f?.data?.[0]?.total_value?.value), items };
  },
};
