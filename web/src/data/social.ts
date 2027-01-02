// Social Studio lives on the server, because it posts while this device is
// asleep. So unlike tasks and notes it needs a connection.

import { useEffect, useSyncExternalStore } from 'react';
import type { FollowerDay, Platform, SocialAccount, SocialBrand, SocialContent, SocialEvent, SocialItem, SocialMedia, SocialPost, SocialSeries, SocialTemplate } from '@margin/shared';
import { account, api, useSync } from './sync';

export type LibraryItem = SocialMedia & { url: string | null; poster: string | null; got: number; /** it stays in Google Drive */ drive: { link: string | null; batch: string } | null };
export interface StudioData {
  owner: boolean; accounts: SocialAccount[]; posts: SocialPost[]; media: LibraryItem[]; space: { used: number; limit: number; left: number };
  templates: SocialTemplate[]; series: SocialSeries[]; brands: SocialBrand[]; prefs: { onPosted: boolean; onFailed: boolean; xStats: boolean };
  /** platforms that can be connected now */
  ready: Record<Platform, boolean>; ai: boolean; /** has a public https address */ reachable: boolean;
  drive: { ready: boolean; accounts: { id: string; email: string; status: 'ok' | 'reconnect'; error: string | null }[]; /** the last request that finished */ done: string | null };
}
export interface AppSetup { platform: Platform; id: string; set: boolean; options: Record<string, boolean>; redirect: string; hook: string | null; word: string | null }
export type SaveWhen = { kind: 'draft'; at?: string | null } | { kind: 'now' } | { kind: 'at'; at: string };
export interface Writing { captions?: string[]; platforms?: { accountId: string; text: string; tags: string }[]; hashtags?: string[]; title?: string; description?: string; plan?: { date: string; time: string; idea: string; caption: string; why: string }[] }
interface State { data: StudioData | null; error: string | null }

