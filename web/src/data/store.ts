// Local-first store: every change is applied immediately to an in-memory copy,
// persisted to IndexedDB with the op in a durable outbox, then synced when an
// account is connected. The app is fully usable with no account at all.

import { openDB, type IDBPDatabase } from 'idb';
import { useSyncExternalStore } from 'react';
import {
  applyOp, deviceTz, newOp, todayIn, uid,
  habitDayId, instantToLocal, KINDS, planTemplate, type AnyRecord, type Filter, type FocusSession, type Habit, type HabitDay, type Kind, type Note, type Op, type Project, type RecordOf, type Store, type Task, type Template,
} from '@margin/shared';

type Rec = AnyRecord;

class MemStore implements Store {
  tasks = new Map<string, Task>();
  notes = new Map<string, Note>();
  projects = new Map<string, Project>();
  filters = new Map<string, Filter>();
  templates = new Map<string, Template>();
  habits = new Map<string, Habit>();
  habitDays = new Map<string, HabitDay>();
  focus = new Map<string, FocusSession>();
  touched = new Set<string>();
  /** undefined for a record type from a newer version of the app */
  map(kind: Kind): Map<string, Rec> {
    return { task: this.tasks, note: this.notes, project: this.projects, filter: this.filters, template: this.templates, habit: this.habits, habitDay: this.habitDays, focus: this.focus }[kind] as Map<string, Rec>;
  }
  get<K extends Kind>(kind: K, id: string) {
    return this.map(kind).get(id) as RecordOf<K> | undefined;
  }
  put<K extends Kind>(kind: K, rec: RecordOf<K>) {
    const m = this.map(kind);
    if (!m) return;
    m.set(rec.id, rec as Rec);
    this.touched.add(`${kind}:${rec.id}`);
  }
}

export const mem = new MemStore();
let db: IDBPDatabase;
let version = 0;
const listeners = new Set<() => void>();
const emit = () => {
  version++;
  listeners.forEach((l) => l());
};

export const settings = {
  get tz(): string { return localStorage.getItem('margin.tz') || deviceTz(); },
  set tz(v: string) { localStorage.setItem('margin.tz', v); emit(); },
  get locale(): string { return localStorage.getItem('margin.locale') || navigator.language || 'en-AU'; },
  set locale(v: string) { localStorage.setItem('margin.locale', v); emit(); },
  get theme(): string { return localStorage.getItem('margin.theme') || 'system'; },
  set theme(v: string) { localStorage.setItem('margin.theme', v); applyTheme(); emit(); },
};
export function applyTheme() {
  const t = settings.theme;
  document.documentElement.dataset.theme = t === 'system' ? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : t;
}

export async function loadStore() {
  db = await openDB('margin', 1, {
    upgrade(d) {
      d.createObjectStore('records');
      d.createObjectStore('outbox', { keyPath: 'seq', autoIncrement: true });
      d.createObjectStore('meta');
    },
  });
  const keys = await db.getAllKeys('records');
  const vals = await db.getAll('records');
  keys.forEach((k, i) => {
    const [kind] = String(k).split(':');
    mem.put(kind as Kind, vals[i]);
  });
  mem.touched.clear();
  outboxCache = (await db.getAll('outbox')) as OutboxItem[];
  emit();
}

async function persistTouched() {
  const keys = [...mem.touched];
  mem.touched.clear();
  if (!keys.length) return;
  const tx = db.transaction('records', 'readwrite');
  for (const k of keys) {
    const [kind, ...rest] = k.split(':');
    const rec = mem.get(kind as Kind, rest.join(':'));
    if (rec) tx.store.put(rec, k);
  }
  await tx.done;
}

// ---- outbox ---------------------------------------------------------------
export interface OutboxItem { seq?: number; op: Op; inFlight?: boolean }
let outboxCache: OutboxItem[] = [];
export const outbox = {
  items: () => outboxCache,
  async clear() {
    await db.clear('outbox');
    outboxCache = [];
  },
  async enqueue(ops: Op[]) {
    const tx = db.transaction('outbox', 'readwrite');
    for (const op of ops) {
      const item: OutboxItem = { op };
      item.seq = (await tx.store.add({ op })) as number;
      outboxCache.push(item);
    }
    await tx.done;
  },
  async remove(opIds: Set<string>) {
    const tx = db.transaction('outbox', 'readwrite');
    for (const it of outboxCache) if (opIds.has(it.op.opId)) tx.store.delete(it.seq!);
    await tx.done;
    outboxCache = outboxCache.filter((i) => !opIds.has(i.op.opId));
    emit();
  },
};

let onLocalChange: () => void = () => {};
export function setSyncTrigger(fn: () => void) { onLocalChange = fn; }

