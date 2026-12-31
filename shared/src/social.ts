// Social Studio: the shape of a post, what each platform accepts, and the checks
// the app and the server both run before anything is sent.

import type { Recurrence } from './types';

export const PLATFORMS = ['facebook', 'instagram', 'threads', 'youtube', 'tiktok', 'linkedin', 'x', 'pinterest', 'bluesky'] as const;
export type Platform = (typeof PLATFORMS)[number];

export type MediaKind = 'image' | 'video';
export interface SocialMedia {
  id: string; name: string; kind: MediaKind; mime: string; size: number;
  /** as the uploading device measured them; null when it couldn't */
  width: number | null; height: number | null; duration: number | null;
  alt: string; ready: boolean; keep: boolean; createdAt: string;
}

export type SocialFormat = 'post' | 'reel' | 'story';
export interface PlatformSpec {
  name: string; short: string;
  /** longest caption, counted the way the platform counts */
  text: number; count: 'chars' | 'x' | 'graphemes' | 'threads';
  /** how many pictures one post can hold (0: none) */
  images: number; video: boolean; mixed: boolean; needsMedia: boolean;
  /** megabytes */
  imageMb: number; videoMb: number;
  /** seconds */
  videoSec: [number, number];
  formats: SocialFormat[];
  tags: number | null;
  /** posts per account in any 24 hours, as the platform allows or this app holds itself to */
  daily: number;
  /** where a link goes: its own card, inside the caption, or nowhere useful */
  link: 'card' | 'text' | 'none';
  /** how much of the caption shows before "more" in the feed */
  fold: number;
}

const MIN = 60;
export const PLATFORM: Record<Platform, PlatformSpec> = {
  facebook: { name: 'Facebook', short: 'FB', text: 63_206, count: 'chars', images: 10, video: true, mixed: false, needsMedia: false, imageMb: 10, videoMb: 2048, videoSec: [1, 240 * MIN], formats: ['post', 'reel', 'story'], tags: null, daily: 30, link: 'card', fold: 477 },
  instagram: { name: 'Instagram', short: 'IG', text: 2200, count: 'chars', images: 10, video: true, mixed: true, needsMedia: true, imageMb: 8, videoMb: 300, videoSec: [3, 15 * MIN], formats: ['post', 'reel', 'story'], tags: 30, daily: 50, link: 'none', fold: 125 },
  threads: { name: 'Threads', short: 'TH', text: 500, count: 'threads', images: 20, video: true, mixed: true, needsMedia: false, imageMb: 8, videoMb: 1024, videoSec: [1, 5 * MIN], formats: ['post'], tags: null, daily: 250, link: 'card', fold: 500 },
  youtube: { name: 'YouTube', short: 'YT', text: 5000, count: 'chars', images: 0, video: true, mixed: false, needsMedia: true, imageMb: 2, videoMb: 262_144, videoSec: [1, 12 * 60 * MIN], formats: ['post'], tags: 60, daily: 50, link: 'text', fold: 100 },
  tiktok: { name: 'TikTok', short: 'TT', text: 2200, count: 'chars', images: 0, video: true, mixed: false, needsMedia: true, imageMb: 20, videoMb: 4096, videoSec: [3, 10 * MIN], formats: ['post'], tags: null, daily: 15, link: 'none', fold: 90 },
  linkedin: { name: 'LinkedIn', short: 'IN', text: 3000, count: 'chars', images: 20, video: true, mixed: false, needsMedia: false, imageMb: 8, videoMb: 500, videoSec: [3, 30 * MIN], formats: ['post'], tags: null, daily: 100, link: 'card', fold: 210 },
  x: { name: 'X', short: 'X', text: 280, count: 'x', images: 4, video: true, mixed: false, needsMedia: false, imageMb: 5, videoMb: 512, videoSec: [0.5, 140], formats: ['post'], tags: null, daily: 100, link: 'text', fold: 280 },
  pinterest: { name: 'Pinterest', short: 'PI', text: 800, count: 'chars', images: 5, video: true, mixed: false, needsMedia: true, imageMb: 20, videoMb: 2048, videoSec: [4, 15 * MIN], formats: ['post'], tags: null, daily: 100, link: 'card', fold: 50 },
  bluesky: { name: 'Bluesky', short: 'BS', text: 300, count: 'graphemes', images: 4, video: true, mixed: false, needsMedia: false, imageMb: 1, videoMb: 100, videoSec: [1, 3 * MIN], formats: ['post'], tags: null, daily: 100, link: 'card', fold: 300 },
};
export const platformName = (p: Platform) => PLATFORM[p].name;
export const isPlatform = (v: unknown): v is Platform => (PLATFORMS as readonly unknown[]).includes(v);

