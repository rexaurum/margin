// Content Intelligence on the server: reads public sources in the background,
// keeps what it saw, and turns it into scored subjects, ideas, alerts and
// reports. It never posts anything. Each account's research is its own.

import crypto from 'node:crypto';
import { BROUGHT, MIN_USUAL, parseSeen, splitSound, type Brought, type Sound, addDays, AGENT_JOBS, bestTimes, briefGaps, briefMarkdown, buildBrief, calibration, CHANNEL_TEMPLATES, compactNum, creatorStats, describeSlot, dow, emptySocial, engagement, audience, findGaps, forecast, IDEA_STAGES, instantToLocal, isValidDate, learn, lengthName, lifts, localToInstant, markdownToBlocks, mentions, movement, newChannel, newOp, outliers, parseImport, patternOf, PATTERN, platformName, PLATFORMS, regionName, REGIONS, relevance, sameSubject, inRegion, isGrave, isGeneric, describeMove, MONTHS, reportMarkdown, REPURPOSE, repurpose, scoreTopic, SOURCE, topicKey, topItems, TREND_STAGE, uid as makeId, wordsOf, FORMAT,
  type Agent, type AgentJob, type Alert, type Around, type Channel, type CreatorPost, type DayValue, type Forecast, type Gap, type Idea, type IdeaScore, type IdeaStage, type ImportedPost, type Platform, type Reading, type Report, type ReportItem, type RepurposeKind, type SocialItem, type SourceKind, type Topic, type TopicScores } from '@margin/shared';
import { Router, type Request, type RequestHandler, type Response } from 'express';
import { z } from 'zod';
import { rateLimit } from '../auth';
import { applyWithRules, getRecord, type DB } from '../db';
import type { Accounts, Log } from '../social/accounts';
import { Refuse, type Engine } from '../social/engine';
import { SocialError, type Http } from '../social/http';
import type { Stats } from '../social/stats';
import type { Vault } from '../social/vault';
import { FetchProblem, safeUrl } from '../public-fetch';
import { briefAsk, channelFacts, createAi, mergeBrief, RULES, type Limits } from './ai';
import { createLookup, readHandle, WATCHABLE, type SeenPost } from './creators';
import { addressOf, defaults, findArticle, googleFor, isNews, parseSource, readFeed, readHistory, wikipediaFor, type Found, type Read, type SourceSpec } from './read';

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
interface SourceRow { id: string; user_id: string; kind: SourceKind; name: string; region: string; url: string; minutes: number; active: number; own: number; next_at: number; ok_at: number | null; fails: number; error: string | null; found: number | null }
interface TopicRow { id: string; user_id: string; key: string; region: string; title: string; data: string; first_at: number; last_at: number; returned: number }
interface CreatorRow { id: string; user_id: string; platform: Platform; remote_id: string; name: string; handle: string; photo: string | null; url: string | null; followers: number | null; via: 'api' | 'import' | 'found'; channels: string; note: string; next_at: number; ok_at: number | null; fails: number; error: string | null; created_at: string }
interface HistoryRow { key: string; term: string; project: string | null; title: string | null; langs: string; days: string; read_at: number; error: string | null }
export interface IntelPrefs { regions: string[]; keepDays: number; notify: boolean }
type Scored = { topic: Topic; scores: TopicScores };
/** a year of daily counts in about 2 KB: the first date, then the numbers */
const pack = (d: DayValue[]) => (d.length ? JSON.stringify([d[0].date, ...d.map((x) => x.value)]) : '[]');
const unpack = (s: string): DayValue[] => { const [from, ...v] = JSON.parse(s) as [string, ...number[]]; return from ? v.map((value, i) => ({ date: addDays(from, i), value })) : []; };

const S = z.string(), Str = (n: number) => S.trim().max(n), Id = S.regex(/^[\w-]{8,60}$/), Words = (n: number) => z.array(Str(80)).max(n).transform((l) => [...new Set(l.filter(Boolean))]), Day = S.refine(isValidDate), PlatformZ = z.enum(PLATFORMS as unknown as [Platform, ...Platform[]]), Region = S.regex(/^([A-Z]{2}|world)$/);
const ChannelZ = z.object({
  name: S.trim().min(1).max(80), about: Str(1000), audience: Str(300), niche: Str(300), template: Str(30), languages: z.array(S.regex(/^[a-z-]{2,20}$/i)).min(1).max(6), country: Region, alsoFor: z.array(Region).max(12), tone: Str(200), look: Str(1000), palette: Words(8), characters: Str(1000), pillars: Words(20), keywords: Words(60), avoid: Words(40),
  perWeek: z.number().int().min(0).max(70), seconds: z.number().int().min(5).max(7200), format: z.enum(['video', 'image', 'carousel', 'text']), platform: PlatformZ, faceless: z.boolean(), perDay: z.number().int().min(0).max(30), accounts: z.array(S.max(100)).max(60), projectId: S.max(100).nullable(),
});
const AgentZ = z.object({ name: S.trim().min(1).max(80), channelId: Id, jobs: z.array(z.enum(Object.keys(AGENT_JOBS) as [AgentJob, ...AgentJob[]])).min(1), every: z.enum(['data', 'hours', 'day', 'week', 'month', 'manual']), hours: z.number().int().min(1).max(168), time: S.regex(/^([01]\d|2[0-3]):[0-5]\d$/), dow: z.number().int().min(0).max(6), minMultiple: z.number().min(1.5).max(1000), minScore: z.number().int().min(0).max(100), localOnly: z.boolean(), notify: z.boolean(), ai: z.boolean(), on: z.boolean() });
const IdeaZ = z.object({ title: S.trim().min(1).max(300), stage: z.enum(IDEA_STAGES), channelId: Id, notes: S.max(20_000), starred: z.boolean(), collection: Str(60), due: Day.nullable(), publishOn: Day.nullable(), brief: z.record(z.unknown()) }).partial();

export interface IntelDeps { db: DB; accounts: Accounts; vault: Vault; http: Http; stats: Stats; engine: Engine; now: () => number; log: Log; notify: (uid: string, n: { title: string; body: string; tag: string; url: string }) => void; read: Read; isOwner: (uid: string) => boolean }
export type Intel = ReturnType<typeof createIntel>;

