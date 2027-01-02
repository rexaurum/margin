// Content Intelligence in the app. The server does the reading; this keeps the
// last answer on the device too, so saved research can be read offline.

import { useEffect, useSyncExternalStore } from 'react';
import type { Agent, Alert, Channel, CreatorPost, CreatorStats, DayValue, Forecast, Gap, Idea, ImportedPost, Outlier, Platform, Report, RepurposeKind, Sound, SourceKind, Topic, TopicScores } from '@margin/shared';
import { account, api } from './sync';

export interface Creator { id: string; platform: Platform; name: string; handle: string; photo: string | null; url: string | null; followers: number | null; gained: number | null; since: string | null; via: 'api' | 'import' | 'found'; note: string; channels: string[]; okAt: string | null; error: string | null; /** shown exactly as YouTube gives it, nothing worked out */ raw: boolean; stats: CreatorStats | null; posts: number }
export interface Source { id: string; kind: SourceKind; name: string; region: string; url: string; minutes: number; on: boolean; own: boolean; okAt: string | null; nextAt: string; fails: number; error: string | null; found: number | null }
export interface Provider { id: string; name: string; base: string; model: string; priceIn: number; priceOut: number; active: boolean; error: string | null; builtin: boolean }
export interface IntelData {
  channels: Channel[]; ideas: Idea[]; agents: Agent[]; sources: Source[]; alerts: Alert[]; reports: Report[]; creators: Creator[]; sounds: Sound[]; owner: boolean;
  prefs: { regions: string[]; keepDays: number; notify: boolean }; ai: { providers: Provider[]; limits: { dayUsd: number; monthUsd: number; ytDerived: boolean }; spent: { day: number; month: number }; estimate: number | null };
  usage: { day: string; provider: string; calls: number; units: number; tokensIn: number; tokensOut: number; usd: number }[]; accuracy: { checked: number; inside: number; closer: number }; calibration: { pairs: number; right: number; ideas: number }; suggestions: { name: string; accounts: string[] }[];
}
export type FoundTopic = Topic & { scores: TopicScores; outlook: { direction: Forecast['direction']; evergreen: boolean; season: Forecast['season'] } | null };
export interface Discovery { topics: FoundTopic[]; gaps: Gap[]; total: number }
export interface TopicDetail { topic: Topic; scores: TopicScores; history: { title: string | null; project: string | null; langs: string[]; days: DayValue[]; error: string | null; readAt: string } | null; forecast: Forecast | null; related: { title: string; url: string; at: number; source: string }[] }
export interface TubeVideo { remoteId: string; url: string; title: string; at: number; seconds: number | null; thumb: string | null; metrics: { views: number | null; likes: number | null; comments: number | null }; channel: string; channelId: string }