export interface SocialBrand { id: string; name: string; color: number; tags: string }
export interface SocialAccount {
  id: string; platform: Platform; name: string; handle: string; photo: string | null; brandId: string | null;
  /** reconnect: the platform no longer accepts Margin's access */
  status: 'ok' | 'reconnect'; error: string | null;
  /** switched off by the person: stays connected, never posts */
  paused: boolean;
  /** access runs out for good at this time unless it's connected again */
  expiresAt: string | null;
  scopes: string[]; canStats: boolean; followers: number | null;
  /** what this account may do right now, asked of the platform (TikTok) or listed there (Pinterest boards) */
  extra: { boards?: { id: string; name: string }[]; privacy?: string[]; noComment?: boolean; noDuet?: boolean; noStitch?: boolean; maxSec?: number; kind?: string };
}

/** changes for one account; anything left out follows the shared post */
export interface PerAccount { text?: string; tags?: string; media?: string[]; format?: SocialFormat; board?: string }

export interface SocialContent {
  text: string;
  /** hashtags, kept apart so each account can have its own set */
  tags: string;
  link: string;
  /** YouTube and Pinterest */
  title: string;
  media: string[];
  accounts: string[];
  per: Record<string, PerAccount>;
  youtube: { privacy: 'public' | 'unlisted' | 'private'; kids: boolean | null; thumbnail: string | null };
  /** nothing here is chosen for the person: TikTok requires that */
  tiktok: { mode: 'inbox' | 'direct'; privacy: string | null; comment: boolean; duet: boolean; stitch: boolean; ownBrand: boolean; paidBrand: boolean };
  /** realistic AI-made or altered content, labelled where the platform has a label */
  ai: boolean;
  /** the note or task it was written from */
  source: { kind: 'note' | 'task'; id: string; title: string } | null;
}
export const emptySocial = (): SocialContent => ({
  text: '', tags: '', link: '', title: '', media: [], accounts: [], per: {},
  youtube: { privacy: 'public', kids: null, thumbnail: null },
  tiktok: { mode: 'inbox', privacy: null, comment: false, duet: false, stitch: false, ownBrand: false, paidBrand: false },
  ai: false, source: null,
});

/** missed: its time passed while the server was off, so a person decides */
export type SocialPostStatus = 'draft' | 'scheduled' | 'publishing' | 'posted' | 'partial' | 'failed' | 'missed';
/** unsure: it may have gone out; never sent again until someone has looked */
export type DeliveryStatus = 'queued' | 'working' | 'waiting' | 'unsure' | 'posted' | 'failed';
export interface SocialDelivery {
  id: string; accountId: string; platform: Platform; name: string; status: DeliveryStatus; attempts: number;
  remoteId: string | null; url: string | null; error: string | null; /** what still needs doing on the platform */ note: string | null;
  nextAt: string | null; finishedAt: string | null;
}
export interface SocialPost extends SocialContent {
  id: string; status: SocialPostStatus; scheduledAt: string | null; tz: string; seriesId: string | null;
  /** 'assistant' drafts were written through a connected assistant */
  by: 'person' | 'assistant' | 'series';
  deliveries: SocialDelivery[]; createdAt: string; updatedAt: string;
}
export interface SocialTemplate { id: string; name: string; content: SocialContent; updatedAt: string }
export interface SocialSeries { id: string; name: string; content: SocialContent; /** captions used in turn; empty: always the same */ variants: string[]; rule: Recurrence; time: string; tz: string; start: string; until: string | null; active: boolean; updatedAt: string }
export interface SocialEvent { id: number; at: string; level: 'info' | 'warn' | 'error'; text: string; postId: string | null; accountId: string | null }