export function createIntel(d: IntelDeps) {
  const { db, now } = d, iso = () => new Date(now()).toISOString(), ai = createAi(d), lookup = createLookup(d.accounts);
  const tzOf = (u: string) => (db.prepare('SELECT tz FROM users WHERE id=?').get(u) as { tz: string }).tz, todayOf = (u: string) => instantToLocal(now(), tzOf(u)).date;
  const prefs = (u: string): IntelPrefs => ({ regions: ['PH', 'AU', 'US'], keepDays: 45, notify: true, ...JSON.parse((db.prepare('SELECT data FROM intel_prefs WHERE user_id=?').get(u) as { data: string } | undefined)?.data || '{}') });
  const spendYt = (u: string) => (units: number) => { ai.note(u, 'youtube', { units }); };
  /** figures from YouTube's API are shown as YouTube gives them, unless YouTube has approved more */
  const raw = (c: Pick<CreatorRow, 'platform' | 'via'>) => c.platform === 'youtube' && c.via === 'api' && !ai.limits().ytDerived;
  const ownItems = (u: string, days = 400): SocialItem[] => d.stats.data(u, days).items.filter((i) => i.platform !== 'youtube' || ai.limits().ytDerived);
  let version = 0; // anything that changes what subjects look like

  // --- channels ------------------------------------------------------------------------
  const channels = (u: string): Channel[] => (db.prepare('SELECT id, data, created_at, updated_at FROM intel_channels WHERE user_id=? ORDER BY created_at, rowid').all(u) as any[]).map((r) => ({ ...newChannel(r.id, r.created_at), ...JSON.parse(r.data), id: r.id, createdAt: r.created_at, updatedAt: r.updated_at }));
  const channel = (u: string, id: string): Channel => { const c = channels(u).find((x) => x.id === id); if (!c) throw new Refuse(404, 'That channel isn’t here any more.'); return c; };
  function saveChannel(u: string, id: string, f: z.infer<typeof ChannelZ>) {
    const at = iso(), fresh = !channels(u).length, old = db.prepare('SELECT user_id FROM intel_channels WHERE id=?').get(id) as { user_id: string } | undefined, mine = new Set(d.accounts.rows(u).map((a) => a.id));
    if (old && old.user_id !== u) throw new Refuse(404, 'Not found');
    if (!old && channels(u).length >= 20) throw new Refuse(400, 'You can have up to 20 channels here.');
    db.prepare('INSERT INTO intel_channels VALUES (?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data, updated_at=excluded.updated_at').run(id, u, JSON.stringify({ ...f, accounts: f.accounts.filter((a) => mine.has(a)) }), at, at);
    if (fresh) { ensureSources(u); setTimeout(() => drain(40).catch(failed), 50).unref(); }
    if (!old) saveAgent(u, crypto.randomUUID(), { name: 'Daily report', channelId: id, jobs: ['ideas', 'report'], every: 'day', hours: 24, time: '05:47', dow: 1, minMultiple: 5, minScore: 60, localOnly: false, notify: true, ai: false, on: true }), saveAgent(u, crypto.randomUUID(), { name: 'Watch for openings', channelId: id, jobs: ['trends', 'creators', 'gaps', 'declines'], every: 'data', hours: 6, time: '08:00', dow: 1, minMultiple: 10, minScore: 70, localOnly: false, notify: true, ai: false, on: true });
    version++;
    return channel(u, id);
  }

  // --- sources ------------------------------------------------------------------------
  function addSource(u: string, s: SourceSpec, own: boolean) { db.prepare('INSERT INTO intel_sources (id,user_id,kind,name,region,url,minutes,own) VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(user_id,url) DO UPDATE SET active=1, name=excluded.name').run(crypto.randomUUID(), u, s.kind, s.name.slice(0, 80), s.region, s.url, s.minutes, Number(own)); }
  const ensureSources = (u: string) => { if (!db.prepare('SELECT 1 FROM intel_sources WHERE user_id=?').get(u)) for (const s of defaults(prefs(u).regions)) addSource(u, s, false); };
  const sources = (u: string) => (db.prepare('SELECT * FROM intel_sources WHERE user_id=? ORDER BY own, kind, region, name').all(u) as SourceRow[]).map((s) => ({ id: s.id, kind: s.kind, name: s.name, region: s.region, url: s.kind === 'wikipedia' ? 'https://wikimedia.org' : s.url, minutes: s.minutes, on: !!s.active, own: !!s.own, okAt: s.ok_at ? new Date(s.ok_at).toISOString() : null, nextAt: new Date(s.next_at).toISOString(), fails: s.fails, error: s.error, found: s.found }));
  const backoff = (fails: number, base: number) => Math.min(DAY, Math.max(base, 10 * MIN) * 2 ** Math.min(6, fails - 1)) + Math.floor(Math.random() * MIN);

  async function readSource(s: SourceRow) {
    const at = now();
    db.prepare('UPDATE intel_sources SET next_at=? WHERE id=?').run(at + 15 * MIN, s.id); // if this stops halfway, try again then
    try {
      const body = await d.read(addressOf(s, at)), n = isNews(s.kind) ? headlines(s, readFeed(body, at), at) : ingest(s.user_id, s.kind, s.region, parseSource(s.kind, body, at), at);
      if (s.fails >= 3) d.log(s.user_id, 'info', `${s.name} (${regionName(s.region)}) is answering again.`);
      db.prepare('UPDATE intel_sources SET ok_at=?, next_at=?, fails=0, error=NULL, found=? WHERE id=?').run(at, at + s.minutes * MIN, n, s.id);
      version++; fresh.add(s.user_id);
    } catch (e) {
      const fails = s.fails + 1, text = e instanceof FetchProblem ? e.message : 'The answer couldn’t be read.';
      if (!(e instanceof FetchProblem)) console.error('[margin] research source failed', (e as Error).message);
      db.prepare('UPDATE intel_sources SET fails=?, error=?, next_at=? WHERE id=?').run(fails, text.slice(0, 200), at + Math.max(e instanceof FetchProblem && e.retryMs || 0, backoff(fails, Math.min(s.minutes, 60) * MIN / 2)), s.id);
      if (fails === 5) alert(s.user_id, { kind: 'source', key: `source:${s.id}:${Math.floor(at / (7 * DAY))}`, title: `${s.name} has stopped answering`, body: `${text} Margin keeps trying, less often. Your other sources carry on.`, url: '/studio/research/setup' }, false);
    }
  }
  function ingest(u: string, kind: SourceKind, region: string, list: Found[], at: number): number {
    const get = db.prepare('SELECT * FROM intel_topics WHERE user_id=? AND region=? AND key=?'), put = db.prepare('INSERT INTO intel_topics VALUES (?,?,?,?,?,?,?,?,0)'), set = db.prepare('UPDATE intel_topics SET data=?, first_at=?, last_at=?, returned=? WHERE id=?'), lastPoint = db.prepare('SELECT at, value FROM intel_points WHERE topic_id=? AND source=? ORDER BY at DESC LIMIT 1'), point = db.prepare('INSERT OR REPLACE INTO intel_points VALUES (?,?,?,?)');
    db.transaction(() => {
      for (const f of list) {
        const key = topicKey(f.title);
        if (!key) continue;
        let t = get.get(u, region, key) as TopicRow | undefined;
        const old = t ? JSON.parse(t.data) : { seen: [], refs: [], category: null }, seen = [{ source: kind, value: f.value, url: f.url, at }, ...old.seen.filter((x: any) => x.source !== kind)], refs = [...f.refs, ...old.refs.filter((r: any) => !f.refs.some((x) => x.url === r.url))].slice(0, 4).map((r) => ({ ...r, title: r.title.slice(0, 200) })), data = JSON.stringify({ seen, refs, category: f.category ?? old.category });
        if (!t) { t = { id: crypto.randomUUID(), user_id: u, key, region, title: f.title.slice(0, 200), data, first_at: Math.min(at, Math.max(at - 3 * DAY, f.startedAt ?? at)), last_at: at, returned: 0 }; put.run(t.id, u, key, region, t.title, data, t.first_at, at); }
        else { const back = at - t.last_at > 5 * DAY; set.run(data, back ? at : t.first_at, at, Number(back || (t.returned && at - t.first_at < 7 * DAY)), t.id); }
        if (f.value == null) continue;
        const p = lastPoint.get(t.id, kind) as { at: number; value: number } | undefined;
        if (!p || at - p.at > 2.5 * HOUR || (p.value !== f.value && at - p.at > 20 * MIN)) point.run(t.id, kind, at, f.value);
      }
    })();
    return list.length;
  }
  function headlines(s: SourceRow, list: { title: string; url: string; at: number }[], at: number): number {
    const put = db.prepare('INSERT OR IGNORE INTO intel_headlines VALUES (?,?,?,?,?)');
    db.transaction(() => { for (const h of list) if (at - h.at < 5 * DAY) put.run(s.id, s.user_id, h.url, h.title, h.at); })();
    // headlines that touch a channel's subjects become subjects themselves
    const mine = channels(s.user_id), day = (db.prepare('SELECT title, url, at FROM intel_headlines WHERE source_id=? AND at>? ORDER BY at DESC LIMIT 60').all(s.id, at - DAY) as { title: string; url: string; at: number }[]), all = recentHeadlines(s.user_id, at - 3 * DAY);
    const hit = day.filter((h) => { const w = wordsOf(h.title); return mine.some((c) => [...c.keywords, ...c.pillars].some((k) => mentions(w, k))); });
    ingest(s.user_id, 'news', s.region, hit.map((h) => { const w = wordsOf(h.title), same = all.filter((x) => x.words.filter((y) => w.includes(y)).length >= Math.min(3, w.length)); return { title: h.title, value: Math.max(1, same.length), url: h.url, startedAt: h.at, refs: [{ title: h.title, url: h.url, source: s.name }, ...same.filter((x) => x.url !== h.url).slice(0, 4).map((x) => ({ title: x.title, url: x.url, source: x.source }))] }; }), at);
    return list.length;
  }
  const recentHeadlines = (u: string, since: number) => (db.prepare('SELECT h.title, h.url, h.at, s.name AS source FROM intel_headlines h JOIN intel_sources s ON s.id=h.source_id WHERE h.user_id=? AND h.at>? ORDER BY h.at DESC LIMIT 2500').all(u, since) as { title: string; url: string; at: number; source: string }[]).map((h) => ({ ...h, words: wordsOf(h.title) }));

  // --- subjects, with everything known around them ------------------------------------------
  const history = (u: string) => new Map((db.prepare('SELECT * FROM intel_history WHERE user_id=?').all(u) as HistoryRow[]).map((h) => [h.key, h]));
  const outlook = new Map<string, { at: number; f: Forecast | null }>();
  const forecastOf = (u: string, h: HistoryRow | undefined): Forecast | null => { if (!h || h.days === '[]') return null; const k = `${u}|${h.key}`, c = outlook.get(k); if (c?.at === h.read_at) return c.f; const f = forecast(unpack(h.days)); if (outlook.size > 400) outlook.clear(); outlook.set(k, { at: h.read_at, f }); return f; };
  let shared: { k: string; list: Topic[] } | null = null; // every channel scores the same subjects, so read them once
  const topics = (u: string, days = 5): Topic[] => { const k = `${u}|${days}|${version}|${Math.floor(now() / (5 * MIN))}`; if (days > 30) return readTopics(u, days); if (shared?.k !== k) shared = { k, list: readTopics(u, days) }; return shared.list; };
  function readTopics(u: string, days: number): Topic[] {
    const rows = db.prepare('SELECT * FROM intel_topics WHERE user_id=? AND last_at>? ORDER BY last_at DESC LIMIT 600').all(u, now() - days * DAY) as TopicRow[], pts = new Map<string, Reading[]>(), known = history(u), ok = new Map<string, number>();
    for (const s of db.prepare('SELECT kind, region, MAX(ok_at) AS at FROM intel_sources WHERE user_id=? AND ok_at IS NOT NULL GROUP BY kind, region').all(u) as { kind: string; region: string; at: number }[]) ok.set(`${s.kind}|${s.region}`, s.at);
    for (const p of db.prepare('SELECT p.* FROM intel_points p JOIN intel_topics t ON t.id=p.topic_id WHERE t.user_id=? AND t.last_at>? AND p.at>? ORDER BY p.at').all(u, now() - days * DAY, now() - 7 * DAY) as { topic_id: string; source: SourceKind; at: number; value: number }[]) { const l = pts.get(p.topic_id); if (l) l.push(p); else pts.set(p.topic_id, [p]); }
    return rows.map((r) => { const x = JSON.parse(r.data), h = known.get(r.key); return { id: r.id, key: r.key, title: r.title, region: r.region, firstAt: r.first_at, lastAt: r.last_at, returned: !!r.returned, seen: x.seen, refs: x.refs, category: x.category, readings: (pts.get(r.id) || []).map((p) => ({ at: p.at, value: p.value, source: p.source })), langs: h?.project ? JSON.parse(h.langs) : null, checkedAt: Math.max(r.last_at, ...x.seen.map((s: any) => ok.get(`${s.source}|${r.region}`) ?? 0)) }; });
  }
  const cache = new Map<string, { v: number; at: number; list: Scored[] }>();
  function scored(u: string, c: Channel | null): Scored[] {
    const key = `${u}|${c?.id || ''}|${c?.updatedAt || ''}`, hit = cache.get(key);
    if (hit && hit.v === version && now() - hit.at < 5 * MIN) return hit.list;
    const list = topics(u), heads = recentHeadlines(u, now() - 3 * DAY), news = !!db.prepare(`SELECT 1 FROM intel_sources WHERE user_id=? AND kind='news' AND active=1 AND ok_at IS NOT NULL`).get(u), index = new Map<string, Set<number>>(), known = history(u), where = new Map<string, Set<string>>();
    heads.forEach((h, i) => { for (const w of h.words) { const s = index.get(w); if (s) s.add(i); else index.set(w, new Set([i])); } });
    for (const t of list) if (now() - t.lastAt < 2 * DAY) where.set(t.key, (where.get(t.key) || new Set()).add(t.region));
    const people = creatorRows(u).filter((x) => !raw(x)), multiple = new Map(posts(u, people.map((p) => p.id)).length ? outliers(posts(u, people.map((p) => p.id)), now()).map((o) => [o.post.creatorId + o.post.remoteId, o.multiple]) : []), recent = posts(u, people.map((p) => p.id)).filter((p) => now() - p.at < 14 * DAY).map((p) => ({ p, words: wordsOf(p.title) }));
    const out = list.map((topic) => {
      const w = topic.key.split(' '), sets = w.map((x) => index.get(x)).sort((a, b) => (a?.size ?? 0) - (b?.size ?? 0)), single = w.length === 1 && w[0].length < 4;
      const count = !news ? null : single || sets.some((s) => !s) ? (topic.seen.some((s) => s.source === 'news') ? topic.seen.find((s) => s.source === 'news')!.value : 0) : [...sets[0]!].filter((i) => sets.every((s) => s!.has(i))).length;
      const rivals = people.length ? recent.filter((r) => mentions(r.words, topic.title)) : null, best = rivals?.map((r) => multiple.get(r.p.creatorId + r.p.remoteId)).filter((x): x is number => x != null) ?? [];
      const around: Around = { now: now(), headlines: count, elsewhere: [...(where.get(topic.key) || [])].filter((r) => r !== topic.region), rivals: rivals?.length ?? null, rivalBest: best.length ? Math.max(...best) : null };
      const h = known.get(topic.key);
      if (around.headlines != null) around.headlines = Math.max(around.headlines, topic.refs.length); // Google names some itself
      return { topic, scores: scoreTopic(topic, around, c, !!forecastOf(u, h)?.evergreen) };
    }).sort((a, b) => (b.scores.opportunity.value ?? 0) - (a.scores.opportunity.value ?? 0) || b.topic.lastAt - a.topic.lastAt);
    for (const [k, v] of cache) if (v.v !== version) cache.delete(k); if (cache.size > 8) cache.clear();
    cache.set(key, { v: version, at: now(), list: out });
    return out;
  }
  /** a channel's own keywords that have steady readers or a season coming up */
  function steady(u: string, c: Channel): (Scored & { why: string; f: Forecast })[] {
    const known = history(u);
    return c.keywords.filter((k) => !isGeneric(k)).flatMap((k) => {
      const h = known.get(topicKey(k)), f = forecastOf(u, h);
      if (!h?.title || !f || (!f.evergreen && !f.season)) return [];
      const days = unpack(h.days), last = days.slice(-14), at = Date.parse(days[days.length - 1].date), langs = JSON.parse(h.langs) as string[];
      const topic: Topic = { id: `k:${h.key}`, key: h.key, title: k, region: 'world', firstAt: now() - 90 * DAY, lastAt: now(), returned: false, seen: [{ source: 'wikipedia', value: last[last.length - 1].value, url: `https://${h.project}.org/wiki/${encodeURIComponent(h.title.replace(/ /g, '_'))}`, at }], refs: [], category: null, readings: last.map((x) => ({ at: Date.parse(x.date), value: x.value, source: 'wikipedia' as const })), langs, checkedAt: now() };
      const why = f.season ? `Interest in ${h.title} rose ${f.season.lift.toFixed(1)}× around this time last year, near ${Number(f.season.date.slice(8))} ${MONTHS[Number(f.season.date.slice(5, 7)) - 1]}` : `Steady all year: about ${compactNum(last.reduce((n, x) => n + x.value, 0) / last.length)} people a day read about ${h.title} on Wikipedia`;
      return [{ topic, why, f, scores: scoreTopic(topic, { now: now(), headlines: null, elsewhere: [], rivals: null, rivalBest: null }, c, true) }];
    });
  }

  // --- interest over a year ------------------------------------------------------------------
  async function lookUp(u: string, term: string, known?: { project: string; title: string }): Promise<HistoryRow> {
    const key = topicKey(term), at = now(), put = (f: Partial<HistoryRow>) => { db.prepare('INSERT INTO intel_history VALUES (?,?,?,?,?,?,?,?,?) ON CONFLICT(user_id,key) DO UPDATE SET term=excluded.term, project=excluded.project, title=excluded.title, langs=excluded.langs, days=excluded.days, read_at=excluded.read_at, error=excluded.error').run(u, key, term.slice(0, 200), f.project ?? null, f.title ?? null, f.langs ?? '[]', f.days ?? '[]', at, f.error ?? null); version++; };
    const lang = known?.project.split('.')[0] || 'en', a = await findArticle(d.read, known?.title || term, lang) ?? (lang === 'en' ? await findArticle(d.read, term, 'tl') : null);
    if (!a) put({ error: 'Wikipedia has no article with that name.' });
    else {
      const days = await readHistory(d.read, a, at).catch((e) => { if (e instanceof FetchProblem && e.status === 404) return []; throw e; });
      put({ project: a.project, title: a.title, langs: JSON.stringify(a.langs), days: pack(days), error: days.length ? null : 'Wikipedia has no reader counts for it.' });
      // keep the promise, to check later
      const f = forecast(days), p = f?.points[6], was = days[days.length - 1];
      if (p && was) db.prepare('INSERT OR IGNORE INTO intel_forecasts (user_id,key,made,target,value,low,high,was) VALUES (?,?,?,?,?,?,?,?)').run(u, key, was.date, p.date, p.value, p.low, p.high, was.value);
      const at2 = new Map(days.map((x) => [x.date, x.value]));
      for (const o of db.prepare('SELECT target FROM intel_forecasts WHERE user_id=? AND key=? AND actual IS NULL').all(u, key) as { target: string }[]) if (at2.has(o.target)) db.prepare('UPDATE intel_forecasts SET actual=? WHERE user_id=? AND key=? AND target=?').run(at2.get(o.target), u, key, o.target);
    }
    return db.prepare('SELECT * FROM intel_history WHERE user_id=? AND key=?').get(u, key) as HistoryRow;
  }
  const accuracy = (u: string) => { const l = db.prepare('SELECT value, low, high, was, actual FROM intel_forecasts WHERE user_id=? AND actual IS NOT NULL').all(u) as { value: number; low: number; high: number; was: number; actual: number }[]; return { checked: l.length, inside: l.filter((x) => x.actual >= x.low && x.actual <= x.high).length, closer: l.filter((x) => Math.abs(x.value - x.actual) < Math.abs(x.was - x.actual)).length }; };
  let lookAt = 0, pauseLook = 0, looked = { day: '', n: 0 };
  /** one quiet lookup at a time: keywords first, then this week's most fitting subjects */
  async function nextLook(): Promise<boolean> {
    if (now() < lookAt || now() < pauseLook) return false;
    for (const { id: u } of db.prepare('SELECT DISTINCT user_id AS id FROM intel_channels').all() as { id: string }[]) {
      const known = history(u), old = (k: string) => { const h = known.get(topicKey(k)); return !h || now() - h.read_at > (h.error ? 30 : 7) * DAY; }, cs = channels(u);
      const word = cs.flatMap((c) => c.keywords.slice(0, 40)).find((k) => topicKey(k) && old(k)), t = word || (looked.day === iso().slice(0, 10) && looked.n >= 25) ? null : cs.flatMap((c) => scored(u, c).filter((x) => (x.scores.relevance?.value ?? 0) >= 60 && !x.topic.seen.every((s) => s.source === 'news') && !known.has(x.topic.key)).slice(0, 15))[0]?.topic;
      if (!word && !t) continue;
      lookAt = now() + 45_000; if (t) looked = { day: iso().slice(0, 10), n: looked.day === iso().slice(0, 10) ? looked.n + 1 : 1 };
      const wiki = t?.seen.find((s) => s.source === 'wikipedia')?.url, m = wiki && /^https:\/\/((?:en|tl|ceb)\.wikipedia)\.org\/wiki\/(.+)$/.exec(wiki);
      try { await lookUp(u, word || t!.title, m ? { project: m[1], title: decodeURIComponent(m[2]).replace(/_/g, ' ') } : undefined); } catch (e) { pauseLook = now() + Math.max(30 * MIN, e instanceof FetchProblem && e.retryMs || 0); if (!(e instanceof FetchProblem)) failed(e); }
      return true;
    }
    return false;
  }

  // --- creators ------------------------------------------------------------------------------
  const creatorRows = (u: string) => db.prepare('SELECT * FROM intel_creators WHERE user_id=? ORDER BY name').all(u) as CreatorRow[];
  const creatorRow = (u: string, id: string) => { const r = creatorRows(u).find((x) => x.id === id); if (!r) throw new Refuse(404, 'That creator isn’t here any more.'); return r; };
  function posts(u: string, ids?: string[]): CreatorPost[] {
    const rows = creatorRows(u).filter((r) => !ids || ids.includes(r.id)), by = new Map(rows.map((r) => [r.id, r])), pts = new Map<string, { at: number; views: number }[]>();
    if (!rows.length) return [];
    for (const p of db.prepare('SELECT p.* FROM intel_post_points p JOIN intel_creators c ON c.id=p.creator_id WHERE c.user_id=? ORDER BY p.at').all(u) as any[]) { const k = p.creator_id + p.remote_id, l = pts.get(k); if (l) l.push({ at: p.at, views: p.views }); else pts.set(k, [{ at: p.at, views: p.views }]); }
    return (db.prepare('SELECT p.* FROM intel_posts p JOIN intel_creators c ON c.id=p.creator_id WHERE c.user_id=? ORDER BY p.at DESC LIMIT 6000').all(u) as any[]).filter((p) => by.has(p.creator_id)).map((p): CreatorPost => ({ creatorId: p.creator_id, platform: by.get(p.creator_id)!.platform, remoteId: p.remote_id, url: p.url, title: p.title, at: p.at, format: p.format, seconds: p.seconds, thumb: p.thumb, metrics: JSON.parse(p.metrics), points: pts.get(p.creator_id + p.remote_id) || [], checkedAt: p.checked_at, usual: p.usual }));
  }
  function putPosts(id: string, list: (SeenPost & { usual?: number | null })[], at: number) {
    const put = db.prepare('INSERT INTO intel_posts VALUES (?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(creator_id,remote_id) DO UPDATE SET url=excluded.url, title=excluded.title, seconds=excluded.seconds, thumb=excluded.thumb, metrics=excluded.metrics, checked_at=excluded.checked_at, usual=COALESCE(excluded.usual, usual)'), point = db.prepare('INSERT OR REPLACE INTO intel_post_points VALUES (?,?,?,?)');
    for (const p of list) { if (!p.at) continue; put.run(id, p.remoteId, p.url, p.title.slice(0, 500), p.at, p.format, p.seconds, p.thumb, JSON.stringify(p.metrics), at, p.usual ?? null); const v = audience(p.metrics); if (v != null && at - p.at < 14 * DAY) point.run(id, p.remoteId, at, v); }
  }
  async function addCreator(u: string, raw0: string, platform: Platform | null, forChannels: string[]) {
    const h = readHandle(raw0, platform);
    if (!h) throw new Refuse(400, 'Paste a link to a YouTube channel, an Instagram profile or a Bluesky profile.');
    if (!WATCHABLE.includes(h.platform)) throw new Refuse(400, `${platformName(h.platform)} doesn’t share other people’s numbers for free. Import them from a file instead.`);
    if (creatorRows(u).length >= 200) throw new Refuse(400, 'You’re watching 200 creators already. Remove one first.');
    const at = now(), f = await lookup.creator(u, h.platform, h.handle, spendYt(u));
    db.transaction(() => {
      db.prepare(`INSERT INTO intel_creators (id,user_id,platform,remote_id,name,handle,photo,url,followers,via,channels,next_at,ok_at,created_at) VALUES (?,?,?,?,?,?,?,?,?,'api',?,?,?,?) ON CONFLICT(user_id,platform,remote_id) DO UPDATE SET via='api', channels=excluded.channels, name=excluded.name, followers=excluded.followers, next_at=excluded.next_at, ok_at=excluded.ok_at`).run(crypto.randomUUID(), u, h.platform, f.remoteId, f.name.slice(0, 200), f.handle.slice(0, 200), f.photo, f.url, f.followers, JSON.stringify(forChannels), at + 6 * HOUR, at, iso());
      const { id } = db.prepare('SELECT id FROM intel_creators WHERE user_id=? AND platform=? AND remote_id=?').get(u, h.platform, f.remoteId) as { id: string };
      putPosts(id, f.posts, at); countDay(u, id, f.followers);
    })();
    version++; fresh.add(u);
  }
  const countDay = (u: string, id: string, n: number | null) => { if (n != null) db.prepare('INSERT INTO intel_creator_days VALUES (?,?,?) ON CONFLICT DO UPDATE SET followers=excluded.followers').run(id, todayOf(u), n); };
  async function readCreator(r: CreatorRow) {
    const at = now();
    db.prepare('UPDATE intel_creators SET next_at=? WHERE id=?').run(at + 30 * MIN, r.id);
    try {
      const f = await lookup.creator(r.user_id, r.platform, r.platform === 'instagram' ? r.handle : r.remote_id, spendYt(r.user_id)), hot = f.posts.some((p) => at - p.at < DAY);
      db.transaction(() => { if (!db.prepare('SELECT 1 FROM intel_creators WHERE id=?').get(r.id)) return; db.prepare('UPDATE intel_creators SET name=?, handle=?, photo=?, followers=?, ok_at=?, next_at=?, fails=0, error=NULL WHERE id=?').run(f.name.slice(0, 200), f.handle.slice(0, 200), f.photo, f.followers, at, at + (hot ? 3 : 8) * HOUR, r.id); putPosts(r.id, f.posts, at); countDay(r.user_id, r.id, f.followers); })();
      version++; fresh.add(r.user_id);
    } catch (e) {
      if (!(e instanceof SocialError)) console.error('[margin] research creator failed', (e as Error).message);
      db.prepare('UPDATE intel_creators SET fails=fails+1, error=?, next_at=? WHERE id=?').run((e instanceof SocialError ? e.message : 'The numbers couldn’t be read.').slice(0, 300), at + Math.max(e instanceof SocialError && e.retryMs || 0, backoff(r.fails + 1, HOUR)), r.id);
    }
  }
  function importPosts(u: string, list: ImportedPost[], forChannels: string[], note: string) {
    const at = now(), groups = new Map<string, ImportedPost[]>();
    for (const p of list) { if (!p.platform) continue; const k = `${p.platform}|${p.creator.toLowerCase()}`; groups.set(k, [...(groups.get(k) || []), p]); }
    // one good post from somebody nobody asked to watch: keep the post, don't call them watched
    const loose = (l: ImportedPost[]) => l.length <= MIN_USUAL && l.every((p) => p.usual);
    if (creatorRows(u).filter((r) => r.via !== 'found').length + [...groups.values()].filter((l) => !loose(l)).length > 300) throw new Refuse(400, 'That would be more than 300 creators. Import fewer at a time.');
    db.transaction(() => {
      for (const [k, l] of groups) {
        const platform = k.split('|')[0] as Platform, remote = `import:${k.split('|')[1]}`, last = l.map((x) => x.followers).filter((x): x is number => x != null).pop() ?? null;
        db.prepare(`INSERT INTO intel_creators (id,user_id,platform,remote_id,name,handle,followers,via,channels,note,ok_at,next_at,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(user_id,platform,remote_id) DO UPDATE SET via=CASE WHEN excluded.via='import' THEN 'import' ELSE via END, followers=COALESCE(excluded.followers, followers), note=excluded.note, ok_at=excluded.ok_at, channels=excluded.channels`).run(crypto.randomUUID(), u, platform, remote, l[0].creator, l[0].creator, last, loose(l) ? 'found' : 'import', JSON.stringify(forChannels), note.slice(0, 200), at, Number.MAX_SAFE_INTEGER, iso());
        const { id } = db.prepare('SELECT id FROM intel_creators WHERE user_id=? AND platform=? AND remote_id=?').get(u, platform, remote) as { id: string };
        putPosts(id, l.map((p) => ({ remoteId: crypto.createHash('sha1').update(p.url || `${p.title}|${p.at}`).digest('hex').slice(0, 20), url: p.url, title: p.title, at: p.at, format: p.seconds != null && p.seconds > 180 ? 'video' : p.seconds != null || /shorts\/|\/reel|tiktok/.test(p.url || '') ? 'short' : 'video', seconds: p.seconds, thumb: null, metrics: { views: p.views, likes: p.likes, comments: p.comments, shares: p.shares }, usual: p.usual ?? null })), at);
      }
    })();
    db.prepare(`DELETE FROM intel_creators WHERE user_id=? AND via='found' AND id NOT IN (SELECT id FROM intel_creators WHERE user_id=? AND via='found' ORDER BY ok_at DESC, rowid DESC LIMIT 300)`).run(u, u);
    version++; fresh.add(u);
    return groups.size;
  }

  // --- trends and sounds from places with no free feed, brought in by a person or an assistant ------
  const sounds = (u: string): Sound[] => (db.prepare('SELECT * FROM intel_sounds WHERE user_id=? ORDER BY last_at DESC, rowid LIMIT 200').all(u) as { id: string; data: string; first_at: number; last_at: number }[]).map((r) => ({ ...JSON.parse(r.data), id: r.id, firstAt: r.first_at, lastAt: r.last_at }));
  function bringTrends(u: string, platform: Brought, region: string, source: string, f: { subjects?: { title: string; views?: number | null; url?: string | null; refs?: { title: string; url: string }[] }[]; sounds?: (Partial<Sound> & { title: string })[] }) {
    const at = now(), put = db.prepare('INSERT INTO intel_sounds VALUES (?,?,?,?,?,?) ON CONFLICT(user_id,key) DO UPDATE SET data=excluded.data, last_at=excluded.last_at');
    const n = ingest(u, platform, region, (f.subjects || []).map((x) => ({ title: x.title, value: x.views ?? null, url: x.url ?? null, refs: (x.refs || []).map((r) => ({ ...r, source })) })), at);
    db.transaction(() => { for (const s of f.sounds || []) { const d = { platform, region, title: s.title.slice(0, 200), artist: (s.artist || '').slice(0, 200), url: s.url ?? null, usesPerDay: s.usesPerDay ?? null, viewsPerHour: s.viewsPerHour ?? null, growth: s.growth ?? null, overDays: s.overDays ?? null, original: !!s.original, note: (s.note || '').slice(0, 300), refs: (s.refs || []).slice(0, 3), source: source.slice(0, 100) }; put.run(crypto.randomUUID(), u, `${platform}|${region}|${d.title.toLowerCase()}|${d.artist.toLowerCase()}`, JSON.stringify(d), at, at); } })();
    version++; fresh.add(u);
    return { subjects: n, sounds: f.sounds?.length ?? 0 };
  }
  function creators(u: string) {
    const all = posts(u), tz = tzOf(u), days = db.prepare('SELECT x.creator_id AS id, x.date, x.followers FROM intel_creator_days x JOIN intel_creators c ON c.id=x.creator_id WHERE c.user_id=? ORDER BY x.date').all(u) as { id: string; date: string; followers: number }[];
    return creatorRows(u).map((r) => { const l = all.filter((p) => p.creatorId === r.id), plain = raw(r), g = days.filter((x) => x.id === r.id); return { id: r.id, platform: r.platform, name: r.name, handle: r.handle, photo: r.photo, url: r.url, followers: r.followers, gained: !plain && g.length > 1 ? g[g.length - 1].followers - g[0].followers : null, since: g[0]?.date ?? null, via: r.via, note: r.note, channels: JSON.parse(r.channels) as string[], okAt: r.ok_at ? new Date(r.ok_at).toISOString() : null, error: r.error, raw: plain, stats: plain ? null : creatorStats(l, tz), posts: l.length }; });
  }
  const breakouts = (u: string) => { const rows = new Map(creatorRows(u).map((r) => [r.id, r])), ids = [...rows.values()].filter((r) => !raw(r)).map((r) => r.id); return outliers(posts(u, ids), now(), (id) => rows.get(id)?.followers ?? null); };

  // --- ideas ---------------------------------------------------------------------------------
  const readIdea = (r: any): Idea => ({ notes: '', collection: '', starred: false, due: null, publishOn: null, taskId: null, noteId: null, parentId: null, result: null, score: null, ...JSON.parse(r.data), id: r.id, channelId: r.channel_id, stage: r.stage, postId: r.post_id, createdAt: r.created_at, updatedAt: r.updated_at });
  const ideas = (u: string): Idea[] => (db.prepare(`SELECT * FROM intel_ideas WHERE user_id=? AND stage<>'dismissed' ORDER BY updated_at DESC LIMIT 600`).all(u) as any[]).map(readIdea);
  const idea = (u: string, id: string): Idea => { const r = db.prepare(`SELECT * FROM intel_ideas WHERE id=? AND user_id=? AND stage<>'dismissed'`).get(id, u); if (!r) throw new Refuse(404, 'That idea isn’t here any more.'); return readIdea(r); };
  function putIdea(u: string, i: Idea, key = topicKey(i.subject)): Idea {
    const { id, channelId, stage, postId, createdAt, updatedAt: _, ...data } = i, at = iso();
    db.prepare('INSERT INTO intel_ideas VALUES (?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET channel_id=excluded.channel_id, stage=excluded.stage, data=excluded.data, post_id=excluded.post_id, updated_at=excluded.updated_at WHERE user_id=excluded.user_id').run(id, u, channelId, stage, key, JSON.stringify(data), postId, createdAt, at);
    return idea(u, id);
  }
  const blank = (c: Channel, subject: string, f: Partial<Idea>): Idea => ({ id: crypto.randomUUID(), channelId: c.id, stage: 'discovered', title: subject, subject, brief: buildBrief(subject, c), score: null, by: 'person', starred: false, collection: '', notes: '', due: null, publishOn: null, taskId: null, noteId: null, postId: null, parentId: null, result: null, createdAt: iso(), updatedAt: iso(), ...f });
  const scoreCard = (s: TopicScores): IdeaScore => ({ viral: s.viral.value, opportunity: s.opportunity.value, competition: s.competition.value, relevance: s.relevance?.value ?? null, saturation: s.saturation.value, difficulty: s.difficulty?.value ?? null, confidence: s.confidence.level, stage: s.stage, window: s.window.text, until: s.window.hours ? new Date(now() + s.window.hours * HOUR).toISOString() : null, why: [...s.viral.parts, ...(s.relevance?.parts || [])].filter((p) => p.points > 0).map((p) => `${p.label}: ${p.why}`) });
  function bestSlot(u: string, c: Channel): string { const t = bestTimes(ownItems(u, 180).filter((i) => !c.accounts.length || c.accounts.includes(i.accountId)), tzOf(u), 1).ideas[0]; return t ? `${describeSlot(t)}, when your own posts do better` : ''; }
  const learned = (u: string, c: Channel) => learn(ownItems(u).filter((i) => !c.accounts.length || c.accounts.includes(i.accountId)));
  function fromTopic(u: string, c: Channel, x: Scored, why?: string): Idea {
    const l = learned(u, c), lead = x.scores.viral.parts.filter((p) => p.points > 0).sort((a, b) => b.points / b.of - a.points / a.of)[0], text = why || `${TREND_STAGE[x.scores.stage].name}. ${lead ? `${lead.why}.` : ''} ${x.scores.relevance?.hits.length ? `Fits ${x.scores.relevance.hits.slice(0, 2).join(' and ')}.` : ''}`.trim();
    const brief = buildBrief(x.topic.title, c, { refs: [...x.topic.refs, ...x.topic.seen.filter((s) => s.url && !x.topic.refs.some((r) => r.url === s.url)).map((s) => ({ title: `${x.topic.title} on ${SOURCE[s.source].name}`, url: s.url!, source: SOURCE[s.source].name }))], why: text, approaches: l.approaches, headline: x.topic.seen.every((s) => s.source === 'news'), publish: [x.scores.window.text, bestSlot(u, c)].filter(Boolean).join('. ') });
    return blank(c, x.topic.title, { title: brief.titles[0] || x.topic.title, brief, score: scoreCard(x.scores), by: 'rules' });
  }
  /** deaths and disasters are only put forward to channels that do news; others can still pick them in Discover */
  const suits = (c: Channel, t: Topic) => ['news', 'documentary', 'history'].includes(c.template) || !isGrave([t.title, ...t.refs.slice(0, 2).map((r) => r.title)].join(' '));
  /** the best openings not already suggested in two months; fewer when the evidence runs out */
  function recommend(u: string, c: Channel, want = c.perDay): { made: Idea[]; note: string } {
    const had = (db.prepare('SELECT key FROM intel_ideas WHERE user_id=? AND channel_id=? AND created_at>?').all(u, c.id, new Date(now() - 60 * DAY).toISOString()) as { key: string }[]).map((r) => r.key), pool: (Scored & { why?: string; rank: number })[] = [];
    for (const x of scored(u, c)) if (suits(c, x.topic) && (x.scores.relevance?.value ?? 0) >= 50 && !x.scores.relevance?.blocked && !['declining', 'saturated'].includes(x.scores.stage)) pool.push({ ...x, rank: x.scores.opportunity.value ?? 0 });
    for (const x of steady(u, c)) pool.push({ ...x, rank: (x.f.season ? 62 : 44) + Math.min(10, (x.scores.viral.value ?? 0) / 10) });
    const gaps = new Map(findGaps(c, scored(u, c), [], now()).filter((g) => g.topicId).map((g) => [g.topicId!, g]));
    for (const p of pool) { const g = gaps.get(p.topic.id); if (g) { p.rank += 8; p.why = `${g.why}.`; } }
    const made: Idea[] = [];
    db.transaction(() => { for (const x of pool.sort((a, b) => b.rank - a.rank)) { if (made.length >= want) break; if (had.some((k) => sameSubject(k, x.topic.key))) continue; had.push(x.topic.key); made.push(putIdea(u, fromTopic(u, c, x, x.why), x.topic.key)); } })();
    const read = (db.prepare('SELECT COUNT(*) AS n FROM intel_sources WHERE user_id=? AND active=1 AND ok_at IS NOT NULL').get(u) as { n: number }).n;
    return { made, note: made.length >= want ? '' : !c.keywords.length ? 'Add keywords to this channel, so Margin can tell what fits it.' : !read ? 'The sources haven’t answered yet. Try again in a few minutes.' : `Only ${made.length} ${made.length === 1 ? 'subject fits' : 'subjects fit'} this channel right now, so that’s all there is. Broader keywords bring more.` };
  }
  async function write(u: string, i: Idea): Promise<{ idea: Idea; provider: string; usd: number }> {
    const c = channel(u, i.channelId), l = learned(u, c), r = await ai.ask(u, briefAsk(i, c, l.patterns.length ? `First lines that did better for this creator: ${l.patterns.filter((p) => p.lift > 1).slice(0, 3).map((p) => `${PATTERN[p.pattern].toLowerCase()} (${p.lift.toFixed(1)}×, ${p.posts} posts)`).join(', ') || 'none stands out'}.` : ''));
    const now2 = idea(u, i.id), brief = mergeBrief(now2.brief, r.data); // it may have been edited while the answer was being written
    return { idea: putIdea(u, { ...now2, brief, by: 'ai', title: now2.title === i.title && now2.by !== 'person' ? brief.titles[0] || now2.title : now2.title }), provider: r.provider, usd: r.usd };
  }
  /** ideas follow the post made from them: scheduled, published, then how it did */
  function follow(u: string) {
    const rows = (db.prepare(`SELECT i.*, p.status AS ps, p.scheduled_at AS pat FROM intel_ideas i LEFT JOIN social_posts p ON p.id=i.post_id WHERE i.user_id=? AND i.post_id IS NOT NULL AND i.stage<>'dismissed'`).all(u) as any[]);
    if (!rows.length) return;
    const all = d.stats.data(u, 400).items, lift = lifts(ownItems(u));
    for (const r of rows) {
      const i = readIdea(r), order = (s: IdeaStage) => IDEA_STAGES.indexOf(s); let next: IdeaStage = i.stage, result = i.result;
      if (r.ps === 'scheduled' && order(i.stage) < order('scheduled')) next = 'scheduled';
      if ((r.ps === 'posted' || r.ps === 'partial') && order(i.stage) < order('published')) next = 'published';
      if (r.ps === 'draft' && i.stage === 'scheduled') next = 'review';
      const mine = all.filter((x) => x.postId === i.postId), settled = mine.filter((x) => now() - Date.parse(x.at) > 2 * DAY);
      if (settled.length) { const sum = (f: (x: SocialItem) => number | null) => { const v = settled.map(f).filter((n): n is number => n != null); return v.length ? v.reduce((a, b) => a + b, 0) : null; }, ls = [...lift].filter(([x]) => x.postId === i.postId).map(([, v]) => v); result = { views: sum((x) => audience(x.metrics)), engagement: sum((x) => engagement(x.metrics)), lift: ls.length ? ls.reduce((a, b) => a + b, 0) / ls.length : null, at: settled[0].checkedAt }; if (next === 'published') next = 'analysis'; }
      if (next !== i.stage || JSON.stringify(result) !== JSON.stringify(i.result)) putIdea(u, { ...i, stage: next, result }, r.key);
    }
  }

  // --- alerts and reports -----------------------------------------------------------------------
  function alert(u: string, a: { kind: Alert['kind']; key: string; title: string; body: string; url: string }, push: boolean): boolean {
    const r = db.prepare('INSERT OR IGNORE INTO intel_alerts (user_id,key,at,kind,title,body,url) VALUES (?,?,?,?,?,?,?)').run(u, a.key, iso(), a.kind, a.title.slice(0, 200), a.body.slice(0, 500), a.url);
    if (r.changes && push && prefs(u).notify) d.notify(u, { title: a.title.slice(0, 120), body: a.body.slice(0, 200), tag: `intel:${a.key}`.slice(0, 120), url: a.url });
    return r.changes > 0;
  }
  const alerts = (u: string) => (db.prepare('SELECT id, at, kind, title, body, url, seen FROM intel_alerts WHERE user_id=? ORDER BY id DESC LIMIT 100').all(u) as any[]).map((a): Alert => ({ ...a, seen: !!a.seen }));
  const reports = (u: string) => (db.prepare('SELECT * FROM intel_reports WHERE user_id=? ORDER BY date DESC, created_at DESC LIMIT 120').all(u) as any[]).map((r): Report => ({ id: r.id, channelId: r.channel_id, kind: r.kind, date: r.date, sections: JSON.parse(r.data), createdAt: r.created_at }));
  const keepReport = (u: string, c: Channel, kind: Report['kind'], sections: Report['sections']) => { db.prepare('INSERT INTO intel_reports VALUES (?,?,?,?,?,?,?) ON CONFLICT(channel_id,kind,date) DO UPDATE SET data=excluded.data, created_at=excluded.created_at').run(crypto.randomUUID(), u, c.id, kind, todayOf(u), JSON.stringify(sections.filter((s) => s.items.length || s.note)), iso()); return reports(u).find((r) => r.channelId === c.id && r.kind === kind && r.date === todayOf(u))!; };
  function daily(u: string, c: Channel): Report {
    follow(u);
    const list = scored(u, c), fit = list.filter((x) => (x.scores.relevance?.value ?? 0) >= 50 && !x.scores.relevance?.blocked), item = (x: Scored, why: string): ReportItem => ({ title: x.topic.title, why, score: x.scores.opportunity.value, topicId: x.topic.id, url: x.topic.refs[0]?.url ?? x.topic.seen[0]?.url }), rise = (x: Scored) => movement(x.topic)?.perDay ?? -1;
    const mine = ideas(u).filter((i) => i.channelId === c.id), open = mine.filter((i) => IDEA_STAGES.indexOf(i.stage) < IDEA_STAGES.indexOf('scheduled')), week = now() - 7 * DAY, rows = new Map(creatorRows(u).map((r) => [r.id, r])), near = (ids: string[]) => !ids.length || ids.includes(c.id), hits = breakouts(u).filter((o) => o.multiple >= 2 && o.post.at > now() - 14 * DAY && near(JSON.parse(rows.get(o.post.creatorId)!.channels)));
    const items = ownItems(u).filter((i) => !c.accounts.length || c.accounts.includes(i.accountId)), slots = bestTimes(items, tzOf(u), 3).ideas, done = mine.filter((i) => i.result && Date.parse(i.updatedAt) > now() - 30 * DAY), gaps = findGaps(c, list, [...lifts(items)].map(([x, lift]) => ({ item: x, lift })), now());
    const top = open.filter((i) => i.score && now() - Date.parse(i.createdAt) < 3 * DAY).sort((a, b) => (b.score!.opportunity ?? 0) - (a.score!.opportunity ?? 0)).slice(0, 10), formats = new Map<string, number>(); for (const o of hits) formats.set(PATTERN[patternOf(o.post.title)], (formats.get(PATTERN[patternOf(o.post.title)]) || 0) + 1);
    const ready = open.filter((i) => i.brief.script.trim()), todo: ReportItem[] = [
      ...(ready[0] ? [{ title: `Film “${ready[0].title}”`, why: 'Its script is written', ideaId: ready[0].id }] : []), ...(!ready.length && top[0] ? [{ title: `Get a script for “${top[0].title}”`, why: 'It has the best opening today and no script yet', ideaId: top[0].id }] : []),
      ...(gaps[0] ? [{ title: `Look at “${gaps[0].title}”`, why: gaps[0].why, topicId: gaps[0].topicId ?? undefined }] : []), ...(c.keywords.length < 5 ? [{ title: 'Add more keywords to this channel', why: 'With fewer than five, little can be matched to it' }] : []),
    ];
    const held = [...rows.values()].filter((r) => raw(r)).length;
    return keepReport(u, c, 'daily', [
      { title: 'What to make', note: top.length ? '' : 'Nothing new fits this channel today.', items: top.map((i) => ({ title: i.title, why: `${i.brief.why} ${i.score!.window}.`, score: i.score!.opportunity, ideaId: i.id })) },
      { title: 'Act soon', items: open.filter((i) => i.stage !== 'discovered' && i.score?.until && Date.parse(i.score.until) > now() && Date.parse(i.score.until) < now() + 36 * HOUR).slice(0, 5).map((i) => ({ title: i.title, why: i.score!.window, ideaId: i.id })) },
      { title: 'Emerging', items: fit.filter((x) => ['new', 'emerging', 'accelerating', 'breakout', 'resurfacing'].includes(x.scores.stage)).slice(0, 6).map((x) => item(x, `${TREND_STAGE[x.scores.stage].name} ${inRegion(x.topic.region)}`)) },
      { title: 'Fastest growing anywhere', items: list.filter((x, i) => rise(x) > 0.15 && list.findIndex((y) => y.topic.key === x.topic.key) === i).sort((a, b) => rise(b) - rise(a)).slice(0, 6).map((x) => item(x, `${describeMove(movement(x.topic)) || ''}, ${inRegion(x.topic.region)}`)) },
      { title: 'Creators breaking out', note: held ? `${held} YouTube ${held === 1 ? 'channel is' : 'channels are'} left out: YouTube doesn’t allow multiples to be worked out from its numbers.` : '', items: hits.slice(0, 6).map((o) => ({ title: o.post.title, why: `${o.multiple.toFixed(1)}× the usual for ${rows.get(o.post.creatorId)!.name}`, url: o.post.url })) },
      { title: 'Coming up', items: steady(u, c).filter((x) => x.f.season || x.f.direction === 'up').slice(0, 5).map((x) => ({ title: x.topic.title, why: x.why, url: x.topic.seen[0].url })) },
      { title: 'Gaps', items: gaps.slice(0, 6).map((g) => ({ title: g.title, why: g.why, score: g.score, topicId: g.topicId ?? undefined, url: g.refs[0]?.url })) },
      { title: 'Formats working for creators you watch', items: [...formats].filter(([f]) => f !== PATTERN.plain).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([f, n]) => ({ title: f, why: `${n} breakout ${n === 1 ? 'post' : 'posts'} in two weeks` })) },
      { title: 'When to post', note: slots.length ? '' : 'Needs ten of your own posts with view counts.', items: slots.map((s) => ({ title: describeSlot(s), why: `${Math.round((s.lift - 1) * 100)}% above your usual, from ${s.posts} posts` })) },
      { title: 'Ready to produce', items: ready.slice(0, 5).map((i) => ({ title: i.title, why: `${lengthName(i.brief.seconds)}, script written`, ideaId: i.id })) },
      { title: 'How recent ones did', items: [...done.slice(0, 4).map((i) => ({ title: i.title, why: i.result!.lift != null ? `${i.result!.lift.toFixed(1)}× usual, expected ${i.score?.opportunity ?? '–'} of 100` : `${i.result!.views != null ? compactNum(i.result!.views) : '–'} views`, ideaId: i.id })), ...topItems(items.filter((i) => Date.parse(i.at) > week), 3).map(({ item: x, lift }) => ({ title: x.text.split('\n')[0].slice(0, 90) || 'No caption', why: `${platformName(x.platform)}${lift ? `, ${lift.toFixed(1)}× usual` : ''}`, url: x.url }))] },
      { title: 'This week', note: weekPlan(c, mine, todayOf(u)), items: [] }, { title: 'Next steps', items: todo },
    ]);
  }
  const weekPlan = (c: Channel, mine: Idea[], today: string) => { const planned = mine.filter((i) => i.publishOn && i.publishOn >= today && i.publishOn <= addDays(today, 7)).length, left = Math.max(0, c.perWeek - planned); return c.perWeek ? `You aim for ${c.perWeek} a week. ${planned} ${planned === 1 ? 'has' : 'have'} a date in the next seven days${left ? `, so ${left} more ${left === 1 ? 'is' : 'are'} needed` : ', so the week is covered'}.${c.pillars.length ? ` Pillars to rotate: ${c.pillars.join(', ')}.` : ''}` : ''; };
  function performance(u: string, c: Channel, kind: 'weekly' | 'monthly'): Report {
    follow(u);
    const span = kind === 'weekly' ? 7 : 30, all = d.stats.data(u, 400).items.filter((i) => !c.accounts.length || c.accounts.includes(i.accountId)), since = now() - span * DAY, cur = all.filter((i) => Date.parse(i.at) > since), prev = all.filter((i) => Date.parse(i.at) <= since && Date.parse(i.at) > since - span * DAY), sum = (l: SocialItem[], f: (i: SocialItem) => number | null) => { const v = l.map(f).filter((x): x is number => x != null); return v.length ? v.reduce((a, b) => a + b, 0) : null; };
    const line = (name: string, f: (i: SocialItem) => number | null): ReportItem[] => { const a = sum(cur, f), b = sum(prev, f); return a == null ? [] : [{ title: `${compactNum(a)} ${name}`, why: b ? `${a >= b ? 'up' : 'down'} ${Math.abs(Math.round((a / b - 1) * 100))}% on the ${span} days before` : 'nothing to compare with yet' }]; };
    const can = ownItems(u).filter((i) => !c.accounts.length || c.accounts.includes(i.accountId)), l = learn(can), by = [...lifts(can)].filter(([i]) => Date.parse(i.at) > since).sort((a, b) => b[1] - a[1]), show = ([i, v]: [SocialItem, number], why = ''): ReportItem => ({ title: i.text.split('\n')[0].slice(0, 90) || 'No caption', why: `${v.toFixed(1)}× usual on ${platformName(i.platform)}${why}`, url: i.url }), best = l.patterns.filter((p) => p.pattern !== 'plain' && p.lift > 1.1)[0], cal = calibration(ideas(u).filter((i) => i.channelId === c.id)), slow = by.filter(([, v]) => v < 0.7).slice(-4).reverse();
    return keepReport(u, c, kind, [
      { title: 'Totals', note: cur.length ? `${cur.length} ${cur.length === 1 ? 'post' : 'posts'} in ${span} days.` : `Nothing was posted in the last ${span} days.`, items: [...line('views', (i) => audience(i.metrics)), ...line('likes, comments, shares and saves', (i) => engagement(i.metrics))] },
      { title: 'Did best', items: by.slice(0, 4).filter(([, v]) => v > 1).map((x) => show(x)) },
      { title: 'Did worst, and what differs', items: slow.map((x) => show(x, patternOf(x[0].text) === 'plain' && best ? `. It opens with a plain statement; your ${PATTERN[best.pattern].toLowerCase()} openings do better` : [...x[0].text.split('\n')[0]].length > 80 ? '. Its first line is long' : '')) },
      { title: 'What works for you', note: l.patterns.length ? '' : `Needs more of your own posts with view counts; there are ${l.from}.`, items: [...l.patterns.filter((p) => p.lift > 1.05).map((p) => ({ title: PATTERN[p.pattern], why: `${p.lift.toFixed(1)}× usual, from ${p.posts} posts` })), ...l.lengths.slice(0, 1).map((p) => ({ title: `First lines of ${p.name.toLowerCase()}`, why: `${p.lift.toFixed(1)}× usual, from ${p.posts} posts` }))] },
      { title: 'Were the scores right?', note: cal.pairs < 10 ? `${cal.ideas} finished ${cal.ideas === 1 ? 'idea has' : 'ideas have'} results so far. This needs about five to say anything.` : `Of ${cal.pairs} pairs of finished ideas, the higher score did better in ${cal.right} (${Math.round((cal.right / cal.pairs) * 100)}%). Half would be chance.`, items: [] },
      { title: 'Try next', items: [...(best ? [{ title: `Open two more with a ${PATTERN[best.pattern].toLowerCase()}`, why: `They do ${best.lift.toFixed(1)}× your usual` }] : []), ...(best ? [{ title: 'Experiment: the same subject twice', why: `Post one with a ${PATTERN[best.pattern].toLowerCase()} opening and one plain, a week apart at the same hour, and compare` }] : []), ...by.slice(0, 1).filter(([, v]) => v >= 1.5).map(([i]) => ({ title: `Make a follow-up to “${i.text.split('\n')[0].slice(0, 60)}”`, why: 'Your strongest post of the period' }))] },
    ]);
  }

  // --- agents -----------------------------------------------------------------------------------
  const readAgent = (r: any): Agent => ({ ...JSON.parse(r.data), id: r.id, channelId: r.channel_id, on: !!r.active, lastAt: r.last_at ? new Date(r.last_at).toISOString() : null, nextAt: r.active && r.next_at ? new Date(r.next_at).toISOString() : null, lastResult: r.last_result });
  const agents = (u: string) => (db.prepare('SELECT * FROM intel_agents WHERE user_id=? ORDER BY rowid').all(u) as any[]).map(readAgent);
  function nextRun(a: Pick<Agent, 'every' | 'hours' | 'time' | 'dow'>, tz: string, from: number): number | null {
    if (a.every === 'manual' || a.every === 'data') return null;
    if (a.every === 'hours') return from + a.hours * HOUR;
    const today = instantToLocal(from, tz).date;
    for (let i = 0; i < 40; i++) { const day = addDays(today, i); if ((a.every === 'week' && dow(day) !== a.dow) || (a.every === 'month' && day.slice(8) !== '01')) continue; const at = localToInstant(day, a.time, tz); if (at > from) return at; }
    return null;
  }
  function saveAgent(u: string, id: string, f: z.infer<typeof AgentZ>) {
    channel(u, f.channelId);
    const { channelId, on, ...data } = f, r = db.prepare('INSERT INTO intel_agents (id,user_id,channel_id,data,active,next_at) VALUES (?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET channel_id=excluded.channel_id, data=excluded.data, active=excluded.active, next_at=excluded.next_at WHERE user_id=excluded.user_id').run(id, u, channelId, JSON.stringify(data), Number(on), nextRun(f, tzOf(u), now()));
    if (!r.changes) throw new Refuse(404, 'Not found');
  }
  async function runAgent(u: string, a: Agent): Promise<string> {
    const c = channel(u, a.channelId), said: string[] = [], push = a.notify, week = Math.floor(now() / (7 * DAY)), local = (r: string) => !a.localOnly || r === c.country, say = (n: number, w: string) => { if (n) said.push(`${n} ${w}${n === 1 ? '' : 's'}`); };
    // one event, one alert: not the search, the headline and the gap about it
    const told = (db.prepare(`SELECT key FROM intel_alerts WHERE user_id=? AND kind IN ('trend','gap') AND at>?`).all(u, new Date(now() - 3 * DAY).toISOString()) as { key: string }[]).filter((x) => x.key.split(':')[1] === c.id).map((x) => x.key.split(':')), known = (k: string, hot = false) => told.some((x) => sameSubject(x[2], k) && (!hot || x[3] === 'breakout'));
    const good = () => scored(u, c).filter((x) => (x.scores.relevance?.value ?? 0) >= 50 && !x.scores.relevance?.blocked && local(x.topic.region) && suits(c, x.topic));
    if (a.jobs.includes('ideas')) {
      const r = recommend(u, c); say(r.made.length, 'new idea');
      if (a.ai) for (const i of r.made) { try { await write(u, i); } catch (e) { said.push(`scripts stopped: ${(e as Error).message}`); break; } }
    }
    if (a.jobs.includes('trends')) { let n = 0; for (const x of good()) if ((x.scores.opportunity.value ?? 0) >= a.minScore && ['new', 'emerging', 'accelerating', 'breakout', 'resurfacing'].includes(x.scores.stage) && n < 5 && !known(x.topic.key, x.scores.stage === 'breakout') && told.push(['trend', c.id, x.topic.key, x.scores.stage]) && alert(u, { kind: 'trend', key: `trend:${c.id}:${x.topic.key}:${x.scores.stage === 'breakout' ? 'breakout:' : ''}${week}`, title: `${c.name}: “${x.topic.title}” is ${TREND_STAGE[x.scores.stage].name.toLowerCase()}`, body: `${x.scores.viral.parts[0]?.why || ''}. ${x.scores.window.text}.`, url: `/studio/research/discover?topic=${x.topic.id}` }, push && n < 2)) n++; say(n, 'trend'); }
    if (a.jobs.includes('creators')) { const rows = new Map(creatorRows(u).map((r) => [r.id, r])); let n = 0; for (const o of breakouts(u)) { const r = rows.get(o.post.creatorId)!, ch = JSON.parse(r.channels) as string[]; if (o.multiple < a.minMultiple || now() - o.post.at > 14 * DAY || (ch.length && !ch.includes(c.id)) || n >= 5) continue; if (alert(u, { kind: 'outlier', key: `outlier:${o.post.creatorId}:${o.post.remoteId}`, title: `${r.name} has a ${Math.floor(o.multiple)}× post`, body: o.post.title, url: `/studio/research/creators?id=${r.id}` }, push && n < 2)) n++; } say(n, 'breakout post'); }
    if (a.jobs.includes('gaps')) { let n = 0; for (const g of findGaps(c, scored(u, c).filter((x) => local(x.topic.region) && suits(c, x.topic)), [], now())) if (g.score >= a.minScore && n < 3 && !known(topicKey(g.title)) && told.push(['gap', c.id, topicKey(g.title)]) && alert(u, { kind: 'gap', key: `gap:${c.id}:${topicKey(g.title)}:${week}`, title: `${c.name}: an opening on “${g.title}”`, body: g.why, url: g.topicId ? `/studio/research/discover?topic=${g.topicId}` : '/studio/research/discover?show=gaps' }, push && n < 1)) n++; say(n, 'gap'); }
    if (a.jobs.includes('declines')) { const by = new Map(scored(u, c).map((x) => [x.topic.key, x])); let n = 0; for (const i of ideas(u)) { if (i.channelId !== c.id || !i.score || ['discovered', 'scheduled', 'published', 'analysis'].includes(i.stage)) continue; const x = by.get(topicKey(i.subject)), soon = i.score.until && Date.parse(i.score.until) - now() < 12 * HOUR && Date.parse(i.score.until) > now(), gone = x && ['declining', 'saturated'].includes(x.scores.stage) && !['declining', 'saturated'].includes(i.score.stage || ''); if ((soon || gone) && alert(u, { kind: 'stale', key: `stale:${i.id}:${gone ? 'gone' : 'soon'}`, title: gone ? `“${i.subject}” is ${TREND_STAGE[x!.scores.stage].name.toLowerCase()}` : `“${i.subject}” won’t wait long`, body: gone ? 'Interest is falling. Find a new angle, or let this one go.' : `${i.score.window}. It’s still in ${i.stage}.`, url: `/studio/research/ideas/${i.id}` }, push)) n++; } say(n, 'idea going stale'); }
    if (a.jobs.includes('report')) { const r = daily(u, c), top = r.sections[0].items[0]; alert(u, { kind: 'report', key: `report:${r.id}`, title: `${c.name}: today’s research is ready`, body: top ? `Best opening: ${top.title}` : 'Nothing new fits today.', url: '/studio/research' }, push); said.push('a daily report'); }
    if (a.jobs.includes('performance')) { const kind = a.every === 'month' ? 'monthly' : 'weekly', r = performance(u, c, kind); alert(u, { kind: 'report', key: `report:${r.id}`, title: `${c.name}: your ${kind} results are ready`, body: r.sections[0]?.note || '', url: `/studio/research/reports/${r.id}` }, push); said.push(`a ${kind} report`); }
    const text = said.length ? said.join(', ') : 'Nothing new';
    db.prepare('UPDATE intel_agents SET last_at=?, last_result=? WHERE id=?').run(now(), text.slice(0, 300), a.id);
    return text;
  }

  // --- background -------------------------------------------------------------------------------
  const failed = (e: unknown) => console.error('[margin] research check failed', (e as Error).message), fresh = new Set<string>();
  let going = false, tidyAt = 0;
  function tidy() {
    if (now() - tidyAt < 12 * HOUR) return;
    tidyAt = now();
    for (const { id: u } of db.prepare('SELECT DISTINCT user_id AS id FROM intel_channels').all() as { id: string }[]) {
      const keep = now() - prefs(u).keepDays * DAY;
      db.prepare('DELETE FROM intel_topics WHERE user_id=? AND last_at<?').run(u, keep);
      db.prepare('DELETE FROM intel_topics WHERE user_id=? AND id NOT IN (SELECT id FROM intel_topics WHERE user_id=? ORDER BY last_at DESC LIMIT 3000)').run(u, u);
      db.prepare('DELETE FROM intel_sounds WHERE user_id=? AND last_at<?').run(u, now() - 21 * DAY);
      db.prepare(`DELETE FROM intel_creators WHERE user_id=? AND via='found' AND ok_at<?`).run(u, now() - 30 * DAY);
      db.prepare('DELETE FROM intel_posts WHERE checked_at<? AND creator_id IN (SELECT id FROM intel_creators WHERE user_id=?)').run(keep, u);
      db.prepare(`UPDATE intel_ideas SET stage='dismissed' WHERE user_id=? AND stage='discovered' AND updated_at<?`).run(u, new Date(now() - 5 * DAY).toISOString()); // never picked up, and trends move on
      db.prepare(`UPDATE intel_ideas SET data='{}' WHERE user_id=? AND stage='dismissed' AND updated_at<? AND data<>'{}'`).run(u, new Date(now() - 2 * DAY).toISOString()); // only the subject stays, so it isn't suggested again
      db.prepare(`DELETE FROM intel_ideas WHERE user_id=? AND stage='dismissed' AND updated_at<?`).run(u, new Date(now() - 70 * DAY).toISOString());
      db.prepare('DELETE FROM intel_alerts WHERE user_id=? AND (at<? OR id NOT IN (SELECT id FROM intel_alerts WHERE user_id=? ORDER BY id DESC LIMIT 400))').run(u, new Date(now() - 30 * DAY).toISOString(), u);
      db.prepare(`DELETE FROM intel_reports WHERE user_id=? AND created_at<(CASE kind WHEN 'daily' THEN ? ELSE ? END)`).run(u, new Date(now() - 45 * DAY).toISOString(), new Date(now() - 400 * DAY).toISOString());
      const words = new Set(channels(u).flatMap((c) => c.keywords.map(topicKey))); for (const h of db.prepare('SELECT key FROM intel_history WHERE user_id=? AND read_at<?').all(u, now() - 10 * DAY) as { key: string }[]) if (!words.has(h.key)) db.prepare('DELETE FROM intel_history WHERE user_id=? AND key=?').run(u, h.key);
      follow(u);
    }
    // after two days, one reading in six hours is plenty
    db.prepare('DELETE FROM intel_points WHERE at<? AND EXISTS (SELECT 1 FROM intel_points b WHERE b.topic_id=intel_points.topic_id AND b.source=intel_points.source AND b.at>intel_points.at AND b.at/21600000=intel_points.at/21600000)').run(now() - 2 * DAY);
    db.prepare('DELETE FROM intel_headlines WHERE at<?').run(now() - 6 * DAY);
    // YouTube: public figures may be kept for 30 days at most
    const month = now() - 29 * DAY, tubes = `SELECT id FROM intel_creators WHERE platform='youtube' AND via='api'`;
    db.prepare(`DELETE FROM intel_posts WHERE checked_at<? AND creator_id IN (${tubes})`).run(month); db.prepare(`DELETE FROM intel_post_points WHERE at<? AND creator_id IN (${tubes})`).run(month); db.prepare(`DELETE FROM intel_creator_days WHERE date<? AND creator_id IN (${tubes})`).run(new Date(month).toISOString().slice(0, 10)); db.prepare(`UPDATE intel_creators SET followers=NULL WHERE ok_at<? AND platform='youtube' AND via='api'`).run(month);
    db.prepare('DELETE FROM intel_usage WHERE day<?').run(new Date(now() - 400 * DAY).toISOString().slice(0, 10));
    version++;
  }
  /** the next single thing worth doing; false when there's nothing */
  async function step(): Promise<boolean> {
    const s = db.prepare('SELECT s.* FROM intel_sources s WHERE s.active=1 AND s.next_at<=? AND EXISTS (SELECT 1 FROM intel_channels c WHERE c.user_id=s.user_id) ORDER BY s.next_at LIMIT 1').get(now()) as SourceRow | undefined;
    if (s) { await readSource(s); return true; }
    const c = db.prepare(`SELECT * FROM intel_creators WHERE via='api' AND next_at<=? ORDER BY next_at LIMIT 1`).get(now()) as CreatorRow | undefined;
    if (c) { await readCreator(c); return true; }
    const a = db.prepare('SELECT * FROM intel_agents WHERE active=1 AND next_at IS NOT NULL AND next_at<=? ORDER BY next_at LIMIT 1').get(now()) as any;
    if (a) { const g = readAgent(a); db.prepare('UPDATE intel_agents SET next_at=? WHERE id=?').run(nextRun(g, tzOf(a.user_id), now()), a.id); await runAgent(a.user_id, g).catch(failed); return true; }
    const e = (db.prepare(`SELECT * FROM intel_agents WHERE active=1 AND json_extract(data,'$.every')='data' AND (last_at IS NULL OR last_at<=?) ORDER BY last_at`).all(now() - 30 * MIN) as any[]).find((x) => fresh.has(x.user_id));
    if (e) { await runAgent(e.user_id, readAgent(e)).catch(failed); return true; }
    fresh.clear();
    return nextLook();
  }
  async function drain(max: number): Promise<number> {
    if (going) return 0;
    going = true; let n = 0;
    try { tidy(); while (n < max && await step()) n++; } finally { going = false; }
    return n;
  }
  const start = (everyMs = 20_000) => setInterval(() => { drain(3).catch(failed); }, everyMs);

  // --- notes, tasks and posts ---------------------------------------------------------------------
  const run = (u: string, ops: Parameters<typeof applyWithRules>[2]) => { const bad = applyWithRules(db, u, ops, tzOf(u)).find((r) => !r.ok); if (bad) throw new Refuse(400, bad.error === 'forbidden' ? 'Not found' : 'That couldn’t be saved.'); };
  const alive = (u: string, kind: 'note' | 'task' | 'project', id: string | null) => { const r = id ? getRecord(db, u, kind, id) : undefined; return r && !r.deletedAt ? r : undefined; };
  function toNote(u: string, title: string, md: string, tags: string[]): string { const id = makeId('n_'); run(u, [newOp('put', { kind: 'note', id, fields: { title: title.slice(0, 300), blocks: markdownToBlocks(md).blocks, tags } })]); return id; }
  function ideaNote(u: string, i: Idea) { if (alive(u, 'note', i.noteId)) return i; return putIdea(u, { ...i, noteId: toNote(u, i.title, briefMarkdown(i), ['content']) }); }
  function ideaTask(u: string, i: Idea, date: string | null) {
    if (alive(u, 'task', i.taskId)) { if (date) run(u, [newOp('put', { kind: 'task', id: i.taskId!, fields: { date } })]); return putIdea(u, { ...i, due: date ?? i.due }); }
    const c = channel(u, i.channelId), project = alive(u, 'project', c.projectId), id = makeId('t_');
    run(u, [newOp('put', { kind: 'task', id, fields: { title: `Make: ${i.title}`, description: `${i.brief.concept}\n${i.brief.why}`.trim(), date: date ?? i.due ?? null, deadline: i.publishOn && i.publishOn >= (date ?? i.due ?? '') ? i.publishOn : null, projectId: project?.id ?? null, labels: ['content'] } })]);
    return putIdea(u, { ...i, taskId: id, due: date ?? i.due });
  }
  function ideaPost(u: string, i: Idea) {
    if (i.postId && db.prepare('SELECT 1 FROM social_posts WHERE id=? AND user_id=?').get(i.postId, u)) return i;
    const c = channel(u, i.channelId), mine = new Set(d.accounts.rows(u).map((a) => a.id)), day = i.publishOn && localToInstant(i.publishOn, '18:00', tzOf(u)) > now() ? new Date(localToInstant(i.publishOn, '18:00', tzOf(u))).toISOString() : null;
    const post = d.engine.save(u, crypto.randomUUID(), { ...emptySocial(), text: i.brief.caption || i.brief.hooks[0] || i.title, title: i.title.slice(0, 100), tags: i.brief.hashtags, accounts: c.accounts.filter((a) => mine.has(a)) }, { kind: 'draft', at: day }, tzOf(u), null);
    return putIdea(u, { ...i, postId: post.id });
  }

  // --- everything the app needs at once --------------------------------------------------------------
  function all(u: string) {
    const list = ai.list(), l = ai.limits();
    return {
      channels: channels(u), ideas: ideas(u), agents: agents(u), sources: sources(u), alerts: alerts(u), prefs: prefs(u),
      reports: reports(u).map((r, i) => (i < 12 ? r : { ...r, sections: [] })), creators: creators(u), sounds: sounds(u), owner: d.isOwner(u),
      ai: { providers: list.map((p) => ({ ...p, base: d.isOwner(u) ? p.base : '' })), limits: l, spent: ai.spent(), estimate: ai.estimate() }, usage: ai.usage(u), accuracy: accuracy(u), calibration: calibration(ideas(u)),
      // connected accounts that no channel looks after yet
      suggestions: (() => { const taken = new Set(channels(u).flatMap((c) => c.accounts)), by = new Map<string, { name: string; accounts: string[] }>(); for (const a of d.accounts.rows(u)) if (!taken.has(a.id)) { const k = a.name.toLowerCase().replace(/[^\p{L}\p{N}]/gu, ''), x = by.get(k) || { name: a.name, accounts: [] }; x.accounts.push(a.id); by.set(k, x); } return [...by.values()]; })(),
    };
  }

  // --- routes ------------------------------------------------------------------------------------------
  function routes(does: (go: (req: Request, u: string) => unknown) => (req: Request, res: Response) => unknown, json: RequestHandler) {
    const r = Router(), slow = rateLimit(60, 10 * MIN), writing = rateLimit(40, HOUR), ownerOnly = (u: string) => { if (!d.isOwner(u)) throw new Refuse(403, 'Only the owner of this Margin server can change this.'); }, pick = (u: string, id: unknown) => (typeof id === 'string' && id ? channel(u, id) : null);
    r.get('/', does((_q, u) => { follow(u); return all(u); }));
    r.put('/channels/:id', json, does((q, u) => { saveChannel(u, Id.parse(q.params.id), ChannelZ.parse(q.body)); return all(u); }));
    r.delete('/channels/:id', does((q, u) => { db.prepare('DELETE FROM intel_channels WHERE id=? AND user_id=?').run(q.params.id, u); version++; return all(u); }));
    r.get('/discover', does((q, u) => {
      const c = pick(u, q.query.channel), list = scored(u, c), known = history(u);
      return { topics: list.slice(0, 400).map(({ topic: t, scores }) => ({ ...t, readings: t.readings.slice(-24), scores, outlook: (() => { const f = forecastOf(u, known.get(t.key)); return f ? { direction: f.direction, evergreen: f.evergreen, season: f.season } : null; })() })), gaps: c ? findGaps(c, list, [...lifts(ownItems(u))].map(([item, lift]) => ({ item, lift })), now()) : [], total: list.length };
    }));
    r.get('/topics/:id', does((q, u) => {
      const c = pick(u, q.query.channel), t = topics(u, 120).find((x) => x.id === q.params.id);
      if (!t) throw new Refuse(404, 'That subject has dropped off. Margin keeps them for a few months.');
      const s = scored(u, c).find((x) => x.topic.id === t.id) || { topic: t, scores: scoreTopic(t, { now: now(), headlines: null, elsewhere: [], rivals: null, rivalBest: null }, c) }, h = history(u).get(t.key);
      return { topic: t, scores: s.scores, history: h ? { title: h.title, project: h.project, langs: JSON.parse(h.langs), days: unpack(h.days).slice(-90), error: h.error, readAt: new Date(h.read_at).toISOString() } : null, forecast: forecastOf(u, h), related: recentHeadlines(u, now() - 3 * DAY).filter((x) => mentions(x.words, t.title)).slice(0, 10).map(({ words: _w, ...x }) => x) };
    }));
    r.post('/topics/:id/look', slow, does(async (q, u) => { const t = topics(u, 120).find((x) => x.id === q.params.id); if (!t) throw new Refuse(404, 'Not found'); const m = /^https:\/\/((?:en|tl|ceb)\.wikipedia)\.org\/wiki\/(.+)$/.exec(t.seen.find((s) => s.source === 'wikipedia')?.url || ''); await lookUp(u, t.title, m ? { project: m[1], title: decodeURIComponent(m[2]).replace(/_/g, ' ') } : undefined).catch((e) => { throw new Refuse(502, e instanceof FetchProblem && e.status === 429 ? 'Wikipedia asked Margin to slow down. Try again in a few minutes.' : 'Wikipedia didn’t answer. Try again later.'); }); }));

    // creators
    r.get('/posts', does((q, u) => { const rows = creatorRows(u), id = typeof q.query.creator === 'string' ? q.query.creator : null, by = new Map(rows.map((x) => [x.id, x])); const open = rows.filter((x) => !raw(x) && (!id || x.id === id)).map((x) => x.id), shut = rows.filter((x) => raw(x) && (!id || x.id === id)).map((x) => x.id); return { outliers: open.length ? outliers(posts(u, open), now(), (k) => by.get(k)?.followers ?? null).slice(0, 400) : [], posts: posts(u, id ? [id] : shut).slice(0, 300).map((p) => ({ ...p, points: p.points.slice(-20) })) }; }));
    r.post('/creators', slow, json, does(async (q, u) => { const b = z.object({ who: S.trim().min(2).max(300), platform: PlatformZ.nullable(), channels: z.array(Id).max(20) }).parse(q.body); await addCreator(u, b.who, b.platform, b.channels); return all(u); }));
    r.put('/creators/:id', json, does((q, u) => { const b = z.object({ channels: z.array(Id).max(20) }).parse(q.body); creatorRow(u, q.params.id); db.prepare('UPDATE intel_creators SET channels=? WHERE id=?').run(JSON.stringify(b.channels), q.params.id); version++; return all(u); }));
    r.post('/creators/:id/read', slow, does(async (q, u) => { const c = creatorRow(u, q.params.id); if (c.via !== 'api') throw new Refuse(400, 'These numbers came from a file. Import a newer one.'); if (c.ok_at && now() - c.ok_at < 5 * MIN) return all(u); await readCreator(c); return all(u); }));
    r.delete('/creators/:id', does((q, u) => { db.prepare('DELETE FROM intel_creators WHERE id=? AND user_id=?').run(q.params.id, u); version++; return all(u); }));
    r.post('/seen', slow, json, does((q, u) => { const b = z.object({ platform: z.enum(BROUGHT), region: Region, kind: z.enum(['subjects', 'sounds']), text: S.min(2).max(40_000) }).parse(q.body), l = parseSeen(b.text); if (!l.length) throw new Refuse(400, 'Nothing could be read. Put one on each line.'); const r = bringTrends(u, b.platform, b.region, 'you', b.kind === 'subjects' ? { subjects: l } : { sounds: l.map((x) => ({ ...splitSound(x.title), url: x.url })) }); return { ...all(u), added: r.subjects + r.sounds }; }));
    r.delete('/sounds/:id', does((q, u) => { db.prepare('DELETE FROM intel_sounds WHERE id=? AND user_id=?').run(q.params.id, u); return all(u); }));
    r.post('/import', slow, json, does((q, u) => { const b = z.object({ text: S.min(5).max(1_900_000), channels: z.array(Id).max(20), note: Str(200).default(''), platform: PlatformZ.nullable().default(null) }).parse(q.body); let x: ReturnType<typeof parseImport>; try { x = parseImport(b.text); } catch { throw new Refuse(400, 'That file couldn’t be read. Use CSV, or a JSON list.'); } if (!x.posts.length) throw new Refuse(400, `No usable rows. Each needs a creator, a title or link, a date, and views or likes.${x.columns.length ? ` Found: ${x.columns.join(', ')}.` : ''}`); const ok = x.posts.map((p) => ({ ...p, platform: p.platform ?? b.platform })).filter((p) => p.platform); if (!ok.length) throw new Refuse(400, 'Nothing in that file says which platform it’s from. Choose one and import again.'); const n = importPosts(u, ok, b.channels, b.note || `Imported ${todayOf(u)}`); return { ...all(u), imported: ok.length, skipped: x.skipped + x.posts.length - ok.length, creatorsAdded: n }; }));

    // YouTube's own lists: kept in memory for an hour, never scored
    const shelf = new Map<string, { at: number; v: unknown }>(), hour = async (key: string, go: () => Promise<unknown>) => { const c = shelf.get(key); if (c && now() - c.at < HOUR) return c.v; const v = await go(); if (shelf.size > 30) shelf.clear(); shelf.set(key, { at: now(), v }); return v; };
    r.get('/youtube/popular', slow, does(async (q, u) => { const b = z.object({ region: Region, category: S.regex(/^\d{0,3}$/).default('') }).parse(q.query); return { videos: await hour(`${u}|p|${b.region}|${b.category}`, () => lookup.youtubePopular(u, b.region === 'world' ? 'US' : b.region, b.category, spendYt(u))) }; }));
    r.get('/youtube/search', slow, does(async (q, u) => { const b = z.object({ q: S.trim().min(2).max(100), region: Region.default('world'), days: z.coerce.number().int().min(0).max(3650).default(30), length: z.enum(['any', 'short', 'medium', 'long']).default('any'), order: z.enum(['viewCount', 'relevance', 'date']).default('viewCount') }).parse(q.query), used = (db.prepare(`SELECT COALESCE(SUM(calls),0) AS n FROM intel_usage WHERE provider='youtube-search' AND day=?`).get(iso().slice(0, 10)) as { n: number }).n; if (used >= 90) throw new Refuse(429, 'YouTube allows 100 searches a day, and today’s are nearly gone. Try again tomorrow.'); return { videos: await hour(`${u}|s|${JSON.stringify(b)}`, () => lookup.youtubeSearch(u, b, now(), spendYt(u), () => ai.note(u, 'youtube-search', { units: 1 }))), left: 90 - used - 1 }; }));
    r.post('/link', slow, json, does(async (q, u) => { const url = safeUrl(z.object({ url: S.max(2000) }).parse(q.body).url); if (!url) throw new Refuse(400, 'Paste the whole link, starting with https://'); return { found: await lookup.link(u, url, spendYt(u)) }; }));

    // ideas
    r.post('/ideas', json, does((q, u) => {
      const b = z.object({ channelId: Id, topicId: S.max(150).optional(), subject: Str(300).optional(), why: Str(1000).optional(), refs: z.array(z.object({ title: Str(300), url: S.url().max(1000), source: Str(100).optional() })).max(8).optional() }).parse(q.body), c = channel(u, b.channelId), x = b.topicId ? [...scored(u, c), ...steady(u, c)].find((y) => y.topic.id === b.topicId) : null;
      if (!x && !b.subject) throw new Refuse(400, 'Say what the idea is about.');
      const had = x && ideas(u).find((i) => i.channelId === c.id && topicKey(i.subject) === x.topic.key), i = had || (x ? putIdea(u, { ...fromTopic(u, c, x, b.why), stage: 'shortlisted' }, x.topic.key) : putIdea(u, blank(c, b.subject!, { stage: 'shortlisted', brief: buildBrief(b.subject!, c, { why: b.why, refs: b.refs, approaches: learned(u, c).approaches, publish: bestSlot(u, c) }) })));
      return { ...all(u), idea: had?.stage === 'discovered' ? putIdea(u, { ...had, stage: 'shortlisted' }) : i };
    }));
    r.put('/ideas/:id', json, does((q, u) => {
      const b = IdeaZ.parse(q.body), old = idea(u, q.params.id); if (b.channelId) channel(u, b.channelId);
      const { brief, ...rest } = b, kept = brief ? { ...old.brief, ...mergeBrief(old.brief, brief), ...Object.fromEntries(Object.entries(brief).filter(([k, v]) => k in old.brief && (v === '' || (Array.isArray(v) && !v.length)))), ...z.object({ lang: S.max(20), format: z.enum(['video', 'image', 'carousel', 'text']), seconds: z.number().int().min(0).max(7200), platform: PlatformZ }).partial().parse({ lang: brief.lang, format: brief.format, seconds: brief.seconds, platform: brief.platform }) } : old.brief;
      const i = putIdea(u, { ...old, ...rest, brief: Object.fromEntries(Object.entries(kept).map(([k, v]) => [k, v === undefined ? (old.brief as any)[k] : v])) as unknown as Idea['brief'] });
      if (b.due !== undefined && alive(u, 'task', i.taskId)) run(u, [newOp('put', { kind: 'task', id: i.taskId!, fields: { date: i.due } })]);
      return { ...all(u), idea: i };
    }));
    r.delete('/ideas/:id', does((q, u) => { idea(u, q.params.id); db.prepare(`UPDATE intel_ideas SET stage='dismissed', updated_at=? WHERE id=? AND user_id=?`).run(iso(), q.params.id, u); return all(u); }));
    r.post('/ideas/:id/restore', does((q, u) => { db.prepare(`UPDATE intel_ideas SET stage='shortlisted', updated_at=? WHERE id=? AND user_id=? AND stage='dismissed' AND data<>'{}'`).run(iso(), q.params.id, u); return all(u); }));
    r.post('/ideas/:id/note', does((q, u) => { const i = ideaNote(u, idea(u, q.params.id)); return { ...all(u), idea: i }; }));
    r.post('/ideas/:id/task', json, does((q, u) => { const i = ideaTask(u, idea(u, q.params.id), z.object({ date: Day.nullable().default(null) }).parse(q.body || {}).date); return { ...all(u), idea: i }; }));
    r.post('/ideas/:id/post', does((q, u) => { const i = ideaPost(u, idea(u, q.params.id)); return { ...all(u), idea: i }; }));
    r.post('/ideas/:id/copy', json, does((q, u) => { const b = z.object({ channelId: Id.optional(), kind: z.enum(REPURPOSE.map((x) => x.id) as [RepurposeKind, ...RepurposeKind[]]).optional() }).parse(q.body || {}), i = idea(u, q.params.id), c = channel(u, b.channelId || i.channelId); const made = b.kind ? repurpose(i, c, b.kind).map((x) => putIdea(u, blank(c, i.subject, { ...x, stage: 'shortlisted', parentId: i.id, score: i.score, by: 'rules' }))) : [putIdea(u, { ...blank(c, i.subject, { title: i.title, stage: 'shortlisted', parentId: i.id, score: i.score, notes: i.notes }), brief: c.id === i.channelId ? i.brief : { ...buildBrief(i.subject, c, { refs: i.brief.refs, why: `Adapted from ${channel(u, i.channelId).name}` }), check: i.brief.check } })]; return { ...all(u), made: made.map((x) => x.id) }; }));
    r.post('/ideas/:id/write', writing, does(async (q, u) => { const x = await write(u, idea(u, q.params.id)); return { ...all(u), ...x }; }));
    r.post('/recommend', slow, json, does((q, u) => { const b = z.object({ channelId: Id }).parse(q.body), x = recommend(u, channel(u, b.channelId)); return { ...all(u), made: x.made.map((i) => i.id), note: x.note }; }));
    r.post('/lines', writing, json, does(async (q, u) => { const b = z.object({ channelId: Id, subject: S.trim().min(2).max(300), kind: z.enum(['hooks', 'titles', 'thumbnail text', 'captions', 'descriptions', 'calls to action', 'search keywords', 'hashtags']), lang: S.max(20) }).parse(q.body), c = channel(u, b.channelId), x = await ai.ask(u, { maxTokens: 1500, schema: { type: 'object', required: ['lines'], properties: { lines: { type: 'array', items: { type: 'object', properties: { text: { type: 'string' }, approach: { type: 'string' }, why: { type: 'string' } } } } } }, system: `You write short lines for one creator’s social media. ${RULES} No em dashes.`, prompt: `${channelFacts(c)}\n\nWrite 10 different ${b.kind} about: ${b.subject}\nLanguage: ${b.lang}. Use a different creative approach for each, name it, and say in one sentence why it may appeal to this audience. Nothing misleading.` }), L = z.array(z.object({ text: S.max(2000), approach: S.max(100).default(''), why: S.max(500).default('') })).safeParse(x.data.lines); if (!L.success) throw new SocialError('busy', 'The answer couldn’t be read. Try again.'); return { lines: L.data.slice(0, 12), provider: x.provider, usd: x.usd }; }));

    // agents, reports, alerts, sources, settings
    r.put('/agents/:id', json, does((q, u) => { if (!db.prepare('SELECT 1 FROM intel_agents WHERE id=?').get(q.params.id) && agents(u).length >= 60) throw new Refuse(400, 'You have 60 agents already.'); saveAgent(u, Id.parse(q.params.id), AgentZ.parse(q.body)); return all(u); }));
    r.delete('/agents/:id', does((q, u) => { db.prepare('DELETE FROM intel_agents WHERE id=? AND user_id=?').run(q.params.id, u); return all(u); }));
    r.post('/agents/:id/run', slow, does(async (q, u) => { const a = agents(u).find((x) => x.id === q.params.id); if (!a) throw new Refuse(404, 'Not found'); const said = await runAgent(u, a); return { ...all(u), said }; }));
    r.post('/reports', slow, json, does((q, u) => { const b = z.object({ channelId: Id, kind: z.enum(['daily', 'weekly', 'monthly']) }).parse(q.body), c = channel(u, b.channelId), x = b.kind === 'daily' ? daily(u, c) : performance(u, c, b.kind); return { ...all(u), report: x }; }));
    r.get('/reports/:id', does((q, u) => { const x = reports(u).find((y) => y.id === q.params.id); if (!x) throw new Refuse(404, 'That report isn’t here any more.'); return { report: x }; }));
    r.post('/reports/:id/note', does((q, u) => { const x = reports(u).find((y) => y.id === q.params.id); if (!x) throw new Refuse(404, 'Not found'); const c = channel(u, x.channelId); return { noteId: toNote(u, `${c.name}: ${x.kind} report, ${x.date}`, reportMarkdown(x, c.name).replace(/^# .*\n+/, ''), ['content', 'report']) }; }));
    r.post('/alerts/seen', does((_q, u) => { db.prepare('UPDATE intel_alerts SET seen=1 WHERE user_id=?').run(u); return all(u); }));
    r.put('/sources/:id', json, does((q, u) => { const b = z.object({ on: z.boolean() }).parse(q.body); db.prepare('UPDATE intel_sources SET active=?, next_at=CASE WHEN ? THEN 0 ELSE next_at END, fails=0, error=NULL WHERE id=? AND user_id=?').run(Number(b.on), Number(b.on), q.params.id, u); version++; return all(u); }));
    r.post('/sources', slow, json, does(async (q, u) => { const b = z.object({ url: S.max(2000), name: Str(80), region: Region }).parse(q.body), url = safeUrl(b.url); if (!url) throw new Refuse(400, 'Paste the feed’s whole address, starting with https://'); if (sources(u).filter((s) => s.own).length >= 40) throw new Refuse(400, 'You have 40 feeds of your own already.'); let n = 0; try { n = readFeed(await d.read(url), now()).length; } catch (e) { throw new Refuse(400, e instanceof FetchProblem ? e.message : 'That feed couldn’t be read.'); } if (!n) throw new Refuse(400, 'That feed has no entries.'); addSource(u, { kind: 'news', name: b.name || new URL(url).hostname.replace(/^www\./, ''), region: b.region, url, minutes: 60 }, true); return all(u); }));
    r.delete('/sources/:id', does((q, u) => { db.prepare('DELETE FROM intel_sources WHERE id=? AND user_id=? AND own=1').run(q.params.id, u); version++; return all(u); }));
    r.post('/refresh', slow, does((_q, u) => { db.prepare('UPDATE intel_sources SET next_at=0 WHERE user_id=? AND active=1 AND (ok_at IS NULL OR ok_at<?)').run(u, now() - 20 * MIN); drain(40).catch(failed); return all(u); }));
    r.put('/prefs', json, does((q, u) => { const b = z.object({ regions: z.array(Region).min(1).max(8), keepDays: z.number().int().min(14).max(365), notify: z.boolean() }).parse(q.body), had = prefs(u).regions; db.prepare('INSERT INTO intel_prefs VALUES (?,?) ON CONFLICT(user_id) DO UPDATE SET data=excluded.data').run(u, JSON.stringify(b)); for (const x of b.regions) if (x !== 'world' && !had.includes(x)) for (const s of [googleFor(x), wikipediaFor(x)]) addSource(u, s, false); for (const x of had) if (!b.regions.includes(x)) db.prepare(`UPDATE intel_sources SET active=0 WHERE user_id=? AND region=? AND own=0 AND kind IN ('google','wikipedia')`).run(u, x); version++; return all(u); }));
    r.put('/limits', json, does((q, u) => { ownerOnly(u); const b = z.object({ dayUsd: z.number().min(0).max(100), monthUsd: z.number().min(0).max(1000), ytDerived: z.boolean() }).parse(q.body); ai.setLimits(b satisfies Limits); version++; return all(u); }));
    r.put('/ai/:id', json, does((q, u) => { ownerOnly(u); ai.save(Id.parse(q.params.id), z.object({ name: S.trim().min(1).max(60), base: S.max(500), model: S.trim().min(1).max(150), secret: S.trim().max(600).nullable(), priceIn: z.number().min(0).max(1000), priceOut: z.number().min(0).max(1000), active: z.boolean() }).parse(q.body)); return all(u); }));
    r.delete('/ai/:id', does((q, u) => { ownerOnly(u); ai.remove(q.params.id); return all(u); }));
    return r;
  }

  /** what a connected assistant may do: read the research, and bring back ideas and numbers */
  const assistant = {
    channels, creators, ideas, learned: (u: string, c: Channel) => learned(u, c), breakouts, idea,
    openings: (u: string, c: Channel) => scored(u, c).filter((x) => (x.scores.relevance?.value ?? 0) >= 50 && !x.scores.relevance?.blocked && x.scores.stage !== 'declining'), steady, gaps: (u: string, c: Channel): Gap[] => findGaps(c, scored(u, c), [], now()),
    save(u: string, c: Channel, f: { id?: string; subject: string; title: string; brief: unknown; stage?: IdeaStage; refs?: { title: string; url: string }[] }) { const old = f.id ? idea(u, f.id) : null, base = old || blank(c, f.subject, { title: f.title, stage: f.stage || 'shortlisted', by: 'assistant' }), brief = mergeBrief({ ...base.brief, refs: [...(f.refs || []), ...base.brief.refs.filter((r) => !f.refs?.some((x) => x.url === r.url))].slice(0, 10) }, f.brief); return putIdea(u, { ...base, title: f.title || base.title, brief, by: 'assistant', stage: f.stage || base.stage }); },
    bring: (u: string, list: ImportedPost[], c: string[], note: string) => importPosts(u, list, c, note), bringTrends, sounds, relevance, regions: REGIONS, templates: CHANNEL_TEMPLATES, formats: FORMAT, gapsIn: briefGaps,
  };
  return { routes, start, drain, ai, assistant, ingest, scored, channels, saveChannel, recommend, daily, performance, runAgent, agents, ideas, lookUp, tidy };
}
