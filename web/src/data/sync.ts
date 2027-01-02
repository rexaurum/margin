import { useSyncExternalStore } from 'react';
import { KINDS, newOp, type Op } from '@margin/shared';
import { acceptRemote, getMeta, mem, outbox, type Rejected, setMeta, setSyncTrigger, settings, wipeLocal } from './store';

export type SyncState = 'local' | 'syncing' | 'synced' | 'offline' | 'error' | 'signed-out';
interface Status { state: SyncState; lastSyncAt?: string; message?: string; email?: string }

let status: Status = { state: 'local' };
const ls = new Set<() => void>();
const set = (s: Partial<Status>) => {
  status = { ...status, ...s };
  ls.forEach((l) => l());
};
export function useSync() {
  return useSyncExternalStore((l) => { ls.add(l); return () => ls.delete(l); }, () => status);
}

export const account = {
  get server() { return (localStorage.getItem('margin.server') || '').replace(/\/$/, ''); },
  get token() { return localStorage.getItem('margin.token'); },
  get email() { return localStorage.getItem('margin.email') || undefined; },
};

async function api(path: string, init: RequestInit = {}) {
  const res = await fetch(account.server + path, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(account.token ? { Authorization: `Bearer ${account.token}` } : {}), ...(init.headers || {}) },
  });
  if (res.status === 401 && account.token) {
    set({ state: 'signed-out', message: 'Your session ended. Sign in again to resume sync. Changes stay on this device meanwhile.' });
    throw Object.assign(new Error('unauthorized'), { status: 401 });
  }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(body.error || res.statusText), { status: res.status });
  return body;
}
export { api };

let running = false;
let again = false;
let backoff = 2000;
let timer: ReturnType<typeof setTimeout> | undefined;

export async function syncNow(): Promise<void> {
  if (!account.token) {
    set({ state: 'local' });
    return;
  }
  if (!navigator.onLine) {
    set({ state: 'offline' });
    return;
  }
  if (running) {
    again = true;
    return;
  }
  running = true;
  set({ state: 'syncing' });
  try {
    // push
    for (;;) {
      const batch = outbox.items().slice(0, 100);
      if (!batch.length) break;
      const { results } = await api('/api/sync/push', { method: 'POST', body: JSON.stringify({ ops: batch.map((b) => b.op) }) });
      const done = new Set<string>();
      const refused: Rejected[] = [];
      for (const r of results) {
        done.add(r.opId);
        if (!r.ok) refused.push({ op: batch.find((b) => b.op.opId === r.opId)!.op, error: r.error, at: new Date().toISOString() });
      }
      await outbox.settle(done, refused);
    }
    // pull
    let since = (await getMeta<number>('rev')) || 0;
    for (;;) {
      const page = await api(`/api/sync/pull?since=${since}`);
      if (page.records.length) await acceptRemote(page.records);
      since = page.rev;
      await setMeta('rev', since);
      if (!page.more) break;
    }
    backoff = 2000;
    set({ state: 'synced', lastSyncAt: new Date().toISOString(), message: undefined });
  } catch (e) {
    const err = e as Error & { status?: number };
    if (err.status === 401) return;
    set({ state: navigator.onLine ? 'error' : 'offline', message: navigator.onLine ? `Sync paused: ${err.message}. Retrying.` : undefined });
    clearTimeout(timer);
    timer = setTimeout(syncNow, backoff);
    backoff = Math.min(backoff * 2, 60000);
  } finally {
    running = false;
    if (again) {
      again = false;
      setTimeout(syncNow, 50);
    }
  }
}

let debounce: ReturnType<typeof setTimeout> | undefined;
export function startSync() {
  setSyncTrigger(() => {
    clearTimeout(debounce);
    debounce = setTimeout(syncNow, 600);
  });
  window.addEventListener('online', () => syncNow());
  window.addEventListener('offline', () => set({ state: account.token ? 'offline' : 'local' }));
  document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && syncNow());
  setInterval(() => document.visibilityState === 'visible' && syncNow(), 30000);
  if (account.token && account.email && !localStorage.getItem('margin.owner')) localStorage.setItem('margin.owner', ownerKey(account.server, account.email));
  set({ email: account.email });
  syncNow();
}

/** records on this device that the server has never seen */
export function unsyncedLocalCount() {
  const fresh = (r: { rev?: number }) => r.rev == null;
  return KINDS.reduce((n, k) => n + [...mem.map(k).values()].filter(fresh).length, 0);
}

/** whose data this device holds; it outlives signing out when the data is kept */
const ownerKey = (server: string, email: string) => `${server.replace(/\/$/, '') || location.origin}|${email.trim().toLowerCase()}`;
export const keptFor = () => localStorage.getItem('margin.owner')?.split('|')[1];
export const isOtherAccount = (server: string, email: string) => { const o = localStorage.getItem('margin.owner'); return !!o && o !== ownerKey(server, email); };

export async function signIn(mode: 'login' | 'signup', server: string, email: string, password: string, uploadLocal: boolean) {
  const owner = ownerKey(server, email);
  const before = localStorage.getItem('margin.owner');
  localStorage.removeItem('margin.token'); // an ended session; its queue stays
  localStorage.setItem('margin.server', server.replace(/\/$/, ''));
  const r = await api(`/api/auth/${mode}`, { method: 'POST', body: JSON.stringify({ email, password, tz: settings.tz, locale: settings.locale }) });
  if (before === owner) {
    // same account: carry on from where it stopped and send only what changed here since
  } else if (before || !uploadLocal) {
    await wipeLocal(); // another account's data never mixes in
  } else {
    // First time on this device. Send what the account doesn't have or has an older
    // copy of, with existing IDs so links survive; anything newer there wins.
    const there = new Map<string, string>();
    for (let since = 0; ;) {
      const page = await api(`/api/sync/pull?since=${since}`, { headers: { Authorization: `Bearer ${r.token}` } });
      for (const x of page.records) there.set(`${x.kind}:${x.data.id}`, x.data.updatedAt);
      since = page.rev;
      if (!page.more) break;
    }
    const ops: Op[] = [];
    for (const k of KINDS) for (const x of mem.map(k).values()) {
      const theirs = there.get(`${k}:${x.id}`);
      if (theirs === undefined || x.updatedAt > theirs) ops.push(newOp('put', { kind: k, id: x.id, fields: strip(x), ...(k === 'note' && theirs !== undefined ? { baseRev: x.rev ?? null } : {}) }));
    }
    await outbox.clear();
    await outbox.enqueue(ops);
    await setMeta('rev', 0);
  }
  localStorage.setItem('margin.owner', owner);
  localStorage.setItem('margin.token', r.token);
  localStorage.setItem('margin.email', r.user.email);
  import('./push').then((p) => p.refreshPush());
  set({ email: r.user.email, message: undefined });
  await syncNow();
}
const strip = (r: object) => {
  const { rev: _r, ...rest } = r as { rev?: number };
  return rest as Record<string, unknown>;
};

export async function signOut(keepData: boolean) {
  await (await import('./push')).disablePush().catch(() => {});
  try { await api('/api/auth/logout', { method: 'POST' }); } catch { /* offline is fine */ }
  localStorage.removeItem('margin.token');
  localStorage.removeItem('margin.email');
  localStorage.removeItem('margin.research'); // the copy for reading offline
  if (!keepData) { await wipeLocal(); localStorage.removeItem('margin.owner'); }
  set({ message: undefined, state: 'local', email: undefined });
}
