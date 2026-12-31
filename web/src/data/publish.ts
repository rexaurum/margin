// Publishing lives on the server, so unlike tasks and notes it needs a connection.

import { useEffect, useSyncExternalStore } from 'react';
import type { Platform, PublishAccount, PublishContent, PublishPost, PublishWhen } from '@margin/shared';
import { account, api, useSync } from './sync';

export interface PublishData { configured: boolean; owner?: boolean; accounts: PublishAccount[]; posts: PublishPost[] }
interface State { data: PublishData | null; error: string | null }

let state: State = { data: null, error: null };
let owner: string | null = null;
const ls = new Set<() => void>();
const set = (s: Partial<State>) => { state = { ...state, ...s }; ls.forEach((l) => l()); };
const keep = <T extends PublishData>(d: T): T => { set({ data: { configured: d.configured, owner: d.owner, accounts: d.accounts, posts: d.posts }, error: null }); return d; };
const send = (path: string, method: string, body?: unknown) => api(`/api/publish${path}`, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });

export const publishing = {
  async load(): Promise<PublishData | undefined> {
    if (!account.token) return;
    if (owner !== account.token) { owner = account.token; set({ data: null, error: null }); } // another account's posts never show
    try { return keep(await api('/api/publish')); } catch (e) { set({ error: navigator.onLine ? (e as Error).message : 'You’re offline. Publishing needs a connection.' }); }
  },
  connect: async (platform: Platform): Promise<string> => (await send('/connect', 'POST', { platform })).url,
  refreshAccounts: async () => keep(await send('/accounts/refresh', 'POST')),
  setBrand: async (id: string, brand: string) => keep(await send(`/accounts/${encodeURIComponent(id)}`, 'PUT', { brand })),
  disconnect: async (id: string) => keep(await send(`/accounts/${encodeURIComponent(id)}`, 'DELETE')),
  save: async (id: string, content: PublishContent, when: PublishWhen, updatedAt: string | null): Promise<PublishPost> => keep(await send(`/posts/${id}`, 'PUT', { content, when, updatedAt })).post,
  again: async (id: string): Promise<PublishPost> => keep(await send(`/posts/${id}/again`, 'POST')).post,
  remove: async (id: string) => keep(await send(`/posts/${id}`, 'DELETE')),

  /** straight from this device to Post for Me's storage; it never touches the Margin server */
  async upload(file: File, onProgress: (part: number) => void, signal: AbortSignal): Promise<{ url: string; name: string }> {
    const { mediaUrl, uploadUrl } = await send('/upload', 'POST');
    await new Promise<void>((ok, no) => {
      const x = new XMLHttpRequest();
      x.open('PUT', uploadUrl);
      x.setRequestHeader('Content-Type', file.type || 'video/mp4');
      x.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
      x.onload = () => (x.status >= 200 && x.status < 300 ? ok() : no(new Error(x.status === 413 ? 'This video is too large for Post for Me.' : 'The upload was refused. Try again.')));
      x.onerror = () => no(new Error('The upload stopped. Check your connection and try again.'));
      x.onabort = () => no(new Error('Upload cancelled.'));
      if (signal.aborted) return no(new Error('Upload cancelled.'));
      signal.addEventListener('abort', () => x.abort());
      x.send(file);
    });
    return { url: mediaUrl, name: file.name.slice(0, 200) };
  },
};

export function usePublish(on = true): State {
  const { lastSyncAt } = useSync();
  const s = useSyncExternalStore((l) => { ls.add(l); return () => ls.delete(l); }, () => state);
  const busy = !!s.data?.posts.some((p) => p.status === 'sending' || p.status === 'processing');
  useEffect(() => { if (on) publishing.load(); }, [on, lastSyncAt]);
  useEffect(() => {
    if (!on) return;
    const again = () => { if (document.visibilityState === 'visible') publishing.load(); };
    const i = setInterval(again, busy ? 10_000 : 60_000);
    document.addEventListener('visibilitychange', again);
    return () => { clearInterval(i); document.removeEventListener('visibilitychange', again); };
  }, [on, busy]);
  return s;
}