let state: State = { data: null, error: null }, whose: string | null = null;
const ls = new Set<() => void>();
const set = (s: Partial<State>) => { state = { ...state, ...s }; ls.forEach((l) => l()); };
const keep = <T extends StudioData>(d: T): T => { set({ data: d, error: null }); return d; };
const send = (path: string, method = 'GET', body?: unknown) => api(`/api/social${path}`, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
const change = async (path: string, method: string, body?: unknown): Promise<StudioData> => keep(await send(path, method, body));
const at = encodeURIComponent;

export const studio = {
  async load(): Promise<StudioData | undefined> {
    if (!account.token) return void forget();
    if (whose !== account.token) { forget(); whose = account.token; } // another account's posts never show
    try { return keep(await send('')); } catch (e) { set({ error: navigator.onLine ? (e as Error).message : 'You’re offline. Social Studio needs a connection; anything already scheduled still goes out.' }); }
  },
  now: () => state.data,
  save: async (id: string, content: SocialContent, when: SaveWhen, tz: string, updatedAt: string | null): Promise<SocialPost> => keep(await send(`/posts/${id}`, 'PUT', { content, when, tz, updatedAt })).post,
  bulk: (items: { id: string; content: SocialContent; at: string | null; draft?: boolean }[], tz: string) => change('/posts/bulk', 'POST', { items, tz }),
  /** what an assistant prepared goes ahead, exactly as it was shown */
  approve: async (ps: SocialPost[]): Promise<{ approved: string[]; held: { id: string; error: string }[] }> => { const { approved, held, ...d } = await send('/posts/approve', 'POST', { items: ps.map((p) => ({ id: p.id, updatedAt: p.updatedAt })) }); keep(d as StudioData); return { approved, held }; },
  shift: (ids: string[], days: number) => change('/posts/shift', 'POST', { ids, days }),
  move: (p: SocialPost, when: number) => change(`/posts/${at(p.id)}/time`, 'PUT', { at: new Date(when).toISOString(), updatedAt: p.updatedAt }),
  duplicate: async (id: string): Promise<SocialPost> => keep(await send(`/posts/${at(id)}/duplicate`, 'POST')).post,
  retry: (id: string, only: string[] | null, how: 'failed' | 'check' | 'send again') => change(`/posts/${at(id)}/retry`, 'POST', { only, sendAgain: how === 'send again', check: how === 'check' }),
  there: (delivery: string, url: string | null) => change(`/deliveries/${at(delivery)}/there`, 'POST', { url }),
  stop: async (id: string): Promise<number> => { const { late, ...d } = await send(`/posts/${at(id)}/stop`, 'POST'); keep(d as StudioData); return late; },
  remove: (id: string) => change(`/posts/${at(id)}`, 'DELETE'),
  saveTemplate: (id: string, name: string, content: SocialContent) => change(`/templates/${id}`, 'PUT', { name, content }),
  removeTemplate: (id: string) => change(`/templates/${at(id)}`, 'DELETE'),
  saveSeries: (id: string, s: Omit<SocialSeries, 'id' | 'updatedAt'>) => change(`/series/${id}`, 'PUT', s),
  removeSeries: (id: string) => change(`/series/${at(id)}`, 'DELETE'),
  apps: (): Promise<{ apps: AppSetup[]; ai: { set: boolean; model: string; models: string[] } }> => send('/apps'),
  saveApp: (p: Platform | 'ai', id: string, secret: string | null, options: Record<string, boolean>) => change(`/apps/${p}`, 'PUT', { id, secret, options }),
  removeApp: (p: Platform | 'ai') => change(`/apps/${p}`, 'DELETE'),
  connect: async (p: Platform): Promise<string> => (await send(`/connect/${p}`, 'POST')).url,
  drive: (other: boolean): Promise<{ url: string; batch: string }> => send('/drive', 'POST', { other }),
  forgetDrive: (id: string) => change(`/drive/${at(id)}`, 'DELETE'),
  password: (p: Platform, handle: string, password: string) => change(`/password/${p}`, 'POST', { handle, password }),
  setAccount: (id: string, f: { paused?: boolean; brandId?: string | null }) => change(`/accounts/${at(id)}`, 'PUT', f),
  check: (id: string) => change(`/accounts/${at(id)}/check`, 'POST'),
  disconnect: (id: string) => change(`/accounts/${at(id)}`, 'DELETE'),
  saveBrand: (b: SocialBrand) => change(`/brands/${b.id}`, 'PUT', { name: b.name, color: b.color, tags: b.tags }),
  removeBrand: (id: string) => change(`/brands/${at(id)}`, 'DELETE'),
  setPrefs: (p: StudioData['prefs']) => change('/prefs', 'PUT', p),
  setMedia: async (id: string, f: { alt?: string; name?: string; keep?: boolean }) => { const m = await send(`/media/${at(id)}`, 'PATCH', f); patch(m); return m as LibraryItem; },
  removeMedia: async (id: string) => { await send(`/media/${at(id)}`, 'DELETE'); if (state.data) set({ data: { ...state.data, media: state.data.media.filter((m) => m.id !== id) } }); },
  insights: (): Promise<{ items: SocialItem[]; followers: FollowerDay[] }> => send('/insights'),
  refreshInsights: (): Promise<{ items: SocialItem[]; followers: FollowerDay[]; accounts: SocialAccount[] }> => send('/insights/refresh', 'POST'),
  events: async (): Promise<SocialEvent[]> => (await send('/events')).events,
  ask: (task: string, content: SocialContent, hint: string): Promise<Writing> => send('/ai', 'POST', { task, content, hint }),
  async csv() {
    const r = await fetch(`${account.server}/api/social/insights.csv`, { headers: { Authorization: `Bearer ${account.token}` } });
    if (!r.ok) throw new Error('The report couldn’t be made. Try again.');
    const a = document.createElement('a'); a.href = URL.createObjectURL(await r.blob()); a.download = `margin-social-${new Date().toISOString().slice(0, 10)}.csv`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
  },
};
function patch(m: LibraryItem) { if (state.data) set({ data: { ...state.data, media: state.data.media.some((x) => x.id === m.id) ? state.data.media.map((x) => (x.id === m.id ? m : x)) : [m, ...state.data.media] } }); }
/** what someone was still writing. Gone with the rest when they sign out. */
export const unsaved = new Map<string, unknown>();
function forget() { unsaved.clear(); whose = null; if (state.data || state.error) set({ data: null, error: null }); }
export const mediaUrl = (u: string | null) => (u ? account.server + u : null);

export function useStudio(on = true): State {
  const { lastSyncAt } = useSync(), s = useSyncExternalStore((l) => { ls.add(l); return () => ls.delete(l); }, () => state), busy = !!s.data?.posts.some((p) => p.status === 'publishing');
  useEffect(() => { if (on) studio.load(); }, [on, lastSyncAt]);
  useEffect(() => {
    if (!on) return;
    const again = () => { if (document.visibilityState === 'visible') studio.load(); };
    const i = setInterval(again, busy ? 5_000 : 60_000);
    document.addEventListener('visibilitychange', again);
    return () => { clearInterval(i); document.removeEventListener('visibilitychange', again); };
  }, [on, busy]);
  return account.token ? s : { data: null, error: null };
}

// --- uploading --------------------------------------------------------------------
const PIECE = 4 * 1024 * 1024;
interface Still { blob: Blob; width: number; height: number }
const draw = async (src: CanvasImageSource, w: number, h: number, max: number, quality: number): Promise<Blob> => {
  const k = Math.min(1, max / Math.max(w, h)), c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(h * k));
  const g = c.getContext('2d')!; g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(src, 0, 0, c.width, c.height);
  return new Promise((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error('This picture couldn’t be read.'))), 'image/jpeg', quality));
};
/** every platform takes JPEG, so pictures become one here. Redrawing also drops the location a phone records. */
async function picture(f: File): Promise<{ file: Still; small: Blob; poster: Blob }> {
  let b: ImageBitmap;
  try { b = await createImageBitmap(f, { imageOrientation: 'from-image' }); } catch { throw new Error(`${f.name} couldn’t be opened. Save it as a JPG or PNG and try again.`); }
  const k = Math.min(1, 2160 / Math.max(b.width, b.height)), blob = await draw(b, b.width, b.height, 2160, 0.92);
  let small = blob;
  for (const [max, q] of [[2000, 0.85], [1600, 0.8], [1200, 0.75], [900, 0.7]]) { if (small.size <= 950_000) break; small = await draw(b, b.width, b.height, max, q); }
  return { file: { blob, width: Math.round(b.width * k), height: Math.round(b.height * k) }, small, poster: await draw(b, b.width, b.height, 480, 0.75) };
}
/** size, length and a still from a video, as far as this browser can tell */
function look(f: File): Promise<{ width?: number; height?: number; duration?: number; poster?: Blob }> {
  return new Promise((ok) => {
    const v = document.createElement('video'), url = URL.createObjectURL(f); let out: Awaited<ReturnType<typeof look>> = {}, over = false;
    const end = () => { if (over) return; over = true; clearTimeout(t); URL.revokeObjectURL(url); v.removeAttribute('src'); ok(out); };
    const t = setTimeout(end, 8000);
    v.muted = true; v.playsInline = true; v.preload = 'auto'; v.onerror = end;
    v.onloadedmetadata = () => { out = { width: v.videoWidth || undefined, height: v.videoHeight || undefined, duration: Number.isFinite(v.duration) ? v.duration : undefined }; v.currentTime = Math.min(1, (v.duration || 2) / 2); };
    v.onseeked = async () => { try { out.poster = await draw(v, v.videoWidth, v.videoHeight, 480, 0.75); } catch { /* no still */ } end(); };
    v.src = url;
  });
}
const put = (path: string, body: Blob, onPart: (n: number) => void, signal: AbortSignal) => new Promise<{ status: number; data: any }>((ok, no) => {
  const x = new XMLHttpRequest(), stop = () => x.abort();
  x.open('PUT', `${account.server}/api/social/media/${path}`); x.setRequestHeader('Authorization', `Bearer ${account.token}`); x.setRequestHeader('Content-Type', 'application/octet-stream');
  x.upload.onprogress = (e) => onPart(e.loaded);
  x.onload = () => { signal.removeEventListener('abort', stop); let d: any = {}; try { d = JSON.parse(x.responseText); } catch { /* not ours */ } ok({ status: x.status, data: d }); };
  x.onerror = () => { signal.removeEventListener('abort', stop); no(new Error('offline')); }; x.onabort = () => no(new DOMException('Upload cancelled.', 'AbortError')); signal.addEventListener('abort', stop); x.send(body);
});
/** into the library, in pieces: a dropped connection carries on where it stopped */
export async function upload(f: File, onProgress: (part: number) => void, signal: AbortSignal): Promise<LibraryItem> {
  const video = f.type.startsWith('video/') || /\.(mp4|mov|m4v)$/i.test(f.name);
  if (!video && !f.type.startsWith('image/')) throw new Error(`${f.name} isn’t a picture or a video.`);
  if (video && !/mp4|quicktime|m4v/i.test(f.type || f.name)) throw new Error(`${f.name} needs to be an MP4 or MOV video.`);
  const pic = video ? null : await picture(f), info = video ? await look(f) : null, body: Blob = pic ? pic.file.blob : f;
  signal.throwIfAborted();
  const mime = video ? (/quicktime|\.mov$/i.test(f.type || f.name) ? 'video/quicktime' : 'video/mp4') : 'image/jpeg';
  let m: LibraryItem = await send('/media', 'POST', { name: f.name, mime, size: body.size, width: pic?.file.width ?? info?.width, height: pic?.file.height ?? info?.height, duration: info?.duration });
  const extra = async (v: string, b?: Blob) => { if (b) { const r = await put(`${m.id}/variant/${v}`, b, () => {}, signal).catch(() => null); if (r?.status === 200) m = r.data; } };
  try {
    await extra('poster', pic?.poster ?? info?.poster); await extra('small', pic?.small);
    let got = 0, fails = 0;
    while (got < body.size) {
      try {
        const from = got, r = await put(`${m.id}/data?at=${from}`, body.slice(from, from + PIECE), (n) => onProgress(Math.min(1, (from + n) / body.size)), signal);
        if (r.status === 409) { got = r.data.got; if (r.data.ready) break; if (++fails > 8) throw new Error('This upload got stuck. Try again.'); await new Promise((x) => setTimeout(x, 800)); continue; }
        if (r.status !== 200) throw Object.assign(new Error(r.data.error || 'The upload was refused. Try again.'), { final: true });
        m = r.data; got = m.got; fails = 0; onProgress(got / body.size);
      } catch (e) {
        if ((e as Error).name === 'AbortError' || (e as { final?: boolean }).final || ++fails > 8) throw (e as Error).message === 'offline' ? new Error('The connection dropped too many times. Try again when it’s steadier.') : e;
        await new Promise((x) => setTimeout(x, Math.min(15_000, 1000 * 2 ** fails)));
      }
    }
  } catch (e) { send(`/media/${m.id}`, 'DELETE').catch(() => {}); throw e; }
  patch(m);
  return m;
}
