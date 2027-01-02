// The places Content Intelligence reads, and how each one's answer becomes plain
// figures. All are public feeds offered for reading; nothing is scraped.

import { fold, type Ref, type SourceKind } from '@margin/shared';
import { FetchProblem, readPublic } from '../public-fetch';

export type Read = (url: string) => Promise<string>;
export const createRead = (publicUrl?: string): Read => (url) => readPublic(url, { agent: `Margin/0.1 (self-hosted; ${publicUrl || 'https://github.com/rexaurum/margin'})`, accept: 'application/json, application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9, */*;q=0.5', maxBytes: 3 * 1024 * 1024 });

export interface Found { title: string; value: number | null; url: string | null; refs: Ref[]; category?: string | null; startedAt?: number }
export interface Headline { title: string; url: string; at: number }
export interface SourceSpec { kind: SourceKind; name: string; region: string; url: string; minutes: number }

const https = (u: unknown): string | null => (/^https?:\/\//.test(String(u ?? '')) ? String(u).slice(0, 1000) : null);
const ENT: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: '’', nbsp: ' ' };
const plain = (s: string) => s.replace(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/, '$1').replace(/<[^<>]*>/g, ' ').replace(/&(?:#(\d+)|#x([\da-f]+)|(\w+));/gi, (m, d, x, n) => { const c = d ? Number(d) : x ? parseInt(x, 16) : 0; return n ? ENT[n.toLowerCase()] ?? m : c > 0 && c < 0x110000 ? String.fromCodePoint(c) : ''; }).replace(/\s+/g, ' ').trim();
/** the text of the first <tag> in a piece of XML. Plain searching, so a hostile feed can't make it crawl. */
function tag(x: string, name: string): string {
  const low = name.toLowerCase(), open = `<${low}`, l = lower(x);
  for (let i = l.indexOf(open); i >= 0; i = l.indexOf(open, i + 1)) {
    const after = l[i + open.length], from = l.indexOf('>', i);
    if (from < 0) return '';
    if (after !== '>' && after !== ' ' && after !== '\n' && after !== '\t') continue;
    if (l[from - 1] === '/') return '';
    const end = l.indexOf(`</${low}>`, from);
    return end < 0 ? '' : plain(x.slice(from + 1, Math.min(end, from + 4000)));
  }
  return '';
}
let last: [string, string] = ['', ''];
const lower = (x: string) => (last[0] === x ? last[1] : (last = [x, x.replace(/[A-Z]+/g, (c) => c.toLowerCase())])[1]); // keeps every position, unlike toLowerCase()
/** each <item> or <entry>, found without backtracking over the whole file */
function pieces(xml: string, name: string, max = 200): string[] {
  const out: string[] = [], open = `<${name}`, close = `</${name}>`;
  for (let i = xml.indexOf(open); i >= 0 && out.length < max; ) { const end = xml.indexOf(close, i); if (end < 0) break; if (/[\s>]/.test(xml[i + open.length] || '')) out.push(xml.slice(i, Math.min(end, i + 60_000))); i = xml.indexOf(open, end); }
  return out;
}
const json = (s: string) => { try { return JSON.parse(s); } catch { throw new FetchProblem('other', 'The answer couldn’t be read.'); } };
const RUDE = /\b(porn\w*|xxx|xnxx|xvideos|onlyfans|hentai|bokep|jav|sex tape|sex video|scandal video|nude\w*)\b/i;

export function readGoogle(xml: string): Found[] {
  if (!/<rss/i.test(xml)) throw new FetchProblem('other', 'The answer wasn’t a feed.');
  return pieces(xml, 'item').map((x) => ({
    title: tag(x, 'title'), value: Number(tag(x, 'ht:approx_traffic').replace(/\D/g, '')) || null, url: null, startedAt: Date.parse(tag(x, 'pubDate')) || undefined,
    refs: pieces(x, 'ht:news_item', 6).map((n) => ({ title: tag(n, 'ht:news_item_title'), url: https(tag(n, 'ht:news_item_url')) || '', source: tag(n, 'ht:news_item_source') })).filter((r) => r.title && r.url),
  })).filter((f) => f.title && !RUDE.test([f.title, ...f.refs.map((r) => r.title)].join(' ')));
}
const SKIP = /^(main_page|wikipedia:|wikipedia$|special:|portal:|file:|help:|talk:|user:|template:|category:|unang_pahina|unang_panid|natatangi:|espesyal:|deaths_in_|-$|\.|index\.html|undefined)/i;
export function readWikipedia(s: string): Found[] {
  const a = json(s).items?.[0]?.articles;
  if (!Array.isArray(a)) throw new FetchProblem('other', 'No list for that day yet.');
  return a.filter((x: any) => /^(en|tl|ceb)\.wikipedia$/.test(x.project) && !SKIP.test(x.article) && !RUDE.test(String(x.article).replace(/_/g, ' '))).slice(0, 60)
    .map((x: any) => ({ title: String(x.article).replace(/_/g, ' '), value: Number(x.views_ceil) || null, url: `https://${x.project}.org/wiki/${encodeURIComponent(x.article)}`, refs: [] }));
}
export function readMastodon(s: string, now: number): Found[] {
  const l = json(s);
  if (!Array.isArray(l)) throw new FetchProblem('other', 'The answer couldn’t be read.');
  const part = (now % 86400_000) / 86400_000; // today isn't over, so count the rest of yesterday
  return l.map((t: any) => ({ title: String(t.name || '').replace(/([a-z])([A-Z])/g, '$1 $2'), value: Math.round(Number(t.history?.[0]?.uses || 0) + Number(t.history?.[1]?.uses || 0) * (1 - part)), url: https(t.url), refs: [] })).filter((f) => f.title && !RUDE.test(f.title));
}
export function readBluesky(s: string): Found[] {
  const l = json(s).trends;
  if (!Array.isArray(l)) throw new FetchProblem('other', 'The answer couldn’t be read.');
  return l.map((t: any) => ({ title: String(t.displayName || t.topic || ''), value: Number(t.postCount) || null, url: t.link ? `https://bsky.app${t.link}` : null, refs: [], category: t.category || null, startedAt: Date.parse(t.startedAt) || undefined })).filter((f) => f.title && !RUDE.test(f.title));
}
export function readHackerNews(s: string): Found[] {
  const l = json(s).hits;
  if (!Array.isArray(l)) throw new FetchProblem('other', 'The answer couldn’t be read.');
  return l.map((h: any) => ({ title: String(h.title || ''), value: Number(h.points) || null, url: `https://news.ycombinator.com/item?id=${h.objectID}`, refs: https(h.url) ? [{ title: String(h.title), url: https(h.url)!, source: new URL(h.url).hostname.replace(/^www\./, '') }] : [], category: 'technology', startedAt: Number(h.created_at_i) * 1000 || undefined })).filter((f) => f.title);
}
export function readFeed(xml: string, now: number): Headline[] {
  if (!/<(rss|feed|rdf:RDF)[\s>]/i.test(xml)) throw new FetchProblem('other', 'That address isn’t an RSS or Atom feed.');
  const items = pieces(xml, 'item'), list = items.length ? items : pieces(xml, 'entry'), seen = new Set<string>();
  return list.map((x) => ({ title: tag(x, 'title').slice(0, 300), url: https(tag(x, 'link')) || https(plain(/<link\s[^>]{0,500}?href="([^"]{1,1000})"/i.exec(x)?.[1] || '')) || '', at: Date.parse(tag(x, 'pubDate') || tag(x, 'published') || tag(x, 'updated') || tag(x, 'dc:date')) || now }))
    .filter((h) => h.title && h.url && h.at <= now + 3600_000 && !seen.has(h.url) && !!seen.add(h.url));
}

const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);
/** Wikipedia's country lists are published a day or two late, so the address moves with the date */
export const addressOf = (s: { kind: SourceKind; region: string; url: string }, now: number) => (s.kind === 'wikipedia' ? `https://wikimedia.org/api/rest_v1/metrics/pageviews/top-per-country/${s.region}/all-access/${day(now - 2 * 86400_000).replace(/-/g, '/')}` : s.url);
export const isNews = (k: SourceKind) => k === 'news';
export function parseSource(kind: SourceKind, body: string, now: number): Found[] {
  return kind === 'google' ? readGoogle(body) : kind === 'wikipedia' ? readWikipedia(body) : kind === 'mastodon' ? readMastodon(body, now) : kind === 'bluesky' ? readBluesky(body) : kind === 'hackernews' ? readHackerNews(body) : [];
}

const NEWS: [string, string, string][] = [
  ['Rappler', 'PH', 'https://www.rappler.com/feed/'], ['GMA News', 'PH', 'https://data.gmanetwork.com/gno/rss/news/feed.xml'], ['Philstar', 'PH', 'https://www.philstar.com/rss/headlines'], ['Inquirer', 'PH', 'https://www.inquirer.net/fullfeed'],
  ['ABC News', 'AU', 'https://www.abc.net.au/news/feed/2942460/rss.xml'], ['SBS News', 'AU', 'https://www.sbs.com.au/news/feed'], ['Guardian Australia', 'AU', 'https://www.theguardian.com/australia-news/rss'], ['BBC World', 'world', 'https://feeds.bbci.co.uk/news/world/rss.xml'],
];
export const googleFor = (region: string): SourceSpec => ({ kind: 'google', name: 'Google Trends', region, url: `https://trends.google.com/trending/rss?geo=${region}`, minutes: 60 });
export const wikipediaFor = (region: string): SourceSpec => ({ kind: 'wikipedia', name: 'Wikipedia', region, url: `https://wikimedia.org/${region}`, minutes: 720 });
export const defaults = (regions: string[]): SourceSpec[] => [
  ...regions.filter((r) => r !== 'world').flatMap((r) => [googleFor(r), wikipediaFor(r)]),
  { kind: 'bluesky', name: 'Bluesky', region: 'world', url: 'https://public.api.bsky.app/xrpc/app.bsky.unspecced.getTrends?limit=25', minutes: 120 },
  { kind: 'mastodon', name: 'Mastodon', region: 'world', url: 'https://mastodon.social/api/v1/trends/tags?limit=20', minutes: 180 },
  { kind: 'hackernews', name: 'Hacker News', region: 'world', url: 'https://hn.algolia.com/api/v1/search?tags=front_page&hitsPerPage=40', minutes: 180 },
  ...NEWS.filter(([, r]) => r === 'world' || regions.includes(r)).map(([name, region, url]): SourceSpec => ({ kind: 'news', name, region, url, minutes: 60 })),
];

// --- how interest in one subject moved over a year: Wikipedia's daily readers -------------------
export interface Article { project: string; title: string; url: string; langs: string[] }
export async function findArticle(read: Read, term: string, lang = 'en'): Promise<Article | null> {
  const pages = json(await read(`https://${lang}.wikipedia.org/w/api.php?action=query&format=json&formatversion=2&redirects=1&generator=search&gsrlimit=3&gsrsearch=${encodeURIComponent(term)}&prop=langlinks&lllimit=500`)).query?.pages as any[] | undefined;
  const want = fold(term), close = (t: string) => { const f = fold(t); return f === want || f.startsWith(want + ' ') || want.startsWith(f + ' ') || want.split(' ').every((w) => f.split(' ').includes(w)); };
  const p = (pages || []).sort((a, b) => a.index - b.index).find((x) => close(x.title) && !/disambiguation/i.test(x.title));
  return p ? { project: `${lang}.wikipedia`, title: p.title, url: `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(p.title.replace(/ /g, '_'))}`, langs: [lang, ...((p.langlinks || []) as any[]).map((l) => String(l.lang))] } : null;
}
export async function readHistory(read: Read, a: Pick<Article, 'project' | 'title'>, now: number): Promise<{ date: string; value: number }[]> {
  const from = day(now - 420 * 86400_000), to = day(now - 86400_000), compact = (d: string) => d.replace(/-/g, '') + '00';
  const items = json(await read(`https://wikimedia.org/api/rest_v1/metrics/pageviews/per-article/${a.project}/all-access/user/${encodeURIComponent(a.title.replace(/ /g, '_'))}/daily/${compact(from)}/${compact(to)}`)).items as any[] | undefined;
  const got = new Map((items || []).map((i) => [`${i.timestamp.slice(0, 4)}-${i.timestamp.slice(4, 6)}-${i.timestamp.slice(6, 8)}`, Number(i.views) || 0])), days = [...got.keys()].sort();
  if (!days.length) return [];
  const out: { date: string; value: number }[] = []; // a day without readers is left out of the answer; it was zero
  for (let t = Date.parse(days[0]); t <= Date.parse(days[days.length - 1]); t += 86400_000) out.push({ date: day(t), value: got.get(day(t)) ?? 0 });
  return out;
}
