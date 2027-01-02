// Other people's accounts, through each platform's own front door and the
// access the person already gave Margin. Only public figures, and only on
// platforms that offer them: TikTok, Facebook, Threads and X don't for free.

import type { Platform } from '@margin/shared';
import type { Accounts } from '../social/accounts';
import { good, SocialError } from '../social/http';
import { askMeta, FB } from '../social/platforms/meta';
import { yt } from '../social/platforms/video';
import { n } from '../social/platforms/types';

export const WATCHABLE: Platform[] = ['youtube', 'instagram', 'bluesky'];
export interface LookedUp { remoteId: string; name: string; handle: string; photo: string | null; url: string; followers: number | null; posts: SeenPost[] }
export interface SeenPost { remoteId: string; url: string | null; title: string; at: number; format: 'short' | 'video' | 'image' | 'text'; seconds: number | null; thumb: string | null; metrics: Record<string, number | null> }
type Spend = (units: number) => void;

const secs = (iso: string): number | null => { const m = /^P(?:(\d+)D)?T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/.exec(iso || ''); return m ? Number(m[1] || 0) * 86400 + Number(m[2] || 0) * 3600 + Number(m[3] || 0) * 60 + Number(m[4] || 0) : null; };
const http = (u: unknown) => (/^https:\/\//.test(String(u ?? '')) ? String(u) : null);

/** a pasted link or @handle → which platform and who */
export function readHandle(raw: string, platform: Platform | null): { platform: Platform; handle: string } | null {
  const s = raw.trim();
  try {
    const u = new URL(/^https?:/.test(s) ? s : `https://${s}`), h = u.hostname.replace(/^(www|m)\./, ''), p = u.pathname.split('/').filter(Boolean);
    if (/(^|\.)youtube\.com$/.test(h)) return p[0]?.startsWith('@') ? { platform: 'youtube', handle: decodeURIComponent(p[0]) } : p[0] === 'channel' && p[1] ? { platform: 'youtube', handle: p[1] } : null;
    if (/(^|\.)instagram\.com$/.test(h) && p[0]) return { platform: 'instagram', handle: p[0] };
    if (h === 'bsky.app' && p[0] === 'profile' && p[1]) return { platform: 'bluesky', handle: p[1] };
    if (/^https?:/.test(s)) return null;
  } catch { /* not a link */ }
  const handle = s.replace(/^@/, '');
  return platform && /^[\p{L}\p{N}._:-]{2,100}$/u.test(handle) ? { platform, handle: platform === 'youtube' && !/^UC[\w-]{22}$/.test(handle) ? '@' + handle : handle } : null;
}

export function createLookup(accounts: Accounts) {
  const c = accounts.ctx;
  /** the person's own connection to that platform */
  const own = async (uid: string, p: Platform) => {
    const a = accounts.rows(uid).filter((r) => r.platform === p && r.status === 'ok');
    if (!a.length) throw new SocialError('refused', p === 'youtube' ? 'Connect one of your own YouTube channels first. Margin reads public numbers through it.' : 'Connect one of your own Instagram accounts first. Instagram only answers professional accounts.');
    let fault: unknown;
    for (const r of a.slice(0, 3)) try { return await accounts.use(r.id); } catch (e) { fault = e; }
    throw fault;
  };
  const ytVideo = (v: any): SeenPost & { channel: string; channelId: string } => { const s = secs(v.contentDetails?.duration); return { remoteId: String(v.id), url: `https://www.youtube.com/watch?v=${v.id}`, title: String(v.snippet?.title || ''), at: Date.parse(v.snippet?.publishedAt) || 0, format: s != null && s <= 180 ? 'short' : 'video', seconds: s, thumb: http(v.snippet?.thumbnails?.medium?.url), metrics: { views: n(v.statistics?.viewCount), likes: n(v.statistics?.likeCount), comments: n(v.statistics?.commentCount) }, channel: String(v.snippet?.channelTitle || ''), channelId: String(v.snippet?.channelId || '') }; };
  const videos = async (token: string, ids: string[], spend: Spend) => { if (!ids.length) return []; spend(1); return ((await yt(c, 'videos', token, { part: 'snippet,statistics,contentDetails', id: ids.slice(0, 50).join(',') })).items || []).map(ytVideo); };

  const youtube = async (uid: string, handle: string, spend: Spend): Promise<LookedUp> => {
    const a = await own(uid, 'youtube'); spend(1);
    const ch = (await yt(c, 'channels', a.token, { part: 'snippet,statistics,contentDetails', ...(handle.startsWith('@') ? { forHandle: handle } : { id: handle }) })).items?.[0];
    if (!ch) throw new SocialError('refused', 'YouTube has no channel with that name. Paste the channel’s link.');
    const list = ch.contentDetails?.relatedPlaylists?.uploads; let ids: string[] = [];
    if (list) { spend(1); ids = ((await yt(c, 'playlistItems', a.token, { part: 'contentDetails', playlistId: list, maxResults: 30 }).catch((e) => { if (e instanceof SocialError && e.kind === 'refused') return {}; throw e; })).items || []).map((x: any) => x.contentDetails.videoId); }
    return { remoteId: ch.id, name: ch.snippet.title, handle: ch.snippet.customUrl || ch.snippet.title, photo: http(ch.snippet.thumbnails?.default?.url), url: `https://www.youtube.com/channel/${ch.id}`, followers: ch.statistics?.hiddenSubscriberCount ? null : n(ch.statistics?.subscriberCount), posts: await videos(a.token, ids, spend) };
  };
  const instagram = async (uid: string, handle: string): Promise<LookedUp> => {
    const a = await own(uid, 'instagram'), get = (views: boolean) => askMeta(c, `${FB}/${a.remoteId}`, a.token, { query: { fields: `business_discovery.username(${handle.replace(/[^\w.]/g, '')}){id,username,name,profile_picture_url,followers_count,media.limit(30){id,caption,timestamp,permalink,media_type,media_product_type,like_count,comments_count${views ? ',view_count' : ''}}}` } });
    const d = (await get(true).catch((e) => { if (e instanceof SocialError && e.kind === 'refused' && /view_count/.test(e.message)) return get(false); throw e; })).business_discovery;
    if (!d) throw new SocialError('refused', 'Instagram didn’t find a professional account with that name.');
    return { remoteId: String(d.id), name: d.name || d.username, handle: d.username, photo: http(d.profile_picture_url), url: `https://www.instagram.com/${d.username}/`, followers: n(d.followers_count), posts: (d.media?.data || []).map((m: any): SeenPost => ({ remoteId: String(m.id), url: http(m.permalink), title: String(m.caption || '').slice(0, 500) || 'No caption', at: Date.parse(m.timestamp) || 0, format: m.media_product_type === 'REELS' ? 'short' : m.media_type === 'VIDEO' ? 'video' : 'image', seconds: null, thumb: null, metrics: { views: n(m.view_count), likes: n(m.like_count), comments: n(m.comments_count) } })) };
  };
  const bluesky = async (handle: string): Promise<LookedUp> => {
    const ask = async (path: string, query: Record<string, string>) => good(await c.http(`https://public.api.bsky.app/xrpc/${path}`, { query }), (r) => (r.status === 400 ? new SocialError('refused', 'Bluesky has no account with that name.') : null)).data, p = await ask('app.bsky.actor.getProfile', { actor: handle }), f = await ask('app.bsky.feed.getAuthorFeed', { actor: p.did, limit: '50', filter: 'posts_no_replies' });
    return { remoteId: p.did, name: p.displayName || p.handle, handle: p.handle, photo: http(p.avatar), url: `https://bsky.app/profile/${p.handle}`, followers: n(p.followersCount), posts: (f.feed || []).filter((x: any) => !x.reason && x.post?.author?.did === p.did).map(({ post: x }: any): SeenPost => ({ remoteId: x.uri, url: `https://bsky.app/profile/${p.handle}/post/${String(x.uri).split('/').pop()}`, title: String(x.record?.text || '').slice(0, 500) || 'No text', at: Date.parse(x.record?.createdAt) || 0, format: /video/.test(x.embed?.$type || '') ? 'video' : /images/.test(x.embed?.$type || '') ? 'image' : 'text', seconds: null, thumb: null, metrics: { views: null, likes: n(x.likeCount), comments: n(x.replyCount), shares: (n(x.repostCount) ?? 0) + (n(x.quoteCount) ?? 0), saves: null } })) };
  };

  return {
    creator: (uid: string, p: Platform, handle: string, spend: Spend) => p === 'youtube' ? youtube(uid, handle, spend) : p === 'instagram' ? instagram(uid, handle) : p === 'bluesky' ? bluesky(handle) : Promise.reject(new SocialError('refused', 'That platform doesn’t share other people’s numbers for free. Import them instead.')),
    /** YouTube's own results, in YouTube's own order, untouched */
    async youtubeSearch(uid: string, o: { q: string; region: string; days: number; length: 'any' | 'short' | 'medium' | 'long'; order: 'viewCount' | 'relevance' | 'date'; lang?: string }, now: number, spend: Spend, searched: () => void) {
      const a = await own(uid, 'youtube'); searched();
      const r = await yt(c, 'search', a.token, { part: 'id', type: 'video', maxResults: 25, q: o.q, order: o.order, ...(o.region !== 'world' ? { regionCode: o.region } : {}), ...(o.length !== 'any' ? { videoDuration: o.length } : {}), ...(o.lang ? { relevanceLanguage: o.lang } : {}), ...(o.days ? { publishedAfter: new Date(now - o.days * 86400_000).toISOString().replace(/\.\d+Z/, 'Z') } : {}) });
      const ids: string[] = (r.items || []).map((x: any) => x.id?.videoId).filter(Boolean), got = await videos(a.token, ids, spend);
      return ids.map((id) => got.find((v: SeenPost) => v.remoteId === id)).filter(Boolean);
    },
    async youtubePopular(uid: string, region: string, category: string, spend: Spend) {
      const a = await own(uid, 'youtube'); spend(1);
      return ((await yt(c, 'videos', a.token, { part: 'snippet,statistics,contentDetails', chart: 'mostPopular', maxResults: 30, regionCode: region, ...(category ? { videoCategoryId: category } : {}) })).items || []).map(ytVideo);
    },
    /** what a link is, from the platform itself */
    async link(uid: string, url: string, spend: Spend): Promise<{ title: string; author: string; seconds: number | null; thumb: string | null; metrics: Record<string, number | null> | null; from: string } | null> {
      const id = /(?:youtu\.be\/|youtube\.com\/(?:watch\?(?:.*&)?v=|shorts\/|live\/))([\w-]{11})/.exec(url)?.[1];
      if (id) { const a = await own(uid, 'youtube'), v = (await videos(a.token, [id], spend))[0]; if (!v) throw new SocialError('refused', 'YouTube has no public video at that link.'); return { title: v.title, author: v.channel, seconds: v.seconds, thumb: v.thumb, metrics: v.metrics, from: 'YouTube' }; }
      if (/^https:\/\/(www\.|vm\.|vt\.)?tiktok\.com\//.test(url)) { const d = good(await c.http('https://www.tiktok.com/oembed', { query: { url } })).data; return { title: String(d?.title || ''), author: String(d?.author_name || ''), seconds: null, thumb: http(d?.thumbnail_url), metrics: null, from: 'TikTok' }; }
      return null;
    },
  };
}