export const socialFinal = (s: SocialPostStatus) => s === 'posted' || s === 'partial' || s === 'failed';
export const socialEditable = (s: SocialPostStatus) => s === 'draft' || s === 'scheduled' || s === 'missed';
export const deliveryFinal = (s: DeliveryStatus) => s === 'posted' || s === 'failed' || s === 'unsure';
export const MAX_AHEAD_MS = 366 * 86400_000;

/** where a post stands, from where each account stands */
export function statusOf(ds: { status: DeliveryStatus }[]): SocialPostStatus {
  if (!ds.length) return 'failed';
  if (ds.some((d) => !deliveryFinal(d.status))) return 'publishing';
  const ok = ds.filter((d) => d.status === 'posted').length;
  return ok === ds.length ? 'posted' : ok || ds.some((d) => d.status === 'unsure') ? 'partial' : 'failed';
}

// --- text -----------------------------------------------------------------------
const segmenter = typeof Intl !== 'undefined' && 'Segmenter' in Intl ? new Intl.Segmenter('en', { granularity: 'grapheme' }) : null;
export const graphemes = (s: string): string[] => (segmenter ? [...segmenter.segment(s)].map((x) => x.segment) : [...s]);
const URL_RE = /https?:\/\/[^\s]+/g;
const light = (c: number) => c <= 4351 || (c >= 8192 && c <= 8205) || (c >= 8208 && c <= 8223) || (c >= 8242 && c <= 8247);
/** X counts every link as 23, and emoji and most Asian characters as 2 */
export function xLength(s: string): number {
  let n = (s.match(URL_RE) || []).length * 23;
  for (const g of graphemes(s.replace(URL_RE, ''))) n += /\p{Extended_Pictographic}/u.test(g) && g.codePointAt(0)! > 255 ? 2 : [...g].reduce((m, c) => m + (light(c.codePointAt(0)!) ? 1 : 2), 0);
  return n;
}
/** Threads counts an emoji as its bytes */
const threadsLength = (s: string) => graphemes(s).reduce((n, g) => n + (/\p{Extended_Pictographic}|\p{Regional_Indicator}/u.test(g) && g.codePointAt(0)! > 255 ? new TextEncoder().encode(g).length : [...g].length), 0);
export const textLength = (p: Platform, s: string) => (PLATFORM[p].count === 'x' ? xLength(s) : PLATFORM[p].count === 'threads' ? threadsLength(s) : PLATFORM[p].count === 'graphemes' ? graphemes(s).length : [...s].length);

