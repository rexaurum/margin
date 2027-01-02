// Content Intelligence: what counts as a trend, how it is scored, and how a trend
// becomes an idea. Everything here is plain arithmetic on numbers a source really
// gave. A signal nobody publishes is listed as missing; it never counts as zero
// and it is never guessed.

import { addDays, instantToLocal } from './dates';
import { audience, engagement, lifts, type Metrics, type SocialItem } from './insights';
import { parseTags, type Platform } from './social';

const clamp = (n: number, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, n));
export const median = (xs: number[]): number | null => { if (!xs.length) return null; const v = [...xs].sort((a, b) => a - b); return (v[(v.length - 1) >> 1] + v[v.length >> 1]) / 2; };
const HOUR = 3600_000, DAY = 24 * HOUR;

// --- words ----------------------------------------------------------------------
const STOP = new Set('a an and are as at be by for from has have how in is it its of on or that the this to was were what when where which who why will with you your vs ang ng sa na mga ay si ni kay at o para kung ito iyan iyon ba po ko mo siya sila kami tayo bakit paano ano sino saan ug og nga ni kang unsa ngano'.split(' '));
export const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/['’]s\b/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
export const wordsOf = (s: string): string[] => [...new Set(fold(s).split(' ').filter((w) => w.length > 1 && !STOP.has(w)))];
/** two keys that are really one subject: “oil price” and “oil prices”, or two headlines on one event */
export const sameSubject = (a: string, b: string): boolean => { const bare = (k: string) => { const w = k.split(' '), n = w.filter((v) => !/^(19|20)\d\d$/.test(v)); return n.length ? n : w; }, x = bare(a), y = bare(b), same = y.filter((w) => x.some((v) => like(v, w))).length; return a === b || (same >= 2 && same / Math.min(x.length, y.length) >= 0.6) || (x.length === 1 && y.length === 1 && same === 1); };
/** people were hurt or are grieving, so no jokes, quizzes or reaction faces */
export const isGrave = (s: string) => /\b(dead|death|deaths|deadly|dies|died|killed|kills|murder\w*|suicide|rape\w*|abuse\w*|victims?|funeral|massacre|shooting|stabb\w+|crash\w*|drown\w*|missing|casualt\w+|earthquake|patay|namatay|pinatay|nasawi|biktima|lindol|nalunod|namatyan|gipatay|war|airstrikes?|bomb\w*|fire (kills|guts)|sunog)\b/i.test(s);
/** the same subject under slightly different spellings */
export const topicKey = (s: string) => wordsOf(s).sort().join(' ').slice(0, 120) || fold(s).slice(0, 120);
const like = (a: string, b: string) => a === b || (a.length >= 5 && b.length >= 5 && (a.startsWith(b) || b.startsWith(a)) && Math.abs(a.length - b.length) <= 3);
/** every word of the phrase appears in the text */
export const mentions = (text: string | string[], phrase: string): boolean => { const t = typeof text === 'string' ? wordsOf(text) : text, p = wordsOf(phrase); return p.length > 0 && p.every((w) => t.some((x) => like(x, w))); };
export const isQuestion = (s: string) => /\?\s*$/.test(s) || /^(how|why|what|when|where|who|which|is|are|can|does|do|should|paano|papaano|bakit|ano|anong|sino|saan|kailan|magkano|ilan|unsa|unsay|ngano|pila|asa|kinsa|giunsa)\b/i.test(s.trim());

// --- sources and topics -------------------------------------------------------------
export const SOURCE_KINDS = ['google', 'wikipedia', 'bluesky', 'mastodon', 'hackernews', 'news', 'tiktok', 'instagram', 'threads', 'x', 'facebook', 'import'] as const;
export type SourceKind = (typeof SOURCE_KINDS)[number];
export const SOURCE: Record<SourceKind, { name: string; unit: string; about: string }> = {
  google: { name: 'Google Trends', unit: 'searches', about: 'What people are searching for now, by country. Google gives rounded counts, such as “2,000+”.' },
  wikipedia: { name: 'Wikipedia', unit: 'readers a day', about: 'The most read articles in each country, two days behind.' },
  bluesky: { name: 'Bluesky', unit: 'posts', about: 'Subjects trending on Bluesky, mostly from the United States.' },
  mastodon: { name: 'Mastodon', unit: 'posts today', about: 'Hashtags trending on mastodon.social, with a week of counts.' },
  hackernews: { name: 'Hacker News', unit: 'points', about: 'The front page of a technology forum.' },
  news: { name: 'News', unit: 'headlines', about: 'Headlines that touch your channels’ keywords.' },
  tiktok: { name: 'TikTok', unit: 'views', about: 'Brought in by you or your assistant.' },
  instagram: { name: 'Instagram', unit: 'views', about: 'Brought in by you or your assistant.' },
  threads: { name: 'Threads', unit: 'views', about: 'Brought in by you or your assistant.' },
  x: { name: 'X', unit: 'views', about: 'Brought in by you or your assistant.' },
  facebook: { name: 'Facebook', unit: 'views', about: 'Brought in by you or your assistant.' },
  import: { name: 'Imported', unit: '', about: 'Numbers you or your assistant brought in.' },
};
export type Region = string; // 'PH', 'AU', 'US', … or 'world'
export const REGIONS: { id: Region; name: string }[] = [{ id: 'PH', name: 'Philippines' }, { id: 'AU', name: 'Australia' }, { id: 'US', name: 'United States' }, { id: 'GB', name: 'United Kingdom' }, { id: 'CA', name: 'Canada' }, { id: 'SG', name: 'Singapore' }, { id: 'AE', name: 'United Arab Emirates' }, { id: 'JP', name: 'Japan' }, { id: 'KR', name: 'South Korea' }, { id: 'ID', name: 'Indonesia' }, { id: 'IN', name: 'India' }, { id: 'NZ', name: 'New Zealand' }, { id: 'world', name: 'Worldwide' }];
export const regionName = (r: Region) => REGIONS.find((x) => x.id === r)?.name || r;
/** “in the Philippines”, “in Australia”, “worldwide” */
export const inRegion = (r: Region) => (r === 'world' ? 'worldwide' : `in ${['PH', 'US', 'GB', 'AE'].includes(r) ? 'the ' : ''}${regionName(r)}`);

export interface Reading { at: number; value: number; source: SourceKind }
export interface Ref { title: string; url: string; source?: string }
export interface Topic {
  id: string; key: string; title: string; region: Region; firstAt: number; lastAt: number;
  /** it was here before, went quiet for days, and came back */
  returned: boolean;
  /** the latest figure from each place it was seen */
  seen: { source: SourceKind; value: number | null; url: string | null; at: number }[];
  refs: Ref[]; readings: Reading[]; category: string | null;
  /** languages that have a Wikipedia article on it, once looked up */
  langs: string[] | null;
  /** when this country's list was last read, so “it's gone from the list” can be told from “we haven't looked” */
  checkedAt: number;
}

// --- movement ---------------------------------------------------------------------
export interface Movement { source: SourceKind; now: number; peak: number; /** share gained per day, 0.5 = +50%; for ranking, not for reading out */ perDay: number | null; /** what was really seen: now against the first reading of the last two days, and how long ago that was */ times: number | null; over: number; /** change in that speed */ accel: number | null; hours: number; readings: number }
const lead: SourceKind[] = ['google', 'wikipedia', 'bluesky', 'mastodon', 'hackernews', 'tiktok', 'instagram', 'x', 'threads', 'facebook', 'import', 'news'];
const speed = (r: Reading[]): number | null => { const a = r[0], b = r[r.length - 1], h = a && b ? (b.at - a.at) / HOUR : 0; return h < 0.9 ? null : (Math.log((b.value + 1) / (a.value + 1)) / h) * 24; };
/** how the figure from the best-covered source has moved */
export function movement(t: Pick<Topic, 'readings'>): Movement | null {
  const by = new Map<SourceKind, Reading[]>();
  for (const r of t.readings) by.set(r.source, [...(by.get(r.source) || []), r]);
  const s = [...by].sort((a, b) => Math.min(b[1].length, 3) - Math.min(a[1].length, 3) || lead.indexOf(a[0]) - lead.indexOf(b[0]))[0];
  if (!s) return null;
  const r = [...s[1]].sort((a, b) => a.at - b.at), last = r[r.length - 1], recent = r.filter((x) => x.at >= last.at - 2 * DAY), mid = recent.length >> 1, all = speed(recent);
  const early = recent.length >= 4 ? speed(recent.slice(0, mid + 1)) : null, late = recent.length >= 4 ? speed(recent.slice(mid)) : null;
  return { source: s[0], now: last.value, peak: Math.max(...r.map((x) => x.value)), perDay: all == null ? null : Math.exp(clamp(all, -7, 7)) - 1, accel: early != null && late != null ? late - early : null, times: all == null ? null : (last.value + 1) / (recent[0].value + 1), over: (last.at - recent[0].at) / HOUR, hours: (last.at - r[0].at) / HOUR, readings: r.length };
}
/** “Up 12× in 3 hours”, “Down 20% in 2 days”; null when there's nothing to compare */
export function describeMove(m: Movement | null): string | null { if (m?.times == null) return null; const t = m.times, h = Math.max(1, Math.round(m.over)), span = h < 48 ? `${h} ${h === 1 ? 'hour' : 'hours'}` : `${Math.round(h / 24)} days`; return Math.abs(t - 1) < 0.05 ? `Level for ${span}` : t >= 3 ? `Up ${t < 10 ? t.toFixed(1).replace(/\.0$/, '') : Math.round(t)}× in ${span}` : `${t > 1 ? 'Up' : 'Down'} ${Math.round(Math.abs(t - 1) * 100)}% in ${span}`; }

export const TREND_STAGES = ['new', 'emerging', 'accelerating', 'breakout', 'trending', 'peaking', 'saturated', 'declining', 'evergreen', 'resurfacing'] as const;
export type TrendStage = (typeof TREND_STAGES)[number];
export const TREND_STAGE: Record<TrendStage, { name: string; means: string }> = {
  new: { name: 'Newly discovered', means: 'First seen in the last few hours. Too early to say more.' },
  emerging: { name: 'Emerging', means: 'Small, and growing.' },
  accelerating: { name: 'Accelerating', means: 'Growing, and the growth is speeding up.' },
  breakout: { name: 'Breakout', means: 'Large, new and growing fast.' },
  trending: { name: 'Trending', means: 'A lot of interest now, holding steady.' },
  peaking: { name: 'Peaking', means: 'At its highest, and no longer growing.' },
  saturated: { name: 'Saturated', means: 'Days old, widely covered and no longer growing.' },
  declining: { name: 'Declining', means: 'Falling, or gone from the list.' },
  evergreen: { name: 'Evergreen', means: 'Steady interest all year.' },
  resurfacing: { name: 'Resurfacing', means: 'Went quiet for days, then came back.' },
};

/** how big a figure is, on one 0–1 scale for very different units */
export function size(source: SourceKind, value: number | null): number | null {
  if (value == null) return null;
  const top: Record<SourceKind, number> = { google: 200_000, wikipedia: 100_000, bluesky: 20_000, mastodon: 3000, hackernews: 1500, news: 40, tiktok: 10_000_000, instagram: 10_000_000, threads: 1_000_000, x: 5_000_000, facebook: 5_000_000, import: 1_000_000 };
  return clamp(Math.log10(1 + value) / Math.log10(1 + top[source]));
}

export interface Around {
  now: number;
  /** headlines about it in the last three days, from the news feeds that are on; null when none are */
  headlines: number | null;
  /** countries where it's on a list, besides this one */
  elsewhere: Region[];
  /** posts about it by creators being watched, last 14 days; null when nobody is watched */
  rivals: number | null;
  /** the best multiple among those */
  rivalBest: number | null;
}
export function trendStage(t: Topic, a: Pick<Around, 'now' | 'headlines'>, evergreen = false): TrendStage {
  const m = movement(t), age = (a.now - t.firstAt) / HOUR, gone = (t.checkedAt - t.lastAt) / HOUR, big = Math.max(0, ...t.seen.map((s) => size(s.source, s.value) ?? 0));
  if (gone > 5) return evergreen ? 'evergreen' : 'declining';
  if (evergreen && big < 0.75) return 'evergreen';
  if (t.returned && age < 24 * 60 && (m?.perDay ?? 0) >= 0) return 'resurfacing';
  if (m?.perDay != null && m.now < m.peak * 0.6) return 'declining';
  if (age < 4 && (m?.readings ?? 0) < 3) return 'new';
  if (m?.perDay == null) return age < 24 ? 'new' : 'trending';
  if (m.perDay > 1 && big >= 0.6 && age < 48) return 'breakout';
  if (m.perDay > 0.15 && (m.accel ?? 0) > 0.3) return 'accelerating';
  if (m.perDay > 0.15) return big >= 0.65 ? 'trending' : 'emerging';
  if (age > 72 && (a.headlines ?? 0) >= 5) return 'saturated';
  if (m.now >= m.peak * 0.95 && age > 20) return 'peaking';
  return 'trending';
}

// --- scores -------------------------------------------------------------------------
export interface Part { label: string; points: number; of: number; why: string }
export interface Score { value: number | null; parts: Part[]; missing: string[] }
const score = (parts: (Part | string)[]): Score => {
  const p = parts.filter((x): x is Part => typeof x !== 'string'), of = p.reduce((n, x) => n + x.of, 0);
  return { value: of ? Math.round((p.reduce((n, x) => n + x.points, 0) / of) * 100) : null, parts: p.map((x) => ({ ...x, points: Math.round(x.points * 10) / 10 })), missing: parts.filter((x): x is string => typeof x === 'string') };
};
const part = (label: string, of: number, share: number, why: string): Part => ({ label, of, points: clamp(share) * of, why });
export const compactNum = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1).replace(/\.0$/, '')}M` : n >= 10_000 ? `${Math.round(n / 1000)}K` : Math.round(n).toLocaleString('en'));
/** nobody publishes these about other people's posts or about a subject */
export const NEVER_SHARED = 'Shares, saves, retention, completion and replays: platforms only show these to the post’s owner.';

export interface Channel {
  id: string; name: string; about: string; audience: string; niche: string; template: string;
  languages: string[]; country: Region; alsoFor: Region[];
  tone: string; look: string; palette: string[]; characters: string; pillars: string[]; keywords: string[]; avoid: string[];
  /** posts a week */
  perWeek: number; seconds: number; format: IdeaFormat; platform: Platform; faceless: boolean;
  /** ideas a day */
  perDay: number; accounts: string[]; projectId: string | null; createdAt: string; updatedAt: string;
}

export function relevance(t: { title: string; region: Region; refs: Ref[] }, c: Channel): Score & { blocked: string | null; hits: string[] } {
  const near = wordsOf(t.title), wide = wordsOf([t.title, ...t.refs.slice(0, 4).map((r) => r.title)].join(' '));
  const blocked = c.avoid.find((k) => mentions(wide, k)) ?? null, terms = [...new Set([...c.keywords, ...c.pillars].filter((k) => wordsOf(k).length))];
  const inTitle = terms.filter((k) => mentions(near, k)), inNews = terms.filter((k) => !inTitle.includes(k) && mentions(wide, k)), hits = [...inTitle, ...inNews];
  const home = t.region === c.country, also = t.region === 'world' || c.alsoFor.includes(t.region);
  const s = score([
    terms.length ? part('Your subjects', 70, inTitle.length ? 0.8 + 0.1 * Math.min(2, hits.length - 1) : inNews.length ? 0.5 + 0.1 * Math.min(2, inNews.length - 1) : 0, hits.length ? `Matches ${hits.slice(0, 3).join(', ')}${inTitle.length ? '' : ', in the news about it'}` : 'None of your keywords or pillars match') : 'Your subjects: this channel has no keywords yet.',
    part('Place', 30, home ? 1 : also ? 0.6 : 0.2, home ? `On the list ${inRegion(t.region)}, this channel’s home` : also ? `Seen ${inRegion(t.region)}, which this channel also serves` : `Seen ${inRegion(t.region)}, outside this channel’s audience`),
  ]);
  return { ...s, value: blocked ? 0 : hits.length || !terms.length ? s.value : Math.min(20, s.value ?? 0), blocked, hits };
}

export type Confidence = 'low' | 'medium' | 'high';
export interface TopicScores {
  stage: TrendStage; viral: Score; opportunity: Score; competition: Score; saturation: Score; relevance: (Score & { blocked: string | null; hits: string[] }) | null; difficulty: Score | null;
  confidence: { level: Confidence; why: string }; window: { text: string; /** hours from now; null: no hurry */ hours: number | null };
}

export function scoreTopic(t: Topic, a: Around, c: Channel | null, evergreen = false): TopicScores {
  const m = movement(t), age = Math.max(0, (a.now - t.firstAt) / HOUR), stage = trendStage(t, a, evergreen), best = t.seen.map((s) => ({ s, z: size(s.source, s.value) })).filter((x): x is { s: Topic['seen'][0]; z: number } => x.z != null).sort((x, y) => y.z - x.z)[0];
  const places = new Set(t.seen.map((s) => s.source)).size + a.elsewhere.length, hot = a.headlines ?? 0;
  const viral = score([
    best ? part('Interest now', 30, best.z, `${compactNum(best.s.value!)}${best.s.source === 'google' ? '+' : ''} ${SOURCE[best.s.source].unit} on ${SOURCE[best.s.source].name}`) : 'Interest now: no figure was given.',
    m?.perDay != null ? part('Growth', 25, m.perDay <= 0 ? 0 : Math.log1p(m.perDay) / Math.log(6), `${describeMove(m)}, from ${m.readings} readings`) : 'Growth: needs two readings at least an hour apart.',
    m?.accel != null ? part('Speeding up', 10, 0.5 + m.accel / 4, m.accel > 0.05 ? 'Growing faster than before' : m.accel < -0.05 ? 'Growing more slowly than before' : 'Steady pace') : 'Speeding up: needs four readings.',
    part('Freshness', 20, Math.exp(-age / 40), age < 1 ? 'First seen within the hour' : age < 48 ? `First seen ${Math.round(age)} hours ago` : `First seen ${Math.round(age / 24)} days ago`),
    part('Seen in several places', 15, (places - 1) / 3, places > 1 ? [...new Set(t.seen.map((s) => SOURCE[s.source].name))].concat(a.elsewhere.map(regionName)).slice(0, 5).join(', ') : `Only on ${SOURCE[t.seen[0]?.source ?? 'import'].name}, ${inRegion(t.region)}`),
    a.rivals ? part('Creators you watch', 10, a.rivalBest != null ? Math.log10(Math.max(1, a.rivalBest)) : 0.2, a.rivalBest != null ? `A post about it reached ${a.rivalBest.toFixed(1)}× that creator’s usual` : `${a.rivals} recent ${a.rivals === 1 ? 'post' : 'posts'} about it`) : 'Creators you watch: none has posted about it lately.',
    NEVER_SHARED,
  ]);
  if (viral.value != null && stage === 'declining') viral.value = Math.min(viral.value, 35);
  const competition = score([
    a.headlines != null ? part('News coverage', 60, hot / 10, `${hot} ${hot === 1 ? 'headline' : 'headlines'} in three days, in the feeds you have on`) : 'News coverage: no news feed is on.',
    a.rivals != null ? part('Creators you watch', 40, a.rivals / 5, a.rivals ? `${a.rivals} recent ${a.rivals === 1 ? 'post' : 'posts'} about it` : 'None has covered it in two weeks') : 'Creators you watch: you aren’t watching anyone yet.',
    'How many videos exist on it: no free source says.',
  ]);
  const saturation = score([
    part('Age', 40, evergreen ? 0.2 : age / 120, age < 48 ? `${Math.round(age)} hours old` : `${Math.round(age / 24)} days old`),
    m ? part('Past its peak', 30, m.peak ? 1 - m.now / m.peak + (m.perDay != null && m.perDay <= 0.02 ? 0.3 : 0) : 0, m.now >= m.peak ? 'At its highest so far' : `At ${Math.round((m.now / m.peak) * 100)}% of its highest`) : 'Past its peak: no figures yet.',
    a.headlines != null ? part('Coverage', 30, hot / 12, `${hot} ${hot === 1 ? 'headline' : 'headlines'}`) : 'Coverage: no news feed is on.',
  ]);
  const rel = c ? relevance(t, c) : null, room = 100 - (saturation.value ?? 50), quiet = 100 - (competition.value ?? 50);
  const opportunity = score([
    rel?.value != null ? part('Fits the channel', 40, rel.value / 100, `Relevance ${rel.value}`) : 'Fits the channel: choose a channel to include this.',
    part('Viral potential', 30, (viral.value ?? 0) / 100, `Viral potential ${viral.value ?? 0}`),
    competition.value != null ? part('Little competition', 15, quiet / 100, `Competition ${competition.value}`) : 'Little competition: unknown.',
    part('Room left', 15, room / 100, `Saturation ${saturation.value ?? 0}`),
  ]);
  if (rel?.value != null && rel.value < 40) opportunity.value = Math.min(opportunity.value ?? 0, 25); // popular, but not yours
  if (rel?.blocked) opportunity.value = 0;
  const points = (t.seen.length > 1 || a.elsewhere.length ? 1 : 0) + ((m?.readings ?? 0) >= 3 ? 1 : 0) + ((m?.readings ?? 0) >= 8 ? 1 : 0) + (a.headlines ? 1 : 0), level: Confidence = points >= 3 ? 'high' : points === 2 ? 'medium' : 'low';
  return {
    stage, viral, opportunity, competition, saturation, relevance: rel, difficulty: c ? difficulty(c, t) : null,
    confidence: { level, why: `${new Set(t.seen.map((s) => s.source)).size} ${t.seen.length === 1 ? 'source' : 'sources'}, ${m?.readings ?? 0} ${m?.readings === 1 ? 'reading' : 'readings'}${a.headlines ? `, ${a.headlines} headlines` : ''}` },
    window: windowFor(stage),
  };
}
const WINDOW: Record<TrendStage, [string, number | null]> = { new: ['Worth a look today', 24], emerging: ['The next 2 to 3 days', 60], accelerating: ['The next 1 to 2 days', 36], breakout: ['Today or tomorrow', 24], trending: ['The next day or so', 30], peaking: ['Today, or not at all', 12], saturated: ['Only with a new angle', null], declining: ['Probably passed', null], evergreen: ['Any time', null], resurfacing: ['The next 2 days', 48] };
/** rules of thumb for how long each stage tends to leave, not a forecast */
export const windowFor = (s: TrendStage) => ({ text: WINDOW[s][0], hours: WINDOW[s][1] });

export function difficulty(c: Pick<Channel, 'seconds' | 'format' | 'faceless'>, t?: { refs: Ref[] }): Score {
  const secs = c.format === 'video' ? c.seconds : 0;
  return score([
    part('Length', 50, secs ? Math.log(secs / 8) / Math.log(150) : c.format === 'carousel' ? 0.25 : 0.1, secs ? `${lengthName(secs)} of video` : FORMAT[c.format].name),
    part('On camera', 20, c.format !== 'video' ? 0 : c.faceless ? 0.3 : 0.7, c.format !== 'video' ? 'Nothing to film' : c.faceless ? 'Nobody has to appear' : 'Someone has to be filmed'),
    part('Checking facts', 30, t?.refs.length ? 0.7 : 0.4, t?.refs.length ? 'It’s in the news, so details can change' : 'Needs its own research'),
  ]);
}

// --- outliers -------------------------------------------------------------------------
export interface CreatorPost { creatorId: string; platform: Platform; remoteId: string; url: string | null; title: string; at: number; format: 'short' | 'video' | 'image' | 'text'; seconds: number | null; thumb: string | null; metrics: Metrics; points: { at: number; views: number }[]; checkedAt: number; /** this creator's usual views, when the place it came from says so */ usual?: number | null }
export interface Outlier { post: CreatorPost; /** 12 = twelve times this creator's usual */ multiple: number; usual: number; /** how many other posts that's worked out from; 0 when the source gave it */ from: number; by: 'views' | 'reactions'; /** still collecting views, so the multiple can only grow */ early: boolean; perHour: number | null; perFollower: number | null }
export const TIERS = [2, 5, 10, 25, 50, 100, 500, 1000] as const;
export const MIN_USUAL = 5;
/** each post against the middle of that creator's own earlier posts, the same format when there are enough */
export function outliers(posts: CreatorPost[], now: number, followers: (creatorId: string) => number | null = () => null): Outlier[] {
  const by = new Map<string, CreatorPost[]>(), out: Outlier[] = [];
  for (const p of posts) by.set(p.creatorId, [...(by.get(p.creatorId) || []), p]);
  for (const l of by.values()) {
    const views = l.filter((p) => audience(p.metrics) != null).length >= MIN_USUAL, get = (p: CreatorPost) => (views ? audience(p.metrics) : engagement(p.metrics)), settled = l.filter((p) => now - p.at > 2 * DAY && get(p) != null);
    for (const post of l) {
      const v = get(post), n = audience(post.metrics), f = followers(post.creatorId);
      const others = settled.filter((p) => p !== post), same = others.filter((p) => p.format === post.format), use = same.length >= MIN_USUAL ? same : others, worked = use.length >= MIN_USUAL ? median(use.map((p) => get(p)!)) : null, early = now - post.at < 2 * DAY;
      if (v != null && worked) out.push({ post, multiple: v / worked, usual: worked, from: use.length, by: views ? 'views' : 'reactions', early, perHour: pace(post), perFollower: views && f ? v / f : null });
      else if (post.usual && n != null) out.push({ post, multiple: n / post.usual, usual: post.usual, from: 0, by: 'views', early, perHour: pace(post), perFollower: f ? n / f : null });
    }
  }
  return out.sort((a, b) => b.multiple - a.multiple);
}
/** views gained an hour between the last two readings; the lifetime average when there's only one */
export function pace(p: Pick<CreatorPost, 'points' | 'at' | 'metrics' | 'checkedAt'>): number | null {
  const l = p.points, b = l[l.length - 1], a = [...l].reverse().find((x) => b && b.at - x.at > 0.8 * HOUR), v = audience(p.metrics);
  if (a && b) return Math.max(0, (b.views - a.views) / ((b.at - a.at) / HOUR));
  return v != null && p.checkedAt - p.at > HOUR ? v / ((p.checkedAt - p.at) / HOUR) : null;
}
export const tierOf = (x: number) => [...TIERS].reverse().find((t) => x >= t) ?? null;

export interface CreatorStats { posts: number; average: number | null; median: number | null; rate: number | null; perWeek: number | null; seconds: number | null; best: CreatorPost | null; worst: CreatorPost | null; topics: { word: string; posts: number }[]; patterns: { pattern: Pattern; posts: number }[]; hours: { dow: number; hour: number; posts: number }[]; formats: { format: string; posts: number }[]; /** the last ten against the ten before */ change: number | null; series: { name: string; posts: number }[] }
export function creatorStats(posts: CreatorPost[], tz: string): CreatorStats {
  const l = [...posts].sort((a, b) => b.at - a.at), v = l.filter((p) => audience(p.metrics) != null), views = v.map((p) => audience(p.metrics)!), order = [...v].sort((a, b) => audience(b.metrics)! - audience(a.metrics)!), rates = v.map((p) => { const e = engagement(p.metrics), a = audience(p.metrics); return e != null && a ? e / a : null; }).filter((x): x is number => x != null);
  const count = <T,>(xs: T[]) => { const m = new Map<T, number>(); for (const x of xs) m.set(x, (m.get(x) || 0) + 1); return [...m].sort((a, b) => b[1] - a[1]); };
  const weeks = l.length > 1 ? Math.max(1, (l[0].at - l[l.length - 1].at) / (7 * DAY)) : 0, ten = median(views.slice(0, 10)), prior = median(views.slice(10, 20)), slot = (p: CreatorPost) => { const x = instantToLocal(p.at, tz); return `${new Date(x.date + 'T00:00:00Z').getUTCDay()}-${Number(x.time.slice(0, 2))}`; };
  const starts = count(l.map((p) => (/^(.{4,40}?)(?:\s*[:|#–-]\s|\s+(?:ep|episode|part|no\.?|day)\b)/i.exec(p.title)?.[1] || '').trim()).filter(Boolean));
  return {
    posts: l.length, average: views.length ? views.reduce((a, b) => a + b, 0) / views.length : null, median: median(views), rate: median(rates), perWeek: weeks ? l.length / weeks : null, seconds: median(l.map((p) => p.seconds).filter((s): s is number => !!s)),
    best: order[0] || null, worst: order.length > 1 ? order[order.length - 1] : null, topics: count(l.flatMap((p) => wordsOf(p.title).filter((w) => w.length > 3 && !/^\d+$/.test(w)))).filter(([, n]) => n > 1).slice(0, 8).map(([word, n]) => ({ word, posts: n })),
    patterns: count(l.map((p) => patternOf(p.title))).filter(([p]) => p !== 'plain').slice(0, 4).map(([pattern, n]) => ({ pattern, posts: n })), hours: count(l.map(slot)).slice(0, 3).map(([k, n]) => { const [dow, hour] = k.split('-').map(Number); return { dow, hour, posts: n }; }), formats: count(l.map((p) => p.format as string)).map(([format, n]) => ({ format, posts: n })),
    change: ten != null && prior ? ten / prior - 1 : null, series: starts.filter(([, n]) => n >= 2).slice(0, 4).map(([name, n]) => ({ name, posts: n })),
  };
}

// --- forecasting ------------------------------------------------------------------------
export interface DayValue { date: string; value: number }
export interface Forecast {
  points: { date: string; value: number; low: number; high: number }[]; direction: 'up' | 'down' | 'flat' | 'unclear';
  /** measured on its own past: typical miss, and whether it beats assuming nothing changes */
  error: number; naive: number; method: 'trend' | 'flat'; evergreen: boolean;
  /** a week within the next two months that stood out a year earlier */
  season: { date: string; lift: number } | null; from: number;
}
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
/** keep: how much of today's slope survives into the next day; 0 is “no change” */
function project(log: number[], horizon: number, keep: number): number[] {
  const n = log.length, tail = log.slice(-56), base = median(tail)!, wk = Array.from({ length: 7 }, (_, d) => { const v = tail.map((x, i) => ({ x, d: (n - tail.length + i) % 7 })).filter((o) => o.d === d).map((o) => o.x - base); return v.length > 2 ? median(v)! : 0; });
  const flat = log.slice(-28).map((x, i) => x - wk[(n - Math.min(28, n) + i) % 7]), level = median(flat.slice(-7))!, slopes: number[] = [];
  for (let i = 0; i < flat.length; i++) for (let j = i + 3; j < flat.length; j++) slopes.push((flat[j] - flat[i]) / (j - i));
  const slope = keep ? clamp(median(slopes) ?? 0, -0.15, 0.15) : 0;
  let go = slope * 3; // the last week's middle is three days old
  return Array.from({ length: horizon }, (_, h) => { go += slope * keep ** h; return level + go + wk[(n + h) % 7]; });
}
/** daily counts, oldest first, at least six weeks of them */
export function forecast(days: DayValue[], horizon = 14): Forecast | null {
  if (days.length < 42) return null;
  const log = days.map((d) => Math.log1p(d.value)), n = log.length, ways = [0, 0.85, 0.97], miss = ways.map(() => [] as number[][]);
  for (let k = 1; k <= 8; k++) { // replay the past: pretend it's earlier, predict, compare
    const cut = n - horizon - (k - 1) * 5;
    if (cut < 28) break;
    ways.forEach((keep, w) => miss[w].push(project(log.slice(0, cut), horizon, keep).map((p, i) => log[cut + i] - p)));
  }
  if (miss[0].length < 2) return null;
  const err = (m: number[][]) => mean(m.flat().map(Math.abs)), naive = err(miss[0]), pick = [1, 2].filter((w) => err(miss[w]) < naive * 0.98).sort((a, b) => err(miss[a]) - err(miss[b]))[0] ?? 0, method = pick ? 'trend' : 'flat', used = miss[pick], ahead = project(log, horizon, ways[pick]), last = days[n - 1].date;
  const points = ahead.map((p, h) => { const near = used.flatMap((m) => m.slice(Math.max(0, h - 2), h + 3)).map(Math.abs).sort((a, b) => a - b), w = Math.max(0.05, near[Math.min(near.length - 1, Math.floor(near.length * 0.8))] ?? 0.5); return { date: addDays(last, h + 1), value: Math.expm1(p), low: Math.max(0, Math.expm1(p - w)), high: Math.expm1(p + w) }; });
  const now = median(days.slice(-7).map((d) => d.value))!, end = points.slice(-7), lo = mean(end.map((p) => p.low)), hi = mean(end.map((p) => p.high)), to = mean(end.map((p) => p.value));
  const year = days.slice(-365).map((d) => d.value), mid = median(year) || 0, spread = median(year.map((v) => Math.abs(v - mid))) ?? 0;
  return { points, direction: lo > now * 1.05 ? 'up' : hi < now * 0.95 ? 'down' : hi - lo > Math.max(now, 1) * 1.5 ? 'unclear' : Math.abs(to / Math.max(1, now) - 1) < 0.15 ? 'flat' : 'unclear', error: err(used), naive, method, evergreen: days.length >= 180 && mid >= 20 && spread / mid < 0.35 && Math.max(...days.slice(-30).map((d) => d.value)) < mid * 4, season: seasonOf(days), from: n };
}
function seasonOf(days: DayValue[]): Forecast['season'] {
  if (days.length < 330) return null;
  const last = days[days.length - 1].date, usual = median(days.map((d) => d.value)) || 0, at = new Map(days.map((d) => [d.date, d.value]));
  let best: Forecast['season'] = null;
  for (let k = 1; k <= 60; k++) { const then = addDays(last, k - 364), w = [-3, -2, -1, 0, 1, 2, 3].map((o) => at.get(addDays(then, o))).filter((v): v is number => v != null); if (w.length < 5) continue; const lift = mean(w) / Math.max(1, usual); if (lift >= 1.8 && (!best || lift > best.lift)) best = { date: addDays(last, k), lift }; }
  return best;
}

// --- hooks and titles ---------------------------------------------------------------------
export const APPROACHES = ['curiosity', 'surprise', 'emotional', 'humour', 'educational', 'comparison', 'challenge', 'ranking', 'myth', 'beforeafter', 'mystery', 'relatable'] as const;
export type Approach = (typeof APPROACHES)[number];
export const APPROACH: Record<Approach, { name: string; why: string }> = {
  curiosity: { name: 'Curiosity', why: 'An open question gives people a reason to wait for the answer. Answer it in the video.' },
  surprise: { name: 'Surprise', why: 'Something unexpected earns a second look. Show the surprising thing early.' },
  emotional: { name: 'Emotional story', why: 'People follow a person more easily than a subject.' },
  humour: { name: 'Humour', why: 'A joke people recognise themselves in is one they send to friends.' },
  educational: { name: 'Educational', why: 'A plain promise to explain suits people who searched for it.' },
  comparison: { name: 'Unexpected comparison', why: 'Setting it beside something familiar makes its size or strangeness clear at once.' },
  challenge: { name: 'Challenge', why: 'People stay to see whether they got it right, and answer in the comments.' },
  ranking: { name: 'Ranking', why: 'A list has a finish line, so people wait for the last one.' },
  myth: { name: 'Myth or fact', why: 'It offers to settle an argument. Name a source for each verdict.' },
  beforeafter: { name: 'Before and after', why: 'Two pictures side by side explain change faster than words.' },
  mystery: { name: 'Mystery', why: 'An unanswered question pulls people through. Say plainly what is still unknown.' },
  relatable: { name: 'Relatable', why: 'People stop when it sounds like their own life.' },
};
export const LANGUAGES = [{ id: 'en', name: 'English' }, { id: 'tl', name: 'Tagalog' }, { id: 'taglish', name: 'Taglish' }, { id: 'ceb', name: 'Cebuano' }] as const;
export const languageName = (l: string) => LANGUAGES.find((x) => x.id === l)?.name || l;
type Lines = Record<Approach, [hook: string, title: string]>;
/** none of these states a fact about the subject, because nothing has checked one yet */
const LINES: Record<string, Lines> = {
  en: {
    curiosity: ['Here’s the question about {t} I couldn’t let go of.', 'Why is {t} like this?'], surprise: ['I didn’t expect this about {t}.', '{t}: the part I didn’t expect'], emotional: ['{t} looks different when it’s your own family.', '{t}: one family’s story'], humour: ['Me, pretending I understand {t}.', 'Pretending I understand {t}'],
    educational: ['{t}, explained quickly.', 'What is {t}? A simple explanation'], comparison: ['Let’s put {t} next to something you use every day.', '{t}, compared'], challenge: ['Three questions about {t}. How many can you get?', 'How well do you know {t}?'], ranking: ['Let’s rank {t}, from ordinary to unbelievable.', '{t}, ranked'],
    myth: ['True or false? What people say about {t}.', '{t}: true or false?'], beforeafter: ['{t}, then and now.', '{t}: then and now'], mystery: ['What do we still not know about {t}?', 'The mystery of {t}'], relatable: ['If {t} has ever confused you, this is for you.', '{t}, for anyone who’s confused'],
  },
  tl: {
    curiosity: ['Naisip mo na ba kung bakit ganito ang {t}?', 'Bakit nga ba ganito ang {t}?'], surprise: ['Hindi ko inasahan ito tungkol sa {t}.', '{t}: ang hindi ko inasahan'], emotional: ['Iba ang {t} kapag pamilya mo na ang apektado.', '{t}: kuwento ng isang pamilya'], humour: ['Ako, nagkukunwaring alam ko ang {t}.', 'Kunwari alam ko ang {t}'],
    educational: ['{t}, ipapaliwanag ko nang mabilis.', 'Ano ang {t}? Simpleng paliwanag'], comparison: ['Itabi natin ang {t} sa bagay na ginagamit mo araw-araw.', '{t}: ikumpara natin'], challenge: ['Tatlong tanong tungkol sa {t}. Ilan ang masasagot mo?', 'Gaano mo kakilala ang {t}?'], ranking: ['Iranggo natin ang {t}, mula karaniwan hanggang nakakagulat.', '{t}: niranggo'],
    myth: ['Totoo o hindi? Mga sabi-sabi tungkol sa {t}.', '{t}: totoo o sabi-sabi?'], beforeafter: ['{t}, noon at ngayon.', '{t}: noon at ngayon'], mystery: ['Ano pa ang hindi natin alam tungkol sa {t}?', 'Ang misteryo ng {t}'], relatable: ['Kung nalito ka na sa {t}, para sa’yo ’to.', 'Para sa mga nalilito sa {t}'],
  },
  taglish: {
    curiosity: ['Napaisip ka na ba kung bakit ganito ang {t}?', '{t}: bakit nga ba ganito?'], surprise: ['Hindi ko in-expect ’to about {t}.', '{t}: hindi ko in-expect ’to'], emotional: ['Iba na ang {t} kapag family mo na ang affected.', '{t}: story ng isang family'], humour: ['Ako, nagpe-pretend na gets ko ang {t}.', 'POV: kunwari gets mo ang {t}'],
    educational: ['{t}, explain ko nang mabilis.', 'Ano ba ang {t}? Simple explanation'], comparison: ['I-compare natin ang {t} sa bagay na gamit mo everyday.', '{t}: i-compare natin'], challenge: ['Three questions about {t}. Ilan ang masasagot mo?', 'Gaano mo kakilala ang {t}?'], ranking: ['I-rank natin ang {t}, from normal to nakakagulat.', '{t}, ranked'],
    myth: ['Totoo ba o fake? Mga sinasabi about {t}.', '{t}: totoo ba o fake?'], beforeafter: ['{t}, noon vs ngayon.', '{t}: noon vs ngayon'], mystery: ['Ano pa ang hindi natin alam about {t}?', 'Ang mystery ng {t}'], relatable: ['Kung na-confuse ka na sa {t}, para sa’yo ’to.', 'Para sa mga confused sa {t}'],
  },
  ceb: {
    curiosity: ['Nakahunahuna ka na ba nganong ingon ani ang {t}?', 'Ngano man nga ingon ani ang {t}?'], surprise: ['Wala ko magdahom niini bahin sa {t}.', '{t}: ang wala nako damha'], emotional: ['Lahi ang {t} kung pamilya na nimo ang apektado.', '{t}: istorya sa usa ka pamilya'], humour: ['Ako, nagpakaaron-ingnon nga kahibalo sa {t}.', 'Kunohay kahibalo ko sa {t}'],
    educational: ['{t}, akong ipasabot og dali.', 'Unsa ang {t}? Yano nga pagpasabot'], comparison: ['Itandi nato ang {t} sa butang nga imong gigamit kada adlaw.', '{t}: atong itandi'], challenge: ['Tulo ka pangutana bahin sa {t}. Pila imong matubag?', 'Unsa ka kaila sa {t}?'], ranking: ['I-ranggo nato ang {t}, gikan sa kasagaran ngadto sa makapakurat.', '{t}: giranggo'],
    myth: ['Tinuod o dili? Mga sulti-sulti bahin sa {t}.', '{t}: tinuod o sulti-sulti?'], beforeafter: ['{t}, kaniadto ug karon.', '{t}: kaniadto ug karon'], mystery: ['Unsa pa ang wala nato mahibaloi bahin sa {t}?', 'Ang misteryo sa {t}'], relatable: ['Kung naglibog ka na sa {t}, para nimo ni.', 'Para sa mga naglibog sa {t}'],
  },
};
const CTA: Record<string, string[]> = { en: ['Which part surprised you? Tell me below.', 'Follow for the next one.'], tl: ['Alin ang ikinagulat mo? I-comment mo.', 'I-follow para sa susunod.'], taglish: ['Alin ang na-shock ka? Comment mo.', 'Follow para sa next episode.'], ceb: ['Asa dapit ka nakurat? I-comment.', 'I-follow para sa sunod.'] };
const tidy = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
/** a whole headline doesn't fit inside a sentence, so it's “this story” there */
export const isHeadline = (s: string) => s.trim().split(/\s+/).length > 5;
const GENERIC = new Set<string>();
/** a word too broad to be an idea on its own, such as “price” */
export const isGeneric = (k: string): boolean => { if (!GENERIC.size) for (const t of Object.values(CHANNEL_TEMPLATES)) for (const w of t.keywords) GENERIC.add(fold(w)); return GENERIC.has(fold(k)); };
const STORY: Record<string, string> = { en: 'this story', tl: 'balitang ito', taglish: 'balitang ’to', ceb: 'kini nga balita' };
export const linesFor = (topic: string, lang: string, approaches: readonly Approach[] = APPROACHES, headline = isHeadline(topic)) => approaches.map((a) => { const [h, t] = (LINES[lang] || LINES.en)[a], subject = headline ? STORY[lang] || STORY.en : topic; return { approach: a, hook: tidy(h.replace('{t}', subject)), title: tidy(t.replace('{t}', subject)) }; });

export const PATTERNS = ['question', 'number', 'myth', 'thennow', 'versus', 'howto', 'story', 'plain'] as const;
export type Pattern = (typeof PATTERNS)[number];
export const PATTERN: Record<Pattern, string> = { question: 'Question', number: 'Number or list', myth: 'Myth or fact', thennow: 'Then and now', versus: 'Comparison', howto: 'How to', story: 'First-person story', plain: 'Plain statement' };
const PATTERN_APPROACH: Record<Pattern, Approach[]> = { question: ['curiosity', 'mystery', 'challenge'], number: ['ranking'], myth: ['myth'], thennow: ['beforeafter'], versus: ['comparison'], howto: ['educational'], story: ['emotional', 'relatable', 'surprise'], plain: [] };
/** the shape of a title or first line */
export function patternOf(s: string): Pattern {
  const t = s.split('\n')[0];
  if (/\b(myth|fact or|true or false|totoo|tinuod|fake)\b/i.test(t)) return 'myth';
  if (/\b(then and now|then vs|noon (at|vs|ug)|before (and|vs) after|kaniadto)\b/i.test(t)) return 'thennow';
  if (/\b(vs\.?|versus|kumpara|compared|itandi)\b/i.test(t)) return 'versus';
  if (/^(how to|paano (mag|mo|gumawa|maging)|unsaon)\b/i.test(t.trim())) return 'howto';
  if (isQuestion(t)) return 'question';
  if (/^(top\s+)?\d{1,3}\b(?!\s*(january|february|march|april|may|june|july|august|september|october|november|december))/i.test(t.trim()) || /\b(top \d+|ranked|ranking)\b/i.test(t)) return 'number';
  if (/^(i|my|we|our|ako|ang aking|kami|akong|pov)\b/i.test(t.trim())) return 'story';
  return 'plain';
}

export interface Remark { level: 'good' | 'watch' | 'info'; area: string; text: string }
/** a checklist for a title. The number says how many checks pass, not how it will perform. */
export function checkTitle(title: string, o: { platform?: Platform; subject?: string } = {}): { score: number; notes: Remark[] } {
  const t = title.trim(), n = [...t].length, notes: Remark[] = [], add = (ok: boolean, good: string, bad: string) => notes.push({ level: ok ? 'good' : 'watch', area: 'Title', text: ok ? good : bad });
  if (!t) return { score: 0, notes: [] };
  const fits = o.platform === 'youtube' || !o.platform ? 60 : 80;
  add(n <= fits, `Fits on a phone (${n} characters).`, `Phones cut it off after about ${fits} characters; this has ${n}.`);
  add(n >= 15, 'Long enough to say what it’s about.', 'Too short to say what it’s about.');
  add(patternOf(t) !== 'plain', `${PATTERN[patternOf(t)]}: gives a reason to click.`, 'A flat statement. A question, a number or a comparison gives a reason to click.');
  const caps = t.match(/\b\p{Lu}{4,}\b/gu) || [];
  add(caps.length < 2 && !/[!?]{2,}/.test(t), 'Calm punctuation.', 'Capitals or repeated marks read as spam.');
  const claim = /\b(guaranteed|100%|shocking|you won'?t believe|you won’t believe|secret they|exposed|cure|miracle|hindi ka maniniwala|nakakagulat na lihim)\b/i.exec(t);
  add(!claim, 'No claim it can’t back up.', `“${claim?.[0]}” promises more than most videos deliver. Say what actually happens.`);
  if (o.subject) add(mentions(t.slice(0, 50), o.subject), 'Names the subject early.', 'The subject isn’t in the first few words, where people search and skim.');
  return { score: Math.round((notes.filter((x) => x.level === 'good').length / notes.length) * 100), notes };
}

// --- ideas ----------------------------------------------------------------------------------
export const IDEA_STAGES = ['discovered', 'shortlisted', 'researching', 'approved', 'scripting', 'storyboard', 'production', 'editing', 'review', 'scheduled', 'published', 'analysis'] as const;
export type IdeaStage = (typeof IDEA_STAGES)[number];
export const IDEA_STAGE: Record<IdeaStage, string> = { discovered: 'Discovered', shortlisted: 'Shortlisted', researching: 'Researching', approved: 'Approved', scripting: 'Scriptwriting', storyboard: 'Storyboarding', production: 'Production', editing: 'Editing', review: 'Review', scheduled: 'Scheduled', published: 'Published', analysis: 'Performance' };
export type IdeaFormat = 'video' | 'image' | 'carousel' | 'text';
export const FORMAT: Record<IdeaFormat, { name: string; aspect: string }> = { video: { name: 'Video', aspect: '9:16' }, image: { name: 'Single image', aspect: '4:5' }, carousel: { name: 'Carousel', aspect: '4:5' }, text: { name: 'Text post', aspect: '' } };
export const LENGTHS = [10, 15, 30, 45, 60, 90, 180, 300, 600, 1200] as const;
export const lengthName = (s: number) => (s < 120 ? `${s} seconds` : s >= 1200 ? `${Math.round(s / 60)} minutes or more` : `${Math.round(s / 60)} minutes`);
export interface Scene { time: string; shot: string; camera: string; motion: string; voice: string; text: string; sound: string }
export interface Brief {
  concept: string; why: string; audience: string; lang: string; format: IdeaFormat; seconds: number; platform: Platform;
  titles: string[]; hooks: string[]; opening: string; script: string; voiceover: string; scenes: Scene[]; thumbnails: string[]; imagePrompts: string[]; videoPrompts: string[]; sounds: string[]; music: string;
  caption: string; hashtags: string; keywords: string[]; cta: string[]; publish: string; effort: string; otherFormats: string[]; followUps: string[];
  /** facts to find and check before filming */
  check: string[]; refs: Ref[];
}
export interface IdeaScore { viral: number | null; opportunity: number | null; competition: number | null; relevance: number | null; saturation: number | null; difficulty: number | null; confidence: Confidence; stage: TrendStage | null; window: string; until: string | null; why: string[] }
export interface Idea {
  id: string; channelId: string; stage: IdeaStage; title: string; subject: string; brief: Brief; score: IdeaScore | null; by: 'rules' | 'ai' | 'assistant' | 'person'; starred: boolean; collection: string; notes: string;
  due: string | null; publishOn: string | null; taskId: string | null; noteId: string | null; postId: string | null; parentId: string | null;
  /** what really happened, next to what was expected */
  result: { views: number | null; engagement: number | null; /** against that account's usual; null when it can't be worked out */ lift: number | null; at: string } | null;
  createdAt: string; updatedAt: string;
}
export const emptyBrief = (c?: Partial<Channel>): Brief => ({ concept: '', why: '', audience: c?.audience || '', lang: c?.languages?.[0] || 'en', format: c?.format || 'video', seconds: c?.seconds || 45, platform: c?.platform || 'youtube', titles: [], hooks: [], opening: '', script: '', voiceover: '', scenes: [], thumbnails: [], imagePrompts: [], videoPrompts: [], sounds: [], music: '', caption: '', hashtags: '', keywords: [], cta: [], publish: '', effort: '', otherFormats: [], followUps: [], check: [], refs: [] });

/** parts a finished brief has and this one doesn't */
export function briefGaps(b: Brief): string[] {
  const video = b.format === 'video', need: [boolean, string][] = [[!b.concept, 'concept'], [b.titles.length < 2, 'titles'], [b.hooks.length < 2, 'hooks'], [!b.script.trim(), 'script'], [video && !b.scenes.length, 'storyboard'], [!b.thumbnails.length && video, 'thumbnail'], [!b.caption.trim(), 'caption']];
  return need.filter(([x]) => x).map(([, n]) => n);
}

/** a starting point made by rules. It leaves the script empty on purpose: rules can't know facts. */
export function buildBrief(subject: string, c: Channel, o: { refs?: Ref[]; why?: string; approaches?: Approach[]; publish?: string; headline?: boolean } = {}): Brief {
  const lang = c.languages[0] || 'en', grave = isGrave([subject, ...(o.refs || []).slice(0, 2).map((r) => r.title)].join(' ')), long = o.headline || isHeadline(subject), order = grave ? (['educational', 'beforeafter', 'mystery'] as Approach[]) : [...new Set([...(o.approaches || []), 'curiosity', 'educational', 'surprise', 'myth', 'challenge', 'comparison', 'relatable', 'beforeafter'] as Approach[])].slice(0, 6), lines = linesFor(subject, lang, order, long), cta = CTA[lang] || CTA.en;
  const secs = c.seconds, video = c.format === 'video', beats = video ? Math.max(1, Math.min(8, Math.round((secs - 8) / (secs <= 60 ? 9 : secs / 8)))) : 0, step = video ? (secs - 3 - 5) / Math.max(1, beats) : 0, at = (s: number) => (secs < 120 ? `${Math.round(s)}s` : `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`), who = c.characters.split(/[,;\n]/)[0]?.trim();
  const scenes: Scene[] = !video ? [] : [
    { time: `0–${at(3)}`, shot: who ? `${who} with the one picture that stands for ${long ? 'the story' : subject}` : `The one picture that stands for ${long ? 'the story' : subject}, filling the frame`, camera: 'Close, then a quick push in', motion: 'Something moves in the first half second', voice: lines[0].hook, text: lines[0].hook, sound: 'One short hit on the first word' },
    ...Array.from({ length: beats }, (_, i) => ({ time: `${at(3 + i * step)}–${at(3 + (i + 1) * step)}`, shot: i === 0 ? 'What it is, shown rather than said' : i === beats - 1 ? 'The answer to the opening question' : `Point ${i + 1}, with a new picture`, camera: i % 2 ? 'Wide' : 'Medium', motion: i % 2 ? 'Cut on the beat' : 'Slow drift', voice: '', text: '', sound: '' })),
    { time: `${at(secs - 5)}–${at(secs)}`, shot: 'Back to the first picture, so it loops', camera: 'Same as the opening', motion: 'Settle', voice: cta[0], text: cta[0], sound: 'Music resolves' },
  ];
  const look = [c.look, c.palette.length ? `colours ${c.palette.join(', ')}` : '', who ? `featuring ${who}` : ''].filter(Boolean).join('; ');
  return {
    ...emptyBrief(c), concept: `${FORMAT[c.format].name}${video ? ` of ${lengthName(secs)}` : ''} on ${long ? `“${subject}”` : subject}, for ${c.audience || 'this channel’s viewers'}.`, why: o.why || '',
    titles: long ? [subject] : lines.map((l) => l.title), hooks: lines.slice(0, 5).map((l) => l.hook), opening: scenes[0]?.shot || `One clear picture of ${subject}`, scenes,
    thumbnails: [`${subject} as one large object on a plain ground, three words at most`, 'A split frame: what people expect, and what it is', ...(who && !grave ? [`${who} reacting, looking at the subject`] : [])].slice(grave ? 1 : 0),
    imagePrompts: [`${subject}, one clear subject, room for text on the left${look ? `; ${look}` : ''}`], videoPrompts: video ? [`Opening shot, 3 seconds, vertical: ${scenes[0].shot}. Quick push in${look ? `; ${look}` : ''}`] : [],
    sounds: ['A short hit on the opening word', 'A soft tick on each new point'], music: c.tone ? `Instrumental that suits a ${c.tone.toLowerCase()} tone, quieter under the voice` : 'Light instrumental, quieter under the voice',
    hashtags: parseTags([subject.replace(/\s+/g, ''), ...c.keywords.slice(0, 4).map((k) => k.replace(/\s+/g, ''))].join(' ')).slice(0, 5).join(' '), keywords: [subject, ...c.keywords.filter((k) => mentions(subject, k))].slice(0, 6), cta,
    publish: o.publish || '', effort: difficulty(c, { refs: o.refs || [] }).value! >= 60 ? 'A day or more' : difficulty(c, { refs: o.refs || [] }).value! >= 35 ? 'Half a day' : 'An hour or two',
    otherFormats: (['video', 'carousel', 'image', 'text'] as IdeaFormat[]).filter((f) => f !== c.format).map((f) => FORMAT[f].name), followUps: long ? [] : lines.slice(3, 6).map((l) => l.title),
    check: [...(grave ? ['People were hurt. Keep it factual and kind, and leave out names and faces the family hasn’t shared'] : []), long ? 'What exactly happened, from two sources' : `What exactly is happening with ${subject}, from two sources`, 'Each number you say out loud, with where it came from', 'Whether anything changed since the news you’re using'], refs: (o.refs || []).slice(0, 6),
  };
}

export const REPURPOSE = [
  { id: 'shorts', name: 'Five short videos', n: 5, format: 'video' as IdeaFormat, seconds: 30 }, { id: 'long', name: 'One long video', n: 1, format: 'video' as IdeaFormat, seconds: 600 }, { id: 'carousel', name: 'A carousel', n: 1, format: 'carousel' as IdeaFormat, seconds: 0 }, { id: 'images', name: 'Three image posts', n: 3, format: 'image' as IdeaFormat, seconds: 0 },
  { id: 'texts', name: 'Ten text posts', n: 10, format: 'text' as IdeaFormat, seconds: 0 }, { id: 'infographic', name: 'An infographic', n: 1, format: 'image' as IdeaFormat, seconds: 0 }, { id: 'discussion', name: 'A discussion post', n: 1, format: 'text' as IdeaFormat, seconds: 0 }, { id: 'series', name: 'A follow-up series of four', n: 4, format: 'video' as IdeaFormat, seconds: 0 },
] as const;
export type RepurposeKind = (typeof REPURPOSE)[number]['id'];
/** the same subject and sources in other shapes; facts stay with the original */
export function repurpose(i: Idea, c: Channel, kind: RepurposeKind): { title: string; brief: Brief }[] {
  const r = REPURPOSE.find((x) => x.id === kind)!, lang = i.brief.lang, all = linesFor(i.subject, lang), secs = r.seconds || i.brief.seconds || c.seconds;
  return Array.from({ length: r.n }, (_, k) => {
    const l = all[(k + 1) % all.length], title = kind === 'discussion' ? all[0].title : l.title, b = buildBrief(i.subject, { ...c, languages: [lang], format: r.format, seconds: secs }, { refs: i.brief.refs, approaches: [l.approach], why: `Made from “${i.title}”` });
    const extra: Partial<Brief> = kind === 'infographic' ? { concept: `One tall picture that shows ${i.subject} at a glance`, opening: 'The main number, very large' } : kind === 'discussion' ? { concept: `A question about ${i.subject} that people can answer from their own life`, hooks: [all[0].hook, all[6].hook] } : kind === 'carousel' ? { concept: `Six to eight slides on ${i.subject}: the question, one point a slide, then the answer`, opening: 'Slide one: the question, and nothing else' } : kind === 'series' ? { concept: `Episode ${k + 1} of 4 on ${i.subject}: ${APPROACH[l.approach].name.toLowerCase()}` } : {};
    // the words written for the original carry over as material, clearly marked
    return { title, brief: { ...b, ...extra, check: i.brief.check.length ? i.brief.check : b.check, script: '', ...(i.brief.script ? { why: `Made from “${i.title}”. Its script is the source for the facts here.` } : {}) } };
  });
}

// --- gaps -------------------------------------------------------------------------------------
export const GAP = { language: 'Missing in your language', abroad: 'Big elsewhere, not here yet', question: 'A question people ask', quiet: 'Searched a lot, covered little', refresh: 'Worth updating', series: 'Could be a series' } as const;
export type GapKind = keyof typeof GAP;
export interface Gap { kind: GapKind; title: string; why: string; topicId: string | null; score: number; refs: Ref[] }
export function findGaps(c: Channel, list: { topic: Topic; scores: TopicScores }[], own: { item: SocialItem; lift: number }[], now: number, newsOn = true): Gap[] {
  const out: Gap[] = [], home = new Set(list.filter((x) => x.topic.region === c.country).map((x) => x.topic.key)), local = c.languages.some((l) => l === 'tl' || l === 'taglish') ? 'tl' : c.languages.includes('ceb') ? 'ceb' : null;
  const seen = new Set<string>();
  for (const { topic: t, scores: s } of list) {
    if (seen.has(t.key)) continue; // the same subject in another country
    const rel = s.relevance?.value ?? 0, demand = Math.max(0, ...t.seen.map((x) => size(x.source, x.value) ?? 0));
    if (rel < 40 || s.stage === 'declining') continue;
    const add = (kind: GapKind, why: string, bonus: number) => seen.add(t.key) && out.push({ kind, title: t.title, why, topicId: t.id, refs: t.refs.slice(0, 4), score: Math.round(clamp(0.45 * demand + 0.35 * (rel / 100) + 0.2 * bonus) * 100) });
    const searches = t.seen.find((x) => x.source === 'google')?.value ?? 0;
    if (local && t.langs && !t.langs.includes(local)) add('language', `Wikipedia covers it in ${t.langs.length} ${t.langs.length === 1 ? 'language' : 'languages'}, but not in ${local === 'tl' ? 'Tagalog' : 'Cebuano'}`, 1);
    else if (t.region !== c.country && !home.has(t.key) && t.seen.some((x) => x.source === 'google' || x.source === 'wikipedia')) add('abroad', `On the list ${inRegion(t.region)}, and not ${inRegion(c.country)} yet`, 0.8);
    else if (isQuestion(t.title) && t.seen.some((x) => x.source === 'google')) add('question', `People are typing this as a question ${inRegion(t.region)}`, 0.9);
    else if (newsOn && searches >= 1000 && (s.competition.value ?? 100) <= 15) add('quiet', `${compactNum(searches)}+ searches, and almost nothing about it in your news feeds`, 1);
  }
  for (const k of c.keywords) { const l = list.filter((x, i) => mentions(x.topic.title, k) && now - x.topic.lastAt < 14 * DAY && list.findIndex((y) => sameSubject(y.topic.key, x.topic.key)) === i); if (l.length >= 3) out.push({ kind: 'series', title: k, why: `${l.length} subjects about ${k} came up in two weeks: ${l.slice(0, 3).map((x) => x.topic.title).join(', ')}`, topicId: null, score: Math.min(90, 45 + l.length * 5), refs: l.slice(0, 4).flatMap((x) => x.topic.refs.slice(0, 1)) }); }
  for (const { item, lift } of own) if (lift >= 1.5 && now - Date.parse(item.at) > 180 * DAY) out.push({ kind: 'refresh', title: item.text.split('\n')[0].slice(0, 90), why: `It did ${lift.toFixed(1)}× your usual ${Math.round((now - Date.parse(item.at)) / (30 * DAY))} months ago`, topicId: null, score: Math.round(clamp(0.4 + lift / 12) * 100), refs: item.url ? [{ title: 'Your original', url: item.url }] : [] });
  return out.sort((a, b) => b.score - a.score).slice(0, 40);
}

// --- learning from your own posts -------------------------------------------------------------
export interface Learned { patterns: { pattern: Pattern; lift: number; posts: number }[]; lengths: { name: string; lift: number; posts: number }[]; approaches: Approach[]; from: number }
export const MIN_LEARN = 3;
/** which shapes of first line did better than usual, pulled towards “no difference” when there are few */
export function learn(items: SocialItem[]): Learned {
  const s = lifts(items), all = s.size ? mean([...s.values()]) : 1, group = <K extends string>(key: (i: SocialItem) => K) => { const m = new Map<K, number[]>(); for (const [i, v] of s) { const k = key(i); m.set(k, [...(m.get(k) || []), v]); } return [...m].filter(([, v]) => v.length >= MIN_LEARN).map(([k, v]) => ({ k, lift: (v.reduce((a, b) => a + b, 0) + 4 * all) / (v.length + 4) / all, posts: v.length })).sort((a, b) => b.lift - a.lift); };
  const patterns = group((i) => patternOf(i.text)).map(({ k, lift, posts }) => ({ pattern: k, lift, posts }));
  const lengths = group((i) => { const n = [...i.text.split('\n')[0]].length; return n <= 40 ? 'Up to 40 characters' : n <= 70 ? '41 to 70 characters' : 'Over 70 characters'; }).map(({ k, lift, posts }) => ({ name: k, lift, posts }));
  return { patterns, lengths, approaches: patterns.filter((p) => p.lift > 1.05).flatMap((p) => PATTERN_APPROACH[p.pattern]), from: s.size };
}
/** did higher scores really do better? Compares every pair of finished ideas. */
export function calibration(ideas: Pick<Idea, 'score' | 'result'>[]): { pairs: number; right: number; ideas: number } {
  const l = ideas.filter((i) => i.score?.opportunity != null && i.result?.lift != null).map((i) => [i.score!.opportunity!, i.result!.lift!]);
  let pairs = 0, right = 0;
  for (let a = 0; a < l.length; a++) for (let b = a + 1; b < l.length; b++) if (l[a][0] !== l[b][0] && l[a][1] !== l[b][1]) { pairs++; if (l[a][0] > l[b][0] === l[a][1] > l[b][1]) right++; }
  return { pairs, right, ideas: l.length };
}

// --- looking closely at one piece of content ----------------------------------------------------
/** measured on the device that has the file; the video itself is never sent anywhere for this */
export interface ClipMeasures { seconds: number; width: number; height: number; /** times of hard cuts */ cuts: number[]; /** share of the picture that changes in the first three seconds, 0–1 */ openingMotion: number; brightness: number; /** 0–1, how alike the first and last frames are */ loop: number; loudness: number | null; /** quiet stretches longer than 0.7s */ silences: { at: number; for: number }[] }
export function reviewClip(m: ClipMeasures): Remark[] {
  const n: Remark[] = [], add = (ok: boolean | null, area: string, text: string) => n.push({ level: ok == null ? 'info' : ok ? 'good' : 'watch', area, text }), rate = m.cuts.length / (m.seconds / 60), edges = [0, ...m.cuts, m.seconds], holds = edges.slice(1).map((x, i) => ({ at: edges[i], for: x - edges[i] })).sort((a, b) => b.for - a.for), early = m.cuts.filter((c) => c <= 3).length, short = m.seconds <= 180;
  add(m.openingMotion > 0.06 || early > 0, 'First three seconds', early ? `${early} ${early === 1 ? 'cut' : 'cuts'} in the first three seconds.` : m.openingMotion > 0.06 ? 'The picture moves straight away.' : 'Almost nothing moves in the first three seconds. Start on the action.');
  add(null, 'Pace', `${m.cuts.length} ${m.cuts.length === 1 ? 'cut' : 'cuts'}, about ${Math.round(rate)} a minute.`);
  if (short) add(holds[0].for <= 8, 'Longest shot', holds[0].for <= 8 ? `No shot runs past ${holds[0].for.toFixed(1)} seconds.` : `One shot runs ${holds[0].for.toFixed(1)} seconds from ${holds[0].at.toFixed(1)}s. People may leave there unless something changes.`);
  if (m.silences.length) add(false, 'Gaps in the sound', `${m.silences.length} quiet ${m.silences.length === 1 ? 'stretch' : 'stretches'}, the longest ${Math.max(...m.silences.map((s) => s.for)).toFixed(1)} seconds at ${m.silences.reduce((a, b) => (b.for > a.for ? b : a)).at.toFixed(1)}s. Trim ${m.silences.length === 1 ? 'it' : 'them'} if nothing happens there.`); else if (m.loudness != null) add(true, 'Gaps in the sound', 'No long silences.');
  if (m.loudness != null) add(m.loudness > -24 && m.loudness < -8, 'Loudness', m.loudness <= -24 ? `Quiet: about ${Math.round(m.loudness)} dB on average. Phones will struggle.` : m.loudness >= -8 ? `Very loud: about ${Math.round(m.loudness)} dB on average, so it may distort.` : `About ${Math.round(m.loudness)} dB on average, a comfortable level.`); else add(null, 'Loudness', 'This file’s sound couldn’t be read here.');
  add(m.brightness > 0.2, 'Brightness', m.brightness > 0.2 ? 'Bright enough for a phone outdoors.' : 'Dark overall. It will be hard to see outdoors.');
  if (short) add(m.loop > 0.9 ? true : null, 'Loop', m.loop > 0.9 ? 'The end matches the start, so it loops cleanly.' : 'The last picture differs from the first. Ending on the opening picture makes people watch twice.');
  add(m.height >= m.width || !short, 'Shape', m.height >= m.width ? 'Upright, which fills a phone.' : short ? 'Wide. Shorts, Reels and TikTok show it small.' : 'Wide, which suits a long video.');
  return n;
}
const GOODW = /\b(love|great|amazing|best|funny|helpful|thanks|thank you|nice|wow|galing|ganda|salamat|husay|nakakatawa|solid|idol|nindot|lingaw)\b/i, BADW = /\b(hate|bad|boring|fake|wrong|worst|slow|annoying|misleading|confusing|pangit|mali|nakakainis|bagal|peke|baho|dili tinuod)\b/i;
export interface TextReview { notes: Remark[]; questions: string[]; complaints: string[]; mood: { good: number; bad: number; neutral: number } | null }
export function reviewText(o: { title?: string; script?: string; comments?: string; seconds?: number | null; subject?: string }): TextReview {
  const notes: Remark[] = [], lines = (o.script || '').split(/(?<=[.!?…])\s+|\n+/).map((x) => x.trim()).filter(Boolean), count = (o.script || '').split(/\s+/).filter(Boolean).length;
  if (o.title?.trim()) notes.push(...checkTitle(o.title, { subject: o.subject }).notes);
  if (lines.length) {
    const first = lines[0], p = patternOf(first), n = first.split(/\s+/).length, last = lines[lines.length - 1];
    notes.push({ level: p !== 'plain' || n <= 10 ? 'good' : 'watch', area: 'Opening hook', text: `“${first.slice(0, 120)}” ${p !== 'plain' ? `opens with a ${PATTERN[p].toLowerCase()}` : n <= 10 ? 'is short and direct' : `is a plain statement of ${n} words. Open with the question or the surprising part`}.` });
    notes.push({ level: n <= 12 ? 'good' : 'watch', area: 'First three seconds', text: n <= 12 ? 'The first sentence can be said in about three seconds or a little more.' : `The first sentence takes about ${Math.round(n / 2.6)} seconds to say.` });
    if (o.seconds) { const w = count / (o.seconds / 60); notes.push({ level: w >= 110 && w <= 190 ? 'good' : 'watch', area: 'Voice-over pace', text: `${Math.round(w)} words a minute${w > 190 ? ', which is hard to follow' : w < 110 ? ', which leaves long gaps' : ''}.` }); }
    const asks = lines.filter((l) => l.endsWith('?')).length, turns = lines.filter((l) => /^(but|however|then|until|except|pero|kaso|ngunit|apan|kaya lang)\b/i.test(l)).length;
    notes.push({ level: turns ? 'good' : 'watch', area: 'Turns in the story', text: turns ? `${turns} ${turns === 1 ? 'turn' : 'turns'} (“but”, “then”, “pero”) to keep people with it.` : 'No turn such as “but” or “until”. One in the middle gives people a reason to stay.' });
    if (asks) notes.push({ level: 'good', area: 'Curiosity gaps', text: `${asks} ${asks === 1 ? 'question' : 'questions'} asked out loud.` });
    notes.push(/\b(follow|comment|subscribe|share|save|tell me|i-follow|i-comment|i-share|mag-subscribe)\b/i.test(lines.slice(-3).join(' ')) ? { level: 'good', area: 'Call to action', text: `Ends by asking for something: “${last.slice(0, 90)}”` } : { level: 'watch', area: 'Call to action', text: 'The ending doesn’t ask for anything. One small request is enough.' });
  }
  const cs = (o.comments || '').split(/\n+/).map((x) => x.trim()).filter((x) => x.length > 2), good = cs.filter((c) => GOODW.test(c) && !BADW.test(c)).length, bad = cs.filter((c) => BADW.test(c));
  return { notes, questions: [...new Set(cs.filter((c) => c.includes('?') || isQuestion(c)))].slice(0, 12), complaints: bad.slice(0, 12), mood: cs.length ? { good, bad: bad.length, neutral: cs.length - good - bad.length } : null };
}

// --- bringing numbers in ------------------------------------------------------------------------
export interface ImportedPost { creator: string; platform: Platform | null; title: string; url: string | null; at: number; views: number | null; likes: number | null; comments: number | null; shares: number | null; followers: number | null; seconds: number | null; /** the creator's usual views, if the source says */ usual?: number | null }
export function parseCsv(text: string): string[][] {
  const rows: string[][] = []; let row: string[] = [], cell = '', quoted = false;
  const s = text.replace(/^\uFEFF/, ''), head = s.slice(0, s.indexOf('\n') < 0 ? s.length : s.indexOf('\n')), sep = (head.match(/\t/g)?.length ?? 0) > (head.match(/,/g)?.length ?? 0) ? '\t' : (head.match(/;/g)?.length ?? 0) > (head.match(/,/g)?.length ?? 0) ? ';' : ',';
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) { if (c === '"') { if (s[i + 1] === '"') { cell += '"'; i++; } else quoted = false; } else cell += c; }
    else if (c === '"' && !cell) quoted = true; else if (c === sep) { row.push(cell); cell = ''; } else if (c === '\n' || c === '\r') { if (c === '\r' && s[i + 1] === '\n') i++; row.push(cell); cell = ''; if (row.some((x) => x.trim())) rows.push(row); row = []; } else cell += c;
  }
  row.push(cell); if (row.some((x) => x.trim())) rows.push(row);
  return rows;
}
const COLS: Record<string, RegExp> = { usual: /^(median|usual|typical|average).?views/i, creator: /^(creator|channel|account|author|username|handle|page|name)/i, platform: /^(platform|network|site)/i, title: /^(title|caption|text|description|video|post)(?!.*(url|link|id|date|time))/i, url: /(url|link|permalink)/i, at: /^(date|published|posted|created|upload|timestamp|time)/i, views: /^(views|plays|view.?count|impressions|reach)/i, likes: /^(likes|reactions|like.?count|favou?rites)/i, comments: /^(comments|replies|comment.?count)/i, shares: /^(shares|reposts|share.?count)/i, followers: /^(followers|subscribers|subs)/i, seconds: /^(seconds|duration|length)/i };
/** "12.5K", "1,204", "3M+" */
export const readNumber = (v: unknown): number | null => { if (typeof v === 'number') return Number.isFinite(v) && v >= 0 ? v : null; const m = /^\s*([\d.,]+)\s*([kmb])?\+?\s*$/i.exec(String(v ?? '')); if (!m) return null; const n = Number(m[1].replace(/,/g, '')); return Number.isFinite(n) ? Math.round(n * ({ k: 1e3, m: 1e6, b: 1e9 }[m[2]?.toLowerCase() as 'k'] || 1)) : null; };
const readLength = (v: unknown): number | null => { const m = /^(?:(\d+):)?(\d{1,2}):(\d\d)$/.exec(String(v ?? '').trim()); return m ? Number(m[1] || 0) * 3600 + Number(m[2]) * 60 + Number(m[3]) : readNumber(v); };
const hostOf = (u: string): Platform | null => { const h = /^https?:\/\/(?:www\.|m\.)?([^/]+)/.exec(u)?.[1] || ''; return /youtu/.test(h) ? 'youtube' : /tiktok/.test(h) ? 'tiktok' : /instagram/.test(h) ? 'instagram' : /facebook|fb\./.test(h) ? 'facebook' : /threads/.test(h) ? 'threads' : /(^|\.)x\.com|twitter/.test(h) ? 'x' : /bsky/.test(h) ? 'bluesky' : /pinterest/.test(h) ? 'pinterest' : /linkedin/.test(h) ? 'linkedin' : null; };
export const platformOf = (v: unknown, url: string | null): Platform | null => { const s = String(v ?? '').toLowerCase().trim(); return (({ yt: 'youtube', shorts: 'youtube', ig: 'instagram', reels: 'instagram', fb: 'facebook', twitter: 'x' } as Record<string, Platform>)[s] ?? (['facebook', 'instagram', 'threads', 'youtube', 'tiktok', 'linkedin', 'x', 'pinterest', 'bluesky'].includes(s) ? (s as Platform) : null)) ?? (url ? hostOf(url) : null); };
/** rows from a CSV or a JSON list; anything unreadable is counted, not guessed */
export function parseImport(text: string): { posts: ImportedPost[]; skipped: number; columns: string[] } {
  let recs: Record<string, unknown>[];
  if (/^\s*[[{]/.test(text)) { const j = JSON.parse(text), l = Array.isArray(j) ? j : Object.values(j).find(Array.isArray); recs = Array.isArray(l) ? (l as Record<string, unknown>[]).filter((x) => x && typeof x === 'object') : []; }
  else { const [head, ...rows] = parseCsv(text); recs = (rows || []).map((r) => Object.fromEntries((head || []).map((h, i) => [h.trim(), r[i]]))); }
  const keys = Object.keys(recs[0] || {}), used = new Set<string>(), col: Record<string, string | undefined> = {};
  for (const [k, re] of Object.entries(COLS)) { const hit = keys.find((x) => !used.has(x) && re.test(x.trim())); if (hit) { used.add(hit); col[k] = hit; } }
  const posts: ImportedPost[] = []; let skipped = 0;
  for (const r of recs.slice(0, 5000)) {
    const g = (k: string) => (col[k] ? r[col[k]!] : undefined), raw = g('at'), at = typeof raw === 'number' ? (raw < 1e11 ? raw * 1000 : raw) : Date.parse(String(raw ?? '')), url = /^https?:\/\//.test(String(g('url') ?? '')) ? String(g('url')) : null, title = String(g('title') ?? '').trim(), creator = String(g('creator') ?? '').trim();
    const views = readNumber(g('views')), likes = readNumber(g('likes'));
    if (!creator || (!title && !url) || !Number.isFinite(at) || (views == null && likes == null)) { skipped++; continue; }
    posts.push({ creator: creator.slice(0, 200), platform: platformOf(g('platform'), url), title: (title || url!).slice(0, 500), url, at, views, likes, comments: readNumber(g('comments')), shares: readNumber(g('shares')), followers: readNumber(g('followers')), seconds: readLength(g('seconds')), usual: readNumber(g('usual')) || undefined });
  }
  return { posts, skipped: skipped + Math.max(0, recs.length - 5000), columns: Object.entries(col).filter(([, v]) => v).map(([k]) => k) };
}

/** places whose trends no free feed gives, so a person or an assistant brings them */
export const BROUGHT = ['tiktok', 'instagram', 'threads', 'x', 'facebook'] as const;
export type Brought = (typeof BROUGHT)[number];
export interface Sound { id: string; platform: Brought; region: Region; title: string; artist: string; url: string | null; /** new videos a day that use it */ usesPerDay: number | null; viewsPerHour: number | null; /** change in views an hour, in percent, and over how many days */ growth: number | null; overDays: number | null; original: boolean; note: string; refs: Ref[]; source: string; firstAt: number; lastAt: number }
/** one thing on each line, as copied from an app: “1. Sinulog 2027 | 1.2M | https://…” */
export function parseSeen(text: string): { title: string; views: number | null; url: string | null }[] {
  const out: { title: string; views: number | null; url: string | null }[] = [];
  for (const raw of text.split(/\r?\n/).slice(0, 200)) {
    const url = /https?:\/\/\S+/.exec(raw)?.[0] ?? null, parts = raw.replace(/https?:\/\/\S+/, '').split(/\s*[|\t]\s*/).map((x) => x.trim()).filter(Boolean), last = parts.length > 1 ? readNumber(parts[parts.length - 1].replace(/\s*(views|plays|posts)$/i, '')) : null;
    const title = (last == null ? parts : parts.slice(0, -1)).join(' ').replace(/^\d{1,3}[.)]\s+/, '').slice(0, 200).trim();
    if (title && !out.some((x) => x.title.toLowerCase() === title.toLowerCase())) out.push({ title, views: last, url });
  }
  return out;
}
/** “Title by Artist” or “Title - Artist” */
export const splitSound = (s: string): { title: string; artist: string } => { const m = /^(.+?)\s+(?:by|[-–—])\s+(.+)$/i.exec(s); return m ? { title: m[1], artist: m[2] } : { title: s, artist: '' }; };

// --- agents, alerts, reports --------------------------------------------------------------------
export const AGENT_JOBS = { ideas: 'Suggest ideas', trends: 'New and fast-growing subjects', creators: 'Creators’ breakout posts', gaps: 'Gaps in what’s covered', declines: 'Saved ideas going stale', report: 'Write the daily report', performance: 'Write a performance report' } as const;
export type AgentJob = keyof typeof AGENT_JOBS;
export interface Agent {
  id: string; name: string; channelId: string; jobs: AgentJob[];
  /** data: whenever something new has been read */
  every: 'data' | 'hours' | 'day' | 'week' | 'month' | 'manual'; hours: number; time: string; dow: number;
  minMultiple: number; minScore: number; localOnly: boolean; notify: boolean; /** write full briefs with the AI provider, inside the spending limits */ ai: boolean; on: boolean;
  lastAt: string | null; nextAt: string | null; lastResult: string | null;
}
export interface Alert { id: number; at: string; kind: 'trend' | 'outlier' | 'gap' | 'stale' | 'report' | 'source'; title: string; body: string; url: string; seen: boolean }
export interface ReportItem { title: string; why: string; score?: number | null; url?: string | null; ideaId?: string; topicId?: string }
export interface Report { id: string; channelId: string; kind: 'daily' | 'weekly' | 'monthly'; date: string; sections: { title: string; note?: string; items: ReportItem[] }[]; createdAt: string }
export const reportMarkdown = (r: Report, channel: string) => [`# ${channel}: ${r.kind} report, ${r.date}`, ...r.sections.map((s) => [`## ${s.title}`, s.note || '', ...s.items.map((i) => `- ${i.url ? `[${i.title.replace(/[[\]]/g, '')}](${i.url})` : `**${i.title}**`}${i.score != null ? ` (${i.score})` : ''}${i.why ? `: ${i.why}` : ''}`)].filter(Boolean).join('\n'))].join('\n\n');