interface State { data: IntelData | null; error: string | null; offline: boolean }
const KEPT = 'margin.research';
let state: State = { data: null, error: null, offline: false }, whose: string | null = null;
const ls = new Set<() => void>(), set = (s: Partial<State>) => { state = { ...state, ...s }; ls.forEach((l) => l()); };
/** who this copy belongs to, without storing the sign-in itself again */
const me = () => account.email || 'me';
const store = (d: IntelData) => { try { localStorage.setItem(KEPT, JSON.stringify({ who: me(), at: Date.now(), d: { ...d, ideas: d.ideas.slice(0, 200), reports: d.reports.slice(0, 6), usage: [], creators: [], ai: { ...d.ai, providers: [] } } })); } catch { /* full, or not allowed: only reading offline is lost */ } };
const kept = (): IntelData | null => { try { const k = JSON.parse(localStorage.getItem(KEPT) || 'null'); return k?.who === me() ? k.d : null; } catch { return null; } };
const keep = <T,>(r: T): T => { const d = r as unknown as IntelData; if (d && Array.isArray(d.channels)) { const next = Object.fromEntries(['channels', 'ideas', 'agents', 'sources', 'alerts', 'reports', 'creators', 'sounds', 'owner', 'prefs', 'ai', 'usage', 'accuracy', 'calibration', 'suggestions'].map((k) => [k, (d as unknown as Record<string, unknown>)[k]])) as unknown as IntelData; set({ data: next, error: null, offline: false }); store(next); } return r; };
const send = (path: string, method = 'GET', body?: unknown) => api(`/api/social/intel${path}`, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
type All = IntelData;
const change = async <T = object>(path: string, method: string, body?: unknown): Promise<All & T> => keep(await send(path, method, body));
const e = encodeURIComponent, q = (o: Record<string, string | number | undefined>) => new URLSearchParams(Object.entries(o).filter((x): x is [string, string] => x[1] !== undefined && x[1] !== '').map(([k, v]) => [k, String(v)])).toString();

export const intel = {
  async load() {
    if (!account.token) { whose = null; try { localStorage.removeItem(KEPT); } catch { /* nothing kept */ } if (state.data) set({ data: null, error: null }); return; }
    if (whose !== account.token) { whose = account.token; set({ data: kept(), error: null, offline: false }); }
    try { keep(await send('')); } catch (x) { set({ error: navigator.onLine ? (x as Error).message : null, offline: !navigator.onLine }); }
  },
  saveChannel: (c: Channel) => { const { id, createdAt: _a, updatedAt: _b, ...f } = c; return change(`/channels/${e(id)}`, 'PUT', f); },
  removeChannel: (id: string) => change(`/channels/${e(id)}`, 'DELETE'),
  discover: (channel: string): Promise<Discovery> => send(`/discover?${q({ channel })}`),
  topic: (id: string, channel: string): Promise<TopicDetail> => send(`/topics/${e(id)}?${q({ channel })}`),
  look: (id: string) => send(`/topics/${e(id)}/look`, 'POST'),
  posts: (creator?: string): Promise<{ outliers: Outlier[]; posts: CreatorPost[] }> => send(`/posts?${q({ creator })}`),
  addCreator: (who: string, platform: Platform | null, channels: string[]) => change('/creators', 'POST', { who, platform, channels }),
  setCreator: (id: string, channels: string[]) => change(`/creators/${e(id)}`, 'PUT', { channels }),
  readCreator: (id: string) => change(`/creators/${e(id)}/read`, 'POST'),
  removeCreator: (id: string) => change(`/creators/${e(id)}`, 'DELETE'),
  importPosts: (text: string, channels: string[], platform: Platform | null, note: string) => change<{ imported: number; skipped: number; creatorsAdded: number }>('/import', 'POST', { text, channels, platform, note }),
  addSeen: (f: { platform: string; region: string; kind: 'subjects' | 'sounds'; text: string }) => change<{ added: number }>('/seen', 'POST', f),
  removeSound: (id: string) => change(`/sounds/${e(id)}`, 'DELETE'),
  popular: (region: string, category: string): Promise<{ videos: TubeVideo[] }> => send(`/youtube/popular?${q({ region, category })}`),
  search: (o: { q: string; region: string; days: number; length: string; order: string }): Promise<{ videos: TubeVideo[]; left: number }> => send(`/youtube/search?${q(o)}`),
  link: (url: string): Promise<{ found: { title: string; author: string; seconds: number | null; thumb: string | null; metrics: Record<string, number | null> | null; from: string } | null }> => send('/link', 'POST', { url }),
  addIdea: (f: { channelId: string; topicId?: string; subject?: string; why?: string; refs?: { title: string; url: string }[] }) => change<{ idea: Idea }>('/ideas', 'POST', f),
  saveIdea: (id: string, f: Partial<Omit<Idea, 'brief'>> & { brief?: Partial<Idea['brief']> }) => change<{ idea: Idea }>(`/ideas/${e(id)}`, 'PUT', f),
  dropIdea: (id: string) => change(`/ideas/${e(id)}`, 'DELETE'),
  restoreIdea: (id: string) => change(`/ideas/${e(id)}/restore`, 'POST'),
  ideaNote: (id: string) => change<{ idea: Idea }>(`/ideas/${e(id)}/note`, 'POST'),
  ideaTask: (id: string, date: string | null) => change<{ idea: Idea }>(`/ideas/${e(id)}/task`, 'POST', { date }),
  ideaPost: (id: string) => change<{ idea: Idea }>(`/ideas/${e(id)}/post`, 'POST'),
  copyIdea: (id: string, f: { channelId?: string; kind?: RepurposeKind }) => change<{ made: string[] }>(`/ideas/${e(id)}/copy`, 'POST', f),
  write: (id: string) => change<{ idea: Idea; provider: string; usd: number }>(`/ideas/${e(id)}/write`, 'POST'),
  recommend: (channelId: string) => change<{ made: string[]; note: string }>('/recommend', 'POST', { channelId }),
  lines: (f: { channelId: string; subject: string; kind: string; lang: string }): Promise<{ lines: { text: string; approach: string; why: string }[]; provider: string; usd: number }> => send('/lines', 'POST', f),
  saveAgent: (a: Agent) => { const { id, lastAt: _a, nextAt: _b, lastResult: _c, ...f } = a; return change(`/agents/${e(id)}`, 'PUT', f); },
  removeAgent: (id: string) => change(`/agents/${e(id)}`, 'DELETE'),
  runAgent: (id: string) => change<{ said: string }>(`/agents/${e(id)}/run`, 'POST'),
  makeReport: (channelId: string, kind: Report['kind']) => change<{ report: Report }>('/reports', 'POST', { channelId, kind }),
  report: (id: string): Promise<{ report: Report }> => send(`/reports/${e(id)}`),
  reportNote: (id: string): Promise<{ noteId: string }> => send(`/reports/${e(id)}/note`, 'POST'),
  seen: () => change('/alerts/seen', 'POST'),
  setSource: (id: string, on: boolean) => change(`/sources/${e(id)}`, 'PUT', { on }),
  addSource: (url: string, name: string, region: string) => change('/sources', 'POST', { url, name, region }),
  removeSource: (id: string) => change(`/sources/${e(id)}`, 'DELETE'),
  refresh: () => change('/refresh', 'POST'),
  setPrefs: (p: IntelData['prefs']) => change('/prefs', 'PUT', p),
  setLimits: (l: IntelData['ai']['limits']) => change('/limits', 'PUT', l),
  saveAi: (id: string, f: { name: string; base: string; model: string; secret: string | null; priceIn: number; priceOut: number; active: boolean }) => change(`/ai/${e(id)}`, 'PUT', f),
  removeAi: (id: string) => change(`/ai/${e(id)}`, 'DELETE'),
};
export type { ImportedPost };
export function useIntel(): State {
  const s = useSyncExternalStore((l) => { ls.add(l); return () => ls.delete(l); }, () => state);
  useEffect(() => { intel.load(); const again = () => { if (document.visibilityState === 'visible') intel.load(); }, i = setInterval(again, 120_000); document.addEventListener('visibilitychange', again); window.addEventListener('online', again); return () => { clearInterval(i); document.removeEventListener('visibilitychange', again); window.removeEventListener('online', again); }; }, []);
  return account.token ? s : { data: null, error: null, offline: false };
}