/** "travel, #Beach day" → ["#travel", "#Beach", "#day"], each once */
export function parseTags(s: string): string[] {
  const seen = new Set<string>(), out: string[] = [];
  for (const raw of s.split(/[\s,#]+/)) {
    const t = raw.replace(/[^\p{L}\p{N}\p{M}_]/gu, '');
    if (t && !seen.has(t.toLowerCase())) { seen.add(t.toLowerCase()); out.push('#' + t); }
  }
  return out;
}
export const hashtagsIn = (s: string) => parseTags((s.match(/#[\p{L}\p{N}\p{M}_]+/gu) || []).join(' '));

export const perOf = (c: SocialContent, accountId: string): PerAccount => c.per[accountId] || {};
export const mediaFor = (c: SocialContent, accountId: string) => perOf(c, accountId).media ?? c.media;
export const formatFor = (c: SocialContent, a: Pick<SocialAccount, 'id' | 'platform'>, media: SocialMedia[]): SocialFormat => {
  const f = perOf(c, a.id).format;
  if (f && PLATFORM[a.platform].formats.includes(f)) return f;
  // one upright video belongs in Reels; Instagram makes every single feed video a Reel
  const only = media.length === 1 && media[0].kind === 'video' ? media[0] : null;
  if (only && (a.platform === 'instagram' || (a.platform === 'facebook' && !!only.height && !!only.width && only.height > only.width && (only.duration ?? 999) <= 90))) return 'reel';
  return 'post';
};
/** YouTube decides this itself: upright or square, up to three minutes */
export const isShort = (m?: SocialMedia) => !!m && m.kind === 'video' && !!m.width && !!m.height && m.height >= m.width && (m.duration ?? 999) <= 180;

/** exactly what is sent as the caption for one account */
export function captionFor(c: SocialContent, a: Pick<SocialAccount, 'id' | 'platform'>): string {
  const per = perOf(c, a.id), text = (per.text ?? c.text).trim(), tags = parseTags(per.tags ?? c.tags);
  const have = new Set(hashtagsIn(text).map((t) => t.toLowerCase()));
  const link = c.link.trim(), spec = PLATFORM[a.platform];
  const inText = link && !text.includes(link) && (spec.link === 'text' || (spec.link === 'card' && a.platform !== 'pinterest' && mediaFor(c, a.id).length > 0));
  return [text, inText ? link : '', tags.filter((t) => !have.has(t.toLowerCase())).join(' ')].filter(Boolean).join('\n\n');
}
export const socialName = (c: Pick<SocialContent, 'title' | 'text'>, media?: SocialMedia) => c.title.trim() || c.text.trim().split('\n')[0].slice(0, 90) || media?.name || 'Untitled post';

// --- checks -----------------------------------------------------------------------
export interface Problem { /** null: the whole post */ accountId: string | null; text: string; /** true: it will go out, but look first */ soft?: boolean }
const mb = (n: number) => n / 1024 / 1024;
const len = (sec: number) => (sec < 120 ? `${Math.round(sec)} seconds` : `${Math.round(sec / 60)} minutes`);
export const isLink = (s: string) => { try { const u = new URL(s); return (u.protocol === 'https:' || u.protocol === 'http:') && u.hostname.includes('.'); } catch { return false; } };

/** everything that would stop this going out, and what deserves a second look */
export function socialProblems(c: SocialContent, accounts: SocialAccount[], library: SocialMedia[]): Problem[] {
  const out: Problem[] = [];
  const add = (accountId: string | null, text: string, soft = false) => { if (!out.some((p) => p.accountId === accountId && p.text === text)) out.push({ accountId, text, ...(soft ? { soft } : {}) }); };
  if (!c.accounts.length) add(null, 'Choose at least one account.');
  if (c.link.trim() && !isLink(c.link.trim())) add(null, 'The link needs to be a full web address, starting with https://.');
  for (const id of c.accounts) {
    const a = accounts.find((x) => x.id === id);
    if (!a) { add(null, 'One of the chosen accounts is no longer connected. Choose again.'); continue; }
    const spec = PLATFORM[a.platform], who = `${a.name} on ${spec.name}`;
    if (a.status !== 'ok') add(id, `Connect ${who} again: Margin’s access has ended.`);
    if (a.paused) add(id, `${who} is paused. Turn it on in Accounts, or take it off this post.`);
    const ids = mediaFor(c, id), media = ids.map((m) => library.find((x) => x.id === m)).filter((m): m is SocialMedia => !!m);
    if (media.length !== ids.length || media.some((m) => !m.ready)) add(id, 'Some of the media isn’t in the library any more. Add it again.');
    const videos = media.filter((m) => m.kind === 'video'), images = media.filter((m) => m.kind === 'image');
    const format = formatFor(c, a, media), text = captionFor(c, a);
    const over = textLength(a.platform, text) - spec.text;
    if (over > 0 && format !== 'story') add(id, `The caption for ${who} is ${over} too long (the limit is ${spec.text}).`);
    if (!text && !media.length) add(id, `Write something for ${who}, or add media.`);
    if (spec.needsMedia && !media.length) add(id, `${spec.name} needs ${spec.images ? 'a picture or a video' : 'a video'}.`);
    if (!spec.images && images.length) add(id, `${spec.name} takes videos here, not pictures.`);
    if (images.length > 0 && videos.length > 0 && !spec.mixed) add(id, `${spec.name} can’t mix pictures and video in one post.`);
    if (videos.length > 1 && !(spec.mixed && spec.images > 1)) add(id, `${spec.name} takes one video per post.`);
    if (spec.images && media.length > spec.images) add(id, `${spec.name} takes up to ${spec.images} items in one post.`);
    if (a.platform === 'pinterest' && images.length === 1 && media.length > 1) add(id, 'Pinterest takes one picture, one video, or 2 to 5 pictures.');
    for (const m of media) {
      const max = m.kind === 'video' ? spec.videoMb : spec.imageMb;
      if (mb(m.size) > max && !(a.platform === 'bluesky' && m.kind === 'image')) add(id, `${m.name} is too large for ${spec.name} (up to ${max >= 1024 ? `${max / 1024} GB` : `${max} MB`}).`);
      if (m.kind === 'video' && m.duration != null) {
        const top = a.platform === 'tiktok' && a.extra.maxSec && c.tiktok.mode === 'direct' ? a.extra.maxSec : spec.videoSec[1];
        if (m.duration > top + 0.5) add(id, `${m.name} is longer than ${spec.name} allows (${len(top)}).`);
        if (m.duration < spec.videoSec[0] - 0.05) add(id, `${m.name} is shorter than ${spec.name} allows (${len(spec.videoSec[0])}).`);
      }
    }
    if (format === 'story') {
      if (media.length !== 1) add(id, `A ${spec.name} story is one picture or one video.`);
      if (media[0]?.kind === 'video' && (media[0].duration ?? 0) > 60.5) add(id, `A ${spec.name} story video can be up to 60 seconds.`);
      if (a.platform === 'instagram' && media[0]?.kind === 'video' && mb(media[0].size) > 100) add(id, 'An Instagram story video can be up to 100 MB.');
      if (text) add(id, `${spec.name} stories don’t show a caption.`, true);
    }
    if (format === 'reel') {
      if (media.length !== 1 || videos.length !== 1) add(id, 'A Reel is one video.');
      if (a.platform === 'facebook' && videos[0]?.duration != null && (videos[0].duration > 90.5 || videos[0].duration < 3)) add(id, 'A Facebook Reel runs from 3 to 90 seconds. Post it as a normal video instead.');
    }
    if (a.platform === 'instagram' && format === 'post') for (const m of images) {
      const r = m.width && m.height ? m.width / m.height : 1;
      if (r < 0.795 || r > 1.915) add(id, `${m.name} is too ${r < 1 ? 'tall' : 'wide'} for the Instagram feed (between 4:5 and 1.91:1). Crop it, or post it as a story.`);
    }
    const nTags = hashtagsIn(text).length;
    if (spec.tags != null && nTags > spec.tags) add(id, `${spec.name} allows ${spec.tags} hashtags; this has ${nTags}.`);
    if (a.platform === 'linkedin' && videos.some((m) => m.mime === 'video/quicktime')) add(id, 'LinkedIn takes MP4 videos, not MOV.');
    if (a.platform === 'threads' && nTags > 1) add(id, 'Threads turns only one hashtag into a topic.', true);
    if (c.link.trim() && spec.link === 'none') add(id, `Links can’t be tapped in ${spec.name} captions, so it’s left out there.`, true);
    if (a.platform === 'youtube') {
      const t = c.title.trim();
      if (!t) add(id, 'Add a title for YouTube.');
      if ([...t].length > 100) add(id, 'YouTube titles can be up to 100 characters.');
      if (/[<>]/.test(t + text)) add(id, 'YouTube doesn’t allow < or > in titles and descriptions.');
      if (new TextEncoder().encode(text).length > 5000) add(id, 'The YouTube description is too long.');
      if (c.youtube.kids === null) add(id, 'Say whether the YouTube video is made for kids.');
    }
    if (a.platform === 'tiktok' && c.tiktok.mode === 'direct') {
      if (!c.tiktok.privacy) add(id, 'Choose who can see it on TikTok.');
      else if (a.extra.privacy && !a.extra.privacy.includes(c.tiktok.privacy)) add(id, `${a.name} can’t use that TikTok audience setting. Choose another.`);
      if (c.tiktok.paidBrand && c.tiktok.privacy === 'SELF_ONLY') add(id, 'TikTok doesn’t allow paid partnerships to be private.');
    }
    if (a.platform === 'pinterest') {
      if (!perOf(c, id).board) add(id, `Choose a Pinterest board for ${a.name}.`);
      if ([...c.title.trim()].length > 100) add(id, 'Pinterest titles can be up to 100 characters.');
    }
  }
  return out;
}
export const blocking = (ps: Problem[]) => ps.filter((p) => !p.soft);

/** the date and caption for each time a repeating post goes out */
export const seriesText = (s: Pick<SocialSeries, 'content' | 'variants'>, n: number): SocialContent => {
  const v = s.variants.filter((x) => x.trim());
  return v.length ? { ...s.content, text: v[((n % v.length) + v.length) % v.length] } : s.content;
};
