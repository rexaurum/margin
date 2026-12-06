import { useSyncExternalStore } from 'react';
import { newOp, type Note, type Op } from '@margin/shared';
import { acceptRemote, getMeta, mem, outbox, setMeta, setSyncTrigger, settings, wipeLocal } from './store';

export type SyncState = 'local' | 'syncing' | 'synced' | 'offline' | 'error' | 'signed-out';
interface Status { state: SyncState; lastSyncAt?: string; message?: string; email?: string; failed: { op: Op; error: string }[] }

let status: Status = { state: 'local', failed: [] };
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
      const failed: Status['failed'] = [];
      for (const r of results) {
        done.add(r.opId);
        if (!r.ok) failed.push({ op: batch.find((b) => b.op.opId === r.opId)!.op, error: r.error });
      }
      if (failed.length) set({ failed: [...status.failed, ...failed] });
      await outbox.remove(done);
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
  set({ email: account.email });
  syncNow();
}

/** records on this device that the server has never seen */
export function unsyncedLocalCount() {
  const fresh = (r: { rev?: number }) => r.rev == null;
  return [...mem.tasks.values()].filter(fresh).length + [...mem.notes.values()].filter(fresh).length + [...mem.projects.values()].filter(fresh).length
    + [...mem.filters.values()].filter(fresh).length + [...mem.templates.values()].filter(fresh).length;
}

export async function signIn(mode: 'login' | 'signup', server: string, email: string, password: string, uploadLocal: boolean) {
  localStorage.setItem('margin.server', server.replace(/\/$/, ''));
  const r = await api(`/api/auth/${mode}`, { method: 'POST', body: JSON.stringify({ email, password, tz: settings.tz, locale: settings.locale }) });
  if (!uploadLocal) await wipeLocal();
  else {
    // upload a snapshot of this device with existing IDs so links survive
    await outbox.clear();
    const ops: Op[] = [];
    for (const p of mem.projects.values()) ops.push(newOp('put', { kind: 'project', id: p.id, fields: strip(p) }));
    for (const n of mem.notes.values()) ops.push(newOp('put', { kind: 'note', id: n.id, fields: strip(n) as Partial<Note> }));
    for (const t of mem.tasks.values()) ops.push(newOp('put', { kind: 'task', id: t.id, fields: strip(t) }));
    for (const f of mem.filters.values()) ops.push(newOp('put', { kind: 'filter', id: f.id, fields: strip(f) }));
    for (const t of mem.templates.values()) ops.push(newOp('put', { kind: 'template', id: t.id, fields: strip(t) }));
    await outbox.enqueue(ops);
  }
  localStorage.setItem('margin.token', r.token);
  import('./push').then((p) => p.refreshPush());
  localStorage.setItem('margin.email', r.user.email);
  await setMeta('rev', 0);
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
  if (!keepData) await wipeLocal();
  set({ state: 'local', email: undefined });
}

export function dismissFailure(i: number) {
  set({ failed: status.failed.filter((_, j) => j !== i) });
}
