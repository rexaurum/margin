// What the numbers say. Only ever computed from what the platforms reported;
// a number that isn't there stays null and is never filled in.

import { addDays, instantToLocal, WEEKDAYS } from './dates';
import { hashtagsIn, platformName, type Platform, type SocialAccount } from './social';

export const METRICS = ['views', 'reach', 'impressions', 'likes', 'comments', 'shares', 'saves'] as const;
export type Metric = (typeof METRICS)[number];
export type Metrics = Partial<Record<Metric, number | null>>;
/** one thing published on an account, whether or not Margin sent it */
export interface SocialItem { accountId: string; platform: Platform; remoteId: string; url: string | null; text: string; at: string; postId: string | null; metrics: Metrics; checkedAt: string }
export interface FollowerDay { accountId: string; date: string; followers: number }

export const engagement = (m: Metrics): number | null => {
  const parts = [m.likes, m.comments, m.shares, m.saves].filter((x): x is number => typeof x === 'number');
  return parts.length ? parts.reduce((a, b) => a + b, 0) : null;
};
/** how many people saw it, by the closest thing the platform reports */
export const audience = (m: Metrics): number | null => m.views ?? m.impressions ?? m.reach ?? null;
export const engagementRate = (m: Metrics): number | null => { const e = engagement(m), a = audience(m); return e != null && a ? e / a : null; };
const sum = (xs: (number | null | undefined)[]): number | null => { const k = xs.filter((x): x is number => typeof x === 'number'); return k.length ? k.reduce((a, b) => a + b, 0) : null; };

export interface Totals extends Record<Metric, number | null> { posts: number; engagement: number | null; rate: number | null }
export function totals(items: SocialItem[]): Totals {
  const t = Object.fromEntries(METRICS.map((k) => [k, sum(items.map((i) => i.metrics[k]))])) as Record<Metric, number | null>;
  const both = items.filter((i) => engagementRate(i.metrics) != null);
  const seen = sum(both.map((i) => audience(i.metrics)));
  return { ...t, posts: items.length, engagement: sum(items.map((i) => engagement(i.metrics))), rate: seen ? sum(both.map((i) => engagement(i.metrics)))! / seen : null };
}
export const inRange = (items: SocialItem[], from: string, to: string, tz: string) => items.filter((i) => { const d = instantToLocal(Date.parse(i.at), tz).date; return d >= from && d <= to; });

/** first and last count known in the range; null when there is only one */
export function growth(days: FollowerDay[], accountId: string, from: string, to: string): { now: number; change: number | null; since: string } | null {
  const l = days.filter((d) => d.accountId === accountId && d.date <= to).sort((a, b) => (a.date < b.date ? -1 : 1));
  if (!l.length) return null;
  const before = l.filter((d) => d.date <= from).pop(), first = before || l[0], last = l[l.length - 1];
  return { now: last.followers, change: first.date === last.date ? null : last.followers - first.followers, since: first.date };
}

/** each post against its own account's usual, so big and small accounts compare fairly */
export function lifts(items: SocialItem[]): Map<SocialItem, number> {
  const out = new Map<SocialItem, number>(), by = new Map<string, SocialItem[]>();
  for (const i of items) if (audience(i.metrics) != null) by.set(i.accountId, [...(by.get(i.accountId) || []), i]);
  for (const l of by.values()) {
    const v = l.map((i) => audience(i.metrics)!).sort((a, b) => a - b), mid = (v[(v.length - 1) >> 1] + v[v.length >> 1]) / 2;
    if (l.length >= 3) for (const i of l) out.set(i, Math.min(5, (audience(i.metrics)! + 1) / (mid + 1))); // one runaway hit can't decide everything
  }
  return out;
}

export const MIN_FOR_TIMES = 10;
export interface TimeIdea { dow: number; hour: number; /** 1.4 = 40% above usual */ lift: number; posts: number }
/** when posts did better than usual. Pulled towards "no difference" when there are few of them. */
export function bestTimes(items: SocialItem[], tz: string, top = 5): { ideas: TimeIdea[]; from: number } {
  const s = lifts(items);
  if (s.size < MIN_FOR_TIMES) return { ideas: [], from: s.size };
  const slots = new Map<string, number[]>();
  for (const [i, v] of s) {
    const l = instantToLocal(Date.parse(i.at), tz), k = `${new Date(l.date + 'T00:00:00Z').getUTCDay()}-${Math.floor(Number(l.time.slice(0, 2)) / 2) * 2}`;
    slots.set(k, [...(slots.get(k) || []), v]);
  }
  const mean = [...s.values()].reduce((a, b) => a + b, 0) / s.size;
  const ideas = [...slots].filter(([, v]) => v.length >= 3).map(([k, v]) => { const [dow, hour] = k.split('-').map(Number); return { dow, hour, lift: (v.reduce((a, b) => a + b, 0) + 3 * mean) / (v.length + 3) / mean, posts: v.length }; })
    .filter((x) => x.lift > 1.03).sort((a, b) => b.lift - a.lift || b.posts - a.posts).slice(0, top);
  return { ideas, from: s.size };
}
export const describeSlot = (t: Pick<TimeIdea, 'dow' | 'hour'>) => { const h = (n: number) => `${n % 12 || 12}${n % 24 >= 12 ? 'pm' : 'am'}`; return `${WEEKDAYS[t.dow]} ${h(t.hour)}–${h(t.hour + 2)}`; };