export function briefMarkdown(i: Idea): string {
  const b = i.brief, list = (t: string, l: string[]) => (l.length ? `## ${t}\n${l.map((x) => `- ${x}`).join('\n')}` : ''), para = (t: string, s: string) => (s.trim() ? `## ${t}\n${s.trim()}` : '');
  return [
    [b.concept, `${FORMAT[b.format].name}${b.format === 'video' ? `, ${lengthName(b.seconds)}` : ''}, ${languageName(b.lang)}. ${b.publish}`.trim()].filter(Boolean).join('\n\n'), para('Why now', [b.why, i.score ? `Opportunity ${i.score.opportunity ?? '–'}, viral potential ${i.score.viral ?? '–'}, confidence ${i.score.confidence}. Estimates, not promises.` : ''].filter(Boolean).join('\n\n')),
    b.check.length ? `## Check first\n${b.check.map((x) => `- [ ] ${x}`).join('\n')}` : '', list('Titles', b.titles), list('Hooks', b.hooks), para('Opening picture', b.opening), para('Script', b.script), para('Voice-over', b.voiceover),
    b.scenes.length ? `## Storyboard\n| Time | Shot | Camera | Movement | Voice | On screen | Sound |\n| --- | --- | --- | --- | --- | --- | --- |\n${b.scenes.map((s) => `| ${[s.time, s.shot, s.camera, s.motion, s.voice, s.text, s.sound].map((x) => x.replace(/\|/g, '/').replace(/\n/g, ' ')).join(' | ')} |`).join('\n')}` : '',
    list('Thumbnails', b.thumbnails), list('Image prompts', b.imagePrompts), list('Video prompts', b.videoPrompts), list('Sound effects', b.sounds), para('Music', b.music), para('Caption', [b.caption, b.hashtags].filter(Boolean).join('\n\n')), list('Search keywords', b.keywords), list('Calls to action', b.cta), list('Next episodes', b.followUps),
    b.refs.length ? `## Sources\n${b.refs.map((r) => `- [${r.title.replace(/[[\]]/g, '')}](${r.url})`).join('\n')}` : '',
  ].filter(Boolean).join('\n\n');
}

