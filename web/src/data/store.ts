// Local-first store: every change is applied immediately to an in-memory copy,
// persisted to IndexedDB with the op in a durable outbox, then synced when an
// account is connected. The app is fully usable with no account at all.

import { openDB, type IDBPDatabase } from 'idb';
import { useSyncExternalStore } from 'react';
import {
  applyOp, COLORS, deviceTz, dueRuleOps, followUps, newLists, newOp, placeFields, pressRule, STARTER_LISTS, todayIn, uid,
  habitDayId, instantToLocal, KINDS, planTemplate, type AnyRecord, type Filter, type FocusSession, type Group, type Habit, type HabitDay, type Kind, type Note, type Op, type Project, type RecordOf, type Rule, type Store, type Task, type Template,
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
  groups = new Map<string, Group>();
  touched = new Set<string>();
  /** undefined for a record type from a newer version of the app */
  map(kind: Kind): Map<string, Rec> {
    return { task: this.tasks, note: this.notes, project: this.projects, filter: this.filters, template: this.templates, habit: this.habits, habitDay: this.habitDays, focus: this.focus, group: this.groups }[kind] as Map<string, Rec>;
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
  rejected = (await db.get('meta', 'rejected')) || [];
  emit();
}

// ---- saving -------------------------------------------------------------------
// A change and its place in the sync queue are written together, so closing the
// app at the wrong moment leaves both or neither.
export interface OutboxItem { seq?: number; op: Op; /** couldn't be stored yet */ unsaved?: boolean; /** already dealt with by sync */ gone?: boolean }
export interface Rejected { op: Op; error: string; at: string }
let outboxCache: OutboxItem[] = [];
let rejected: Rejected[] = [];
let unsaved: OutboxItem[] = [];
let saveError = '';
let retry: ReturnType<typeof setTimeout> | undefined;

async function save(items: OutboxItem[] = []): Promise<boolean> {
  const keys = [...mem.touched];
  mem.touched.clear();
  if (!keys.length && !items.length) return true;
  try {
    const tx = db.transaction(['records', 'outbox'], 'readwrite');
    const writes: Promise<unknown>[] = [];
    for (const k of keys) {
      const [kind, ...rest] = k.split(':');
      const rec = mem.get(kind as Kind, rest.join(':'));
      if (rec) writes.push(tx.objectStore('records').put(rec, k));
    }
    const ids: number[] = [];
    items.forEach((it, i) => writes.push(tx.objectStore('outbox').add({ op: it.op }).then((n) => { ids[i] = n as number; })));
    tx.commit(); // now, so it finishes even if the page is closing
    await Promise.all([...writes, tx.done]);
    items.forEach((it, i) => { it.seq = ids[i]; it.unsaved = false; });
    const gone = items.filter((it) => it.gone);
    if (gone.length) { const t = db.transaction('outbox', 'readwrite'); gone.forEach((it) => t.store.delete(it.seq!)); await t.done; }
    if (saveError) { saveError = ''; emit(); }
    return true;
  } catch (e) {
    console.error('save failed', e);
    keys.forEach((k) => mem.touched.add(k));
    items.forEach((it) => { it.unsaved = true; });
    unsaved.push(...items);
    saveError = (e as Error).name === 'QuotaExceededError' ? 'This device is out of storage, so your latest changes aren’t saved on it. Free up some space and keep Margin open.' : 'Your latest changes aren’t saved on this device yet. Keep Margin open while it tries again.';
    emit();
    clearTimeout(retry);
    retry = setTimeout(() => { const again = unsaved.filter((i) => !i.gone); unsaved = []; save(again).then((ok) => ok && onLocalChange()); }, 4000);
    return false;
  }
}

/** '' when everything is stored */
export const useSaveError = () => useSyncExternalStore(subscribe, () => saveError);
export const useRejected = () => useSyncExternalStore(subscribe, () => rejected);

// ---- outbox ---------------------------------------------------------------
export const outbox = {
  count: () => outboxCache.length,
  /** ready to send: stored, or unable to be stored here at all */
  items: () => outboxCache.filter((i) => i.seq != null || i.unsaved),
  async clear() {
    await db.clear('outbox');
    outboxCache = [];
  },
  async enqueue(ops: Op[]) {
    const items = ops.map((op): OutboxItem => ({ op }));
    outboxCache.push(...items);
    if (!(await save(items))) throw new Error('This device couldn’t store the changes to upload.');
  },
  /** the server has answered: drop what it took, and keep what it refused for the user to decide */
  async settle(opIds: Set<string>, refused: Rejected[]) {
    const done = outboxCache.filter((i) => opIds.has(i.op.opId));
    done.forEach((i) => { i.gone = true; });
    const next = [...rejected.filter((r) => !refused.some((x) => x.op.opId === r.op.opId)), ...refused];
    const tx = db.transaction(['outbox', 'meta'], 'readwrite');
    for (const it of done) if (it.seq != null) tx.objectStore('outbox').delete(it.seq);
    if (refused.length) tx.objectStore('meta').put(next, 'rejected');
    await tx.done;
    if (refused.length) rejected = next;
    outboxCache = outboxCache.filter((i) => !opIds.has(i.op.opId));
    emit();
  },
};

export async function retryRejected(opId: string) {
  const r = rejected.find((x) => x.op.opId === opId);
  if (!r) return;
  applyOp(mem, r.op, { tz: settings.tz });
  await outbox.enqueue([r.op]);
  await dropRejected(opId);
  onLocalChange();
}
export async function dropRejected(opId: string) {
  const next = rejected.filter((x) => x.op.opId !== opId);
  await db.put('meta', next, 'rejected');
  rejected = next;
  emit();
}

let onLocalChange: () => void = () => {};
export function setSyncTrigger(fn: () => void) { onLocalChange = fn; }

/**
 * Changes are queued while signed in, and after signing out if this device kept
 * an account's data, so signing back in sends exactly those. A device that never
 * had an account keeps no queue; connecting one compares and uploads instead.
 */
const queueing = () => !!(localStorage.getItem('margin.token') || localStorage.getItem('margin.owner'));

/** apply a change locally, store it, queue it for sync */
export function dispatch(op: Op) {
  const r = applyOp(mem, op, { tz: settings.tz });
  const items: OutboxItem[] = queueing() ? [{ op }] : [];
  outboxCache.push(...items);
  emit();
  save(items).then(() => items.length && onLocalChange());
  return r;
}
/** many changes stored as one: all of them or none. Resolves false if they couldn't be stored yet. */
export async function dispatchAll(ops: Op[]): Promise<boolean> {
  for (const op of ops) applyOp(mem, op, { tz: settings.tz });
  const items = queueing() ? ops.map((op): OutboxItem => ({ op })) : [];
  outboxCache.push(...items);
  emit();
  const ok = await save(items);
  if (items.length) onLocalChange();
  return ok;
}

/** the task ids a change is about */
const taskIds = (op: Op): string[] => (op.t === 'put' && op.kind === 'task') || op.t === 'complete' || op.t === 'reopen' ? [op.id]
  : op.t === 'checkBlock' ? [mem.notes.get(op.noteId)?.blocks.find((b) => b.id === op.blockId)?.taskId].filter((x): x is string => !!x) : [];

/** Apply changes to tasks, then whatever their boards' automations add. One undo takes it all back. */
export function act(ops: Op[], label?: string) {
  const ids = [...new Set(ops.flatMap(taskIds))];
  const before = new Map(ids.map((id) => [id, mem.tasks.get(id)]));
  dispatchAll(ops);
  const ctx = { today: todayIn(settings.tz), tasks: [...mem.tasks.values()] };
  const more = ids.flatMap((id) => { const t = mem.tasks.get(id); return followUps(before.get(id), t, t?.projectId ? mem.projects.get(t.projectId) : undefined, ctx); });
  if (more.length) dispatchAll(more);
  if (!label) return;
  // what this changed, field by field, so undo leaves later edits to other fields alone
  const back = ids.map((id) => ({ id, was: before.get(id), now: mem.tasks.get(id) }));
  const occ = new Map([...ops, ...more].flatMap((o) => (o.t === 'complete' && o.occurrence ? [[o.id, o.occurrence] as const] : [])));
  toast(label, () => {
    const undo: Op[] = [];
    for (const { id, was, now } of back) {
      if (!now) continue;
      if (!was) { undo.push(newOp('delete', { kind: 'task', id })); continue; }
      if (occ.has(id) && was.recurrence) undo.push(newOp('reopen', { id: `${id}@${occ.get(id)}` }));
      else if (now.completedAt && !was.completedAt) undo.push(newOp('reopen', { id }));
      else if (!now.completedAt && was.completedAt) undo.push(newOp('complete', { id, occurrence: was.date ?? null }));
      const fields: Record<string, unknown> = {};
      for (const k of Object.keys({ ...was, ...now }) as (keyof Task)[]) if (!['rev', 'updatedAt', 'completedAt', 'actualMin'].includes(k) && JSON.stringify(was[k] ?? null) !== JSON.stringify(now[k] ?? null)) fields[k] = was[k] ?? null;
      if (Object.keys(fields).length) undo.push(newOp('put', { kind: 'task', id, fields }));
    }
    dispatchAll(undo);
  });
}
/** without an account there's no server to run due-date automations */
export function runDueRules() {
  if (localStorage.getItem('margin.token')) return;
  const ops = dueRuleOps([...mem.tasks.values()], [...mem.projects.values()], todayIn(settings.tz));
  if (ops.length) dispatchAll(ops);
}

/** called by sync with records from the server */
export async function acceptRemote(records: { kind: Kind; data: Rec }[]) {
  for (const r of records) mem.put(r.kind, r.data as never);
  // re-apply changes the server hasn't acknowledged yet
  for (const it of outboxCache) applyOp(mem, it.op, { tz: settings.tz });
  emit();
  // without this the next pull would skip records that were never stored
  if (!(await save())) throw new Error('this device couldn’t store the update');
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
  unsaved = [];
  rejected = [];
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
    groups: [...mem.groups.values()],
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
    act([newOp('put', { kind: 'task', id, fields: { tz: settings.tz, ...fields } })]);
    return id;
  },
  updateTask(id: string, fields: Partial<Task>, label?: string) {
    if (mem.tasks.has(id)) act([newOp('put', { kind: 'task', id, fields })], label);
  },
  /** put a card in a list on this board */
  place(id: string, p: Project, sectionId: string | null, order: number, label?: string) {
    const t = mem.tasks.get(id);
    if (t) act([newOp('put', { kind: 'task', id, fields: placeFields(t, p, sectionId, order) })], label);
  },
  placeAll(moves: { task: Task; sectionId: string | null; order: number }[], p: Project, label: string) {
    act(moves.map((m) => newOp('put', { kind: 'task', id: m.task.id, fields: placeFields(m.task, p, m.sectionId, m.order) })), label);
  },
  /** put cards away without finishing them, or bring them back; open subtasks go along */
  archiveCards(ids: string[], away: boolean, label: string) {
    const ops: Op[] = [];
    for (const id of ids) {
      const t = mem.tasks.get(id);
      if (!t) continue;
      if (!away && t.completedAt && !t.archivedAt) ops.push(newOp('reopen', { id })); // finished long ago: back means open again
      else for (const x of [t, ...[...mem.tasks.values()].filter((s) => s.parentId === id && !s.deletedAt && !s.completedAt)]) ops.push(newOp('put', { kind: 'task', id: x.id, fields: { archivedAt: away ? new Date().toISOString() : null } }));
    }
    act(ops, label);
  },
  press(id: string, r: Rule, p: Project) {
    const t = mem.tasks.get(id);
    if (t) act(pressRule(t, r, p, { today: todayIn(settings.tz), tasks: [...mem.tasks.values()] }), r.name || 'Done');
  },
  /** choose the one task to do next, or none */
  setNext(id: string | null) {
    const ops = [...mem.tasks.values()].filter((t) => t.nextAt && t.id !== id).map((t) => newOp('put', { kind: 'task', id: t.id, fields: { nextAt: null } }));
    if (id) ops.push(newOp('put', { kind: 'task', id, fields: { nextAt: new Date().toISOString() } }));
    if (ops.length) dispatchAll(ops);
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
    act([newOp('complete', { id, occurrence: t.date ?? (t.recurrence ? todayIn(t.tz || settings.tz) : null) })], `Completed “${truncate(t.title)}”`);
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
  /** a new board, ready to use, in the next colour along */
  createProject(name: string, lists: string[] = STARTER_LISTS) {
    const id = uid('p_');
    const n = [...mem.projects.values()].filter((p) => !p.deletedAt).length;
    dispatch(newOp('put', { kind: 'project', id, fields: { name, color: COLORS[n % COLORS.length], ...newLists(lists, uid) } }));
    return id;
  },
  /** finished projects leave every list but keep everything in them */
  archiveProject(p: Project, away: boolean) {
    actions.updateProject(p.id, { archived: away, archivedAt: away ? new Date().toISOString() : null }, away ? `“${truncate(p.name)}” is in the archive` : `“${truncate(p.name)}” is back`);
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
    dispatch(newOp('put', { kind: 'project', id: projectId, fields: { sections: plan.sections, ...(fresh ? { name: to.newProject, layout: t.layout ?? null, color: t.color ?? null, fields: plan.fields, rules: plan.rules } : {}) } }));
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