export interface TagIdea { tag: string; posts: number; lift: number }
/** hashtags on posts that did better than usual; at least two posts each */
export function bestTags(items: SocialItem[], top = 12): TagIdea[] {
  const s = lifts(items), by = new Map<string, { tag: string; v: number[] }>();
  for (const [i, v] of s) for (const tag of hashtagsIn(i.text)) { const k = tag.toLowerCase(), e = by.get(k) || { tag, v: [] }; e.v.push(v); by.set(k, e); }
  const mean = s.size ? [...s.values()].reduce((a, b) => a + b, 0) / s.size : 1;
  return [...by.values()].filter((e) => e.v.length >= 2).map((e) => ({ tag: e.tag, posts: e.v.length, lift: (e.v.reduce((a, b) => a + b, 0) + 2 * mean) / (e.v.length + 2) / mean })).sort((a, b) => b.lift - a.lift || b.posts - a.posts).slice(0, top);
}

/** the strongest posts: worth making more like, or reusing elsewhere */
export const topItems = (items: SocialItem[], n = 5) => { const s = lifts(items); return [...items].filter((i) => audience(i.metrics) != null || engagement(i.metrics) != null).sort((a, b) => (audience(b.metrics) ?? -1) - (audience(a.metrics) ?? -1) || (engagement(b.metrics) ?? 0) - (engagement(a.metrics) ?? 0)).slice(0, n).map((item) => ({ item, lift: s.get(item) ?? null })); };

/** plain suggestions, each with the evidence it rests on */
export function contentIdeas(items: SocialItem[], accounts: Pick<SocialAccount, 'id' | 'name' | 'platform'>[], today: string, tz: string): { text: string; why: string; item?: SocialItem }[] {
  const out: { text: string; why: string; item?: SocialItem }[] = [];
  const s = lifts(items), key = (i: SocialItem) => i.text.trim().slice(0, 40), best = [...s].sort((a, b) => b[1] - a[1]).filter(([i, v], n, l) => v >= 1.5 && l.findIndex(([x]) => key(x) === key(i)) === n).slice(0, 2);
  for (const [item, v] of best) {
    const where = new Set(items.filter((i) => key(i) && key(i) === key(item)).map((i) => i.accountId));
    const missing = accounts.filter((a) => !where.has(a.id) && a.id !== item.accountId);
    out.push({ item, text: missing.length ? `Bring “${item.text.trim().split('\n')[0].slice(0, 60) || 'this post'}” to ${missing.slice(0, 2).map((a) => `${a.name} on ${platformName(a.platform)}`).join(' and ')}` : `Make a follow-up to “${item.text.trim().split('\n')[0].slice(0, 60) || 'this post'}”`, why: `${v.toFixed(1)}× the usual views on that account` });
  }
  const t = bestTimes(items, tz, 1).ideas[0];
  if (t) out.push({ text: `Try your next post on ${describeSlot(t)}`, why: `${Math.round((t.lift - 1) * 100)}% above usual across ${t.posts} posts` });
  for (const a of accounts) {
    const mine = items.filter((i) => i.accountId === a.id).map((i) => instantToLocal(Date.parse(i.at), tz).date).sort();
    if (mine.length >= 3 && mine[mine.length - 1] < addDays(today, -7)) { out.push({ text: `${a.name} on ${platformName(a.platform)} has been quiet`, why: `last post ${mine[mine.length - 1]}` }); break; }
  }
  return out;
}

const cell = (v: unknown) => { let s = v == null ? '' : String(v); if (/^[=+\-@\t\r]/.test(s) && typeof v !== 'number') s = `'${s}`; return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
export function itemsCsv(items: SocialItem[], accounts: Pick<SocialAccount, 'id' | 'name'>[], tz: string): string {
  const rows = items.map((i) => { const l = instantToLocal(Date.parse(i.at), tz); return [l.date, l.time, i.platform, accounts.find((a) => a.id === i.accountId)?.name ?? '', i.text, i.url, ...METRICS.map((m) => i.metrics[m]), engagement(i.metrics), i.postId ? 'yes' : 'no', i.checkedAt]; });
  return [['date', 'time', 'platform', 'account', 'text', 'link', ...METRICS, 'engagement', 'sent from Margin', 'numbers read at'], ...rows].map((r) => r.map(cell).join(',')).join('\r\n');
}