// --- starting points for a channel -----------------------------------------------------------------
type Tpl = Pick<Channel, 'niche' | 'tone' | 'pillars' | 'keywords' | 'seconds' | 'format' | 'faceless'>;
const T = (niche: string, tone: string, pillars: string, keywords: string, seconds = 45, faceless = true, format: IdeaFormat = 'video'): Tpl => ({ niche, tone, pillars: pillars.split(', '), keywords: keywords.split(', '), seconds, format, faceless });
export const CHANNEL_TEMPLATES: Record<string, { name: string } & Tpl> = {
  education: { name: 'Educational', ...T('Clear explanations of everyday things', 'Warm and clear', 'How things work, Common mistakes, Quick lessons', 'science, school, how, history, health') },
  facts: { name: 'Facts and statistics', ...T('Numbers that explain a place or a people', 'Curious and exact', 'Rankings, Prices, Population, Then and now', 'price, population, census, inflation, statistics, province, budget, salary') },
  history: { name: 'History and geography', ...T('Stories behind places', 'Calm storyteller', 'Origins, Maps, Forgotten events', 'history, island, war, map, heritage, festival, province', 60) },
  gaming: { name: 'Gaming', ...T('Games, tips and stories', 'Playful and quick', 'Tips, Updates, Funny moments', 'roblox, minecraft, mobile legends, game, update, esports', 45) },
  animation: { name: 'Animation', ...T('Short animated stories', 'Playful', 'Short stories, Recurring characters, Explainers', 'animation, cartoon, anime, stickman, character') },
  comedy: { name: 'Comedy', ...T('Everyday life, exaggerated', 'Dry and affectionate', 'Family, School, Work, Traffic', 'funny, family, school, work, traffic, holiday', 30) },
  entertainment: { name: 'Entertainment', ...T('Film, music and the people in them', 'Lively', 'New releases, Behind the scenes, Rankings', 'movie, song, concert, series, actor, award') },
  story: { name: 'Storytelling', ...T('True stories, told simply', 'Quiet and suspenseful', 'Mysteries, Ordinary people, Folklore', 'story, mystery, legend, folklore, ghost, rescue', 60) },
  tech: { name: 'Technology', ...T('New tools, explained without hype', 'Practical', 'New tools, How to, Is it worth it', 'ai, app, phone, android, iphone, internet, scam') },
  lifestyle: { name: 'Lifestyle', ...T('Home, food and small routines', 'Friendly', 'Food, Home, Routines', 'recipe, food, travel, home, budget, fitness', 45, false) },
  business: { name: 'Business', ...T('Money and small business, in plain words', 'Direct', 'Small business, Costs, Lessons', 'business, price, tax, jobs, salary, startup', 60) },
  documentary: { name: 'Documentary', ...T('One subject, looked at properly', 'Serious and humane', 'People, Places, Investigations', 'history, environment, community, disaster, culture', 600) },
  news: { name: 'News and current events', ...T('What happened and why it matters', 'Neutral', 'Local news, Explainers, Follow-ups', 'news, council, weather, typhoon, election, road, police', 60) },
  faceless: { name: 'Faceless', ...T('Narrated videos without a presenter', 'Clear narrator', 'Explainers, Lists, Stories', 'facts, mystery, history, money, science') },
};
export const newChannel = (id: string, at: string, f: Partial<Channel> = {}): Channel => ({ id, name: '', about: '', audience: '', niche: '', template: '', languages: ['en'], country: 'PH', alsoFor: ['AU', 'world'], tone: '', look: '', palette: [], characters: '', pillars: [], keywords: [], avoid: [], perWeek: 7, seconds: 45, format: 'video', platform: 'youtube', faceless: true, perDay: 10, accounts: [], projectId: null, createdAt: at, updatedAt: at, ...f });