/** apply a change locally, persist it, queue it for sync */
export function dispatch(op: Op) {
  const r = applyOp(mem, op, { tz: settings.tz });
  // local-only devices keep no outbox; connecting an account uploads a snapshot
  const queue = !!localStorage.getItem('margin.token');
  const item: OutboxItem = { op };
  if (queue) outboxCache.push(item);
  emit();
  (async () => {
    await persistTouched();
    if (queue) {
      item.seq = (await db.add('outbox', { op })) as number;
      onLocalChange();
    }
  })().catch((e) => console.error('persist failed', e));
  return r;
}

/** called by sync with records from the server */
export async function acceptRemote(records: { kind: Kind; data: Rec }[]) {
  for (const r of records) mem.put(r.kind, r.data as never);
  // re-apply changes the server hasn't acknowledged yet
  for (const it of outboxCache) applyOp(mem, it.op, { tz: settings.tz });
  await persistTouched();
  emit();
}

export async function getMeta<T>(key: string): Promise<T | undefined> {
  return db.get('meta', key);
}
export async function setMeta(key: string, v: unknown) {
  await db.put('meta', v, key);
}

export async function wipeLocal() {
  await db.clear('records');
  await db.clear('outbox');
  await db.clear('meta');
  for (const k of KINDS) mem.map(k).clear();
  outboxCache = [];
  emit();
}

// ---- React bindings -------------------------------------------------------
export function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}
export function useVersion() {
  return useSyncExternalStore(subscribe, () => version);
}
export function useData() {
  useVersion();
  return {
    tasks: [...mem.tasks.values()],
    notes: [...mem.notes.values()],
    projects: [...mem.projects.values()],
    filters: [...mem.filters.values()],
    templates: [...mem.templates.values()],
    habits: [...mem.habits.values()],
    habitDays: [...mem.habitDays.values()],
    focus: [...mem.focus.values()],
    tz: settings.tz,
    today: todayIn(settings.tz),
  };
}
export const getTask = (id: string) => mem.tasks.get(id);
export const getNote = (id: string) => mem.notes.get(id);

// ---- convenience actions with undo ------------------------------------------
type Toast = { id: number; text: string; undo?: () => void };
let toasts: Toast[] = [];
const toastListeners = new Set<() => void>();
export function toast(text: string, undo?: () => void) {
  const t = { id: Date.now() + Math.random(), text, undo };
  toasts = [...toasts.slice(-2), t];
  toastListeners.forEach((l) => l());
  setTimeout(() => {
    toasts = toasts.filter((x) => x !== t);
    toastListeners.forEach((l) => l());
  }, 6000);
}
export function useToasts() {
  return useSyncExternalStore((l) => { toastListeners.add(l); return () => toastListeners.delete(l); }, () => toasts);
}
export function dismissToast(id: number) {
  toasts = toasts.filter((t) => t.id !== id);
  toastListeners.forEach((l) => l());
}

export const actions = {
  createTask(fields: Partial<Task>) {
    const id = uid('t_');
    dispatch(newOp('put', { kind: 'task', id, fields: { tz: settings.tz, ...fields } }));
    return id;
  },
  updateTask(id: string, fields: Partial<Task>, label?: string) {
    const before = mem.tasks.get(id);
    if (!before) return;
    const prev: Record<string, unknown> = {};
    for (const k of Object.keys(fields)) prev[k] = (before as any)[k] ?? null;
    dispatch(newOp('put', { kind: 'task', id, fields }));
    if (label) toast(label, () => dispatch(newOp('put', { kind: 'task', id, fields: prev })));
  },
  /** place one task on the calendar (or take it off), with undo */
  schedule(id: string, to: { date: string | null; time: string | null; durationMin?: number }, label: string) {
    const t = mem.tasks.get(id);
    if (!t) return;
    const fields: Partial<Task> = { ...to, ...(to.time ? { tz: settings.tz } : {}) };
    if (to.date && t.recurrence?.mode === 'fixed' && !t.recurrence.anchor && t.date && t.date !== to.date) fields.recurrence = { ...t.recurrence, anchor: t.date };
    const prev: Record<string, unknown> = { snoozedUntil: t.snoozedUntil ?? null };
    for (const k of Object.keys(fields)) prev[k] = (t as any)[k] ?? null;
    dispatch(newOp('put', { kind: 'task', id, fields }));
    toast(label, () => dispatch(newOp('put', { kind: 'task', id, fields: prev })));
  },
  /** move several tasks at once, with one undo */
  reschedule(ids: string[], date: string, label: string) {
    const undo: (() => void)[] = [];
    for (const id of ids) {
      const t = mem.tasks.get(id);
      if (!t || t.date === date) continue;
      const fields: Partial<Task> = { date };
      // only this occurrence moves; the repeat keeps its original rhythm
      if (t.recurrence?.mode === 'fixed' && !t.recurrence.anchor && t.date) fields.recurrence = { ...t.recurrence, anchor: t.date };
      const prev = { date: t.date ?? null, recurrence: t.recurrence ?? null, snoozedUntil: t.snoozedUntil ?? null };
      dispatch(newOp('put', { kind: 'task', id, fields }));
      undo.push(() => dispatch(newOp('put', { kind: 'task', id, fields: prev })));
    }
    if (undo.length) toast(`Moved ${undo.length === 1 ? `“${truncate(mem.tasks.get(ids[0])!.title)}”` : `${undo.length} tasks`} to ${label}`, () => undo.forEach((u) => u()));
  },
  complete(id: string) {
    const t = mem.tasks.get(id);
    if (!t) return;
    const occ = t.date ?? null;
    dispatch(newOp('complete', { id, occurrence: occ }));
    toast(`Completed “${truncate(t.title)}”`, () => dispatch(newOp('reopen', { id: t.recurrence && occ ? `${id}@${occ}` : id })));
  },
  reopen(id: string) {
    dispatch(newOp('reopen', { id }));
  },
  remove(kind: Kind, id: string, title: string) {
    dispatch(newOp('delete', { kind, id }));
    toast(`Moved “${truncate(title)}” to Trash`, () => dispatch(newOp('restore', { kind, id })));
  },
  restore(kind: Kind, id: string) {
    dispatch(newOp('restore', { kind, id }));
  },
  createProject(name: string) {
    const id = uid('p_');
    dispatch(newOp('put', { kind: 'project', id, fields: { name } }));
    return id;
  },
  updateProject(id: string, fields: Partial<Project>, label?: string) {
    const before = mem.projects.get(id);
    if (!before) return;
    const prev: Record<string, unknown> = {};
    for (const k of Object.keys(fields)) prev[k] = (before as any)[k] ?? null;
    dispatch(newOp('put', { kind: 'project', id, fields }));
    if (label) toast(label, () => dispatch(newOp('put', { kind: 'project', id, fields: prev })));
  },
  /** create or change a filter, template or habit */
  save<K extends 'filter' | 'template' | 'habit'>(kind: K, id: string | null, fields: Partial<RecordOf<K>>) {
    const rid = id || uid({ filter: 'f_', template: 'm_', habit: 'h_' }[kind]);
    dispatch(newOp('put', { kind, id: rid, fields: fields as Record<string, unknown> }));
    return rid;
  },
  markHabit(habitId: string, date: string, done: boolean) {
    dispatch(newOp('put', { kind: 'habitDay', id: habitDayId(habitId, date), fields: { habitId, date, done } }));
  },
  /** log time spent; it's added to the task once, whichever device sends it */
  logTime(id: string, taskId: string | null, startedAt: number, minutes: number) {
    if (minutes < 1 || mem.focus.has(id)) return false;
    const t = taskId ? mem.tasks.get(taskId) : undefined;
    dispatch(newOp('put', { kind: 'focus', id, fields: { taskId: t ? taskId : null, title: t?.title, date: instantToLocal(startedAt, settings.tz).date, startedAt: new Date(startedAt).toISOString(), minutes } }));
    return true;
  },
  /** returns the project the tasks went to */
  useTemplate(t: Template, to: { newProject: string } | { projectId: string }, start: string) {
    const fresh = 'newProject' in to;
    const projectId = fresh ? uid('p_') : to.projectId;
    const before = mem.projects.get(projectId);
    const plan = planTemplate(t, { projectId, start, tz: settings.tz, uid, existing: before?.sections || [] });
    dispatch(newOp('put', { kind: 'project', id: projectId, fields: { sections: plan.sections, ...(fresh ? { name: to.newProject, layout: t.layout ?? null } : {}) } }));
    for (const x of plan.tasks) dispatch(newOp('put', { kind: 'task', id: x.id, fields: x.fields as Record<string, unknown> }));
    toast(`Added ${plan.tasks.length} task${plan.tasks.length === 1 ? '' : 's'} from “${truncate(t.name)}”`, () => {
      for (const x of plan.tasks) dispatch(newOp('delete', { kind: 'task', id: x.id }));
      if (fresh) dispatch(newOp('delete', { kind: 'project', id: projectId }));
      else dispatch(newOp('put', { kind: 'project', id: projectId, fields: { sections: before?.sections || [] } }));
    });
    return projectId;
  },
  createNote(fields: Partial<Note> = {}) {
    const id = uid('n_');
    dispatch(newOp('put', { kind: 'note', id, fields: { blocks: [{ id: uid('b_'), type: 'p', text: '' }], ...fields } }));
    return id;
  },
};
const truncate = (s: string) => (s.length > 40 ? s.slice(0, 38) + '…' : s);
