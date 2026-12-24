// Deterministic, idempotent application of mutations. The same code runs on
// every client (optimistically, against local storage) and on the server
// (authoritatively), so both converge on identical records and IDs.

import { instantToLocal, todayIn, diffDays, addDays } from './dates';
import { plainText } from './inline';
import { mergeBlocks } from './merge';
import { nextAfterCompletion } from './recurrence';
import { normalizeQuery } from './filters';
import type { AnyRecord, Block, Filter, FocusSession, Group, Habit, HabitDay, Kind, Note, NotePatch, Op, Project, Store, Task, Template } from './types';

export function uid(prefix = ''): string {
  const r = typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID().replace(/-/g, '') : Math.random().toString(36).slice(2) + Date.now().toString(36);
  return prefix + r.slice(0, 20);
}

export function newOp<T extends Op['t']>(t: T, body: Omit<Extract<Op, { t: T }>, 'opId' | 'at' | 't'>): Extract<Op, { t: T }> {
  return { t, opId: uid('op_'), at: new Date().toISOString(), ...body } as Extract<Op, { t: T }>;
}

/** short, stable hash used to derive deterministic IDs */
export function hash(s: string): string {
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (h2 >>> 0).toString(36) + (h1 >>> 0).toString(36);
}

/** every device must give a note's only, empty line the same id */
const emptyBlock = (noteId: string): Block => ({ id: `b_${hash(noteId)}`, type: 'p', text: '' });

export function blankTask(id: string, at: string, fields: Partial<Task> = {}): Task {
  return {
    id, title: '', projectId: null, labels: [], priority: 4, order: Date.parse(at) || 0,
    createdAt: at, updatedAt: at, deletedAt: null, completedAt: null, ...fields,
  } as Task;
}
export function blankNote(id: string, at: string, fields: Partial<Note> = {}): Note {
  return { id, title: '', blocks: [emptyBlock(id)], tags: [], createdAt: at, updatedAt: at, deletedAt: null, ...fields } as Note;
}
export function blankProject(id: string, at: string, fields: Partial<Project> = {}): Project {
  return { id, name: 'Untitled', order: Date.parse(at) || 0, createdAt: at, updatedAt: at, deletedAt: null, ...fields } as Project;
}

export function blankFilter(id: string, at: string, fields: Partial<Filter> = {}): Filter {
  return { id, name: 'Filter', order: Date.parse(at) || 0, createdAt: at, updatedAt: at, deletedAt: null, ...fields, query: normalizeQuery(fields.query) };
}
export function blankTemplate(id: string, at: string, fields: Partial<Template> = {}): Template {
  return { id, name: 'Template', sections: [], tasks: [], order: Date.parse(at) || 0, createdAt: at, updatedAt: at, deletedAt: null, ...fields };
}

export function blankHabit(id: string, at: string, fields: Partial<Habit> = {}): Habit {
  return { id, name: 'Habit', days: [0, 1, 2, 3, 4, 5, 6], order: Date.parse(at) || 0, createdAt: at, updatedAt: at, deletedAt: null, ...fields };
}
/** focus time counts towards its task once, however often the change is sent */
function addTime(store: Store, f: FocusSession, sign: 1 | -1, at: string, changed: ApplyResult['changed']) {
  const t = f.taskId ? store.get('task', f.taskId) : undefined;
  if (!t || !f.minutes) return;
  store.put('task', { ...t, actualMin: Math.max(0, (t.actualMin || 0) + sign * f.minutes), updatedAt: at });
  changed.push({ kind: 'task', id: t.id });
}

const PROTECTED = new Set(['id', 'createdAt', 'rev']);

export interface ApplyResult {
  changed: { kind: Kind; id: string }[];
  conflicts?: number;
  note?: string;
}

function setBlock(store: Store, noteId: string, blockId: string, patch: Partial<Block>, at: string, changed: ApplyResult['changed']) {
  const note = store.get('note', noteId);
  if (!note) return;
  const i = note.blocks.findIndex((b) => b.id === blockId);
  if (i < 0) return;
  const b = note.blocks[i];
  const nb = { ...b, ...patch };
  if (same(b, nb)) return;
  const blocks = note.blocks.slice();
  blocks[i] = nb;
  store.put('note', { ...note, blocks, updatedAt: at });
  changed.push({ kind: 'note', id: noteId });
}
const same = (a: object, b: object) => JSON.stringify(a) === JSON.stringify(b);

export function applyOp(store: Store, op: Op, opts: { tz?: string } = {}): ApplyResult {
  const changed: ApplyResult['changed'] = [];
  const at = op.at;
  switch (op.t) {
    case 'put': {
      const cur = store.get(op.kind, op.id) as AnyRecord | undefined;
      const fields: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(op.fields)) if (!PROTECTED.has(k)) fields[k] = v;
      let conflicts = 0;
      if (op.kind === 'note' && cur && Array.isArray(fields.blocks) && op.baseRev != null && (cur.rev ?? 0) > op.baseRev && store.getRevision) {
        const base = store.getRevision('note', op.id, op.baseRev);
        const m = mergeBlocks(base?.blocks, (cur as Note).blocks, fields.blocks as Block[]);
        fields.blocks = m.blocks;
        conflicts = m.conflicts;
        if (base && fields.title === base.title) delete fields.title; // keep their newer title
      }
      // a snooze belongs to the old slot, so moving the task drops it
      if (op.kind === 'task' && (cur as Task | undefined)?.snoozedUntil && !('snoozedUntil' in fields) && ('date' in fields || 'time' in fields)) fields.snoozedUntil = null;
      // a section belongs to one project
      if (op.kind === 'task' && cur && 'projectId' in fields && !('sectionId' in fields) && fields.projectId !== (cur as Task).projectId) fields.sectionId = null;
      // a task that moves to a board it was mirrored on is simply there
      if (op.kind === 'task' && fields.projectId && !('mirrors' in fields) && (cur as Task | undefined)?.mirrors?.some((m) => m.projectId === fields.projectId)) fields.mirrors = (cur as Task).mirrors!.filter((m) => m.projectId !== fields.projectId);
      let next: AnyRecord;
      if (cur) next = { ...cur, ...fields, updatedAt: at } as typeof cur;
      else if (op.kind === 'task') next = blankTask(op.id, at, fields as Partial<Task>);
      else if (op.kind === 'note') next = blankNote(op.id, at, fields as Partial<Note>);
      else if (op.kind === 'filter') next = blankFilter(op.id, at, fields as Partial<Filter>);
      else if (op.kind === 'template') next = blankTemplate(op.id, at, fields as Partial<Template>);
      else if (op.kind === 'habit') next = blankHabit(op.id, at, fields as Partial<Habit>);
      else if (op.kind === 'group') next = { id: op.id, name: 'Group', order: Date.parse(at) || 0, createdAt: at, updatedAt: at, deletedAt: null, ...fields } as Group;
      else if (op.kind === 'habitDay') next = { id: op.id, createdAt: at, updatedAt: at, deletedAt: null, done: false, ...fields } as HabitDay;
      else if (op.kind === 'focus') next = { id: op.id, createdAt: at, updatedAt: at, deletedAt: null, minutes: 0, startedAt: at, ...fields } as FocusSession;
      else next = blankProject(op.id, at, fields as Partial<Project>);
      if (op.kind === 'focus' && !cur && !next.deletedAt) addTime(store, next as FocusSession, 1, at, changed);
      store.put(op.kind, next as never);
      changed.push({ kind: op.kind, id: op.id });
      // a renamed note keeps its linked tasks' source titles fresh
      if (op.kind === 'note' && cur && 'title' in fields && (cur as Note).title !== (next as Note).title) {
        for (const b of (next as Note).blocks) {
          if (!b.taskId) continue;
          const t = store.get('task', b.taskId);
          if (t?.source?.noteId === op.id) {
            store.put('task', { ...t, source: { ...t.source, noteTitle: (next as Note).title }, updatedAt: at });
            changed.push({ kind: 'task', id: t.id });
          }
        }
      }
      return { changed, conflicts };
    }
    case 'delete':
    case 'restore': {
      const cur = store.get(op.kind, op.id);
      if (!cur) return { changed };
      const deletedAt = op.t === 'delete' ? cur.deletedAt || at : null;
      if ((cur.deletedAt || null) === deletedAt) return { changed };
      store.put(op.kind, { ...cur, deletedAt, updatedAt: at } as never);
      if (op.kind === 'focus') addTime(store, cur as FocusSession, deletedAt ? -1 : 1, at, changed);
      changed.push({ kind: op.kind, id: op.id });
      return { changed };
    }
    case 'complete': {
      const task = store.get('task', op.id);
      if (!task || task.deletedAt) return { changed };
      const tz = task.tz || opts.tz || 'UTC';
      if (task.recurrence) {
        const occ = op.occurrence || task.date || todayIn(tz, Date.parse(at));
        if (task.date && occ !== task.date) return { changed, note: 'occurrence already handled' };
        const recId = `${task.id}@${occ}`;
        const before = store.get('task', recId);
        // ticked, undone and ticked again is a new completion; a late copy of the first one isn't
        if (before && !(before.deletedAt && at >= before.deletedAt)) return { changed, note: 'already completed' };
        store.put('task', {
          ...task, id: recId, seriesId: task.id, occurrence: occ, recurrence: null, reminders: [], snoozedUntil: null, nextAt: null, mirrors: null, ruleLog: null,
          completedAt: at, createdAt: at, updatedAt: at, rev: undefined,
        });
        changed.push({ kind: 'task', id: recId });
        const doneOn = instantToLocal(Date.parse(at), tz).date;
        const next = nextAfterCompletion(task.recurrence, occ, doneOn);
        const shift = task.date ? diffDays(task.date, next) : 0;
        store.put('task', {
          ...task, date: next, deadline: task.deadline && shift ? addDays(task.deadline, shift) : task.deadline,
          recurrence: task.recurrence.mode === 'fixed' ? { ...task.recurrence, anchor: task.recurrence.anchor || occ } : task.recurrence,
          snoozedUntil: null, nextAt: null, updatedAt: at,
        });
        changed.push({ kind: 'task', id: task.id });
        return { changed };
      }
      if (task.completedAt) return { changed, note: 'already completed' };
      store.put('task', { ...task, completedAt: at, updatedAt: at });
      changed.push({ kind: 'task', id: task.id });
      if (task.source) setBlock(store, task.source.noteId, task.source.blockId, { checked: true }, at, changed);
      return { changed };
    }
    case 'reopen': {
      const task = store.get('task', op.id);
      if (!task || !task.completedAt) return { changed };
      if (task.seriesId && task.deletedAt) return { changed }; // already undone
      if (task.seriesId) {
        // undo a recurring completion: drop the record, step the series back
        store.put('task', { ...task, deletedAt: at, updatedAt: at });
        changed.push({ kind: 'task', id: task.id });
        const series = store.get('task', task.seriesId);
        if (series && task.occurrence && series.date && series.date > task.occurrence) {
          const shift = diffDays(series.date, task.occurrence);
          store.put('task', { ...series, date: task.occurrence, deadline: series.deadline ? addDays(series.deadline, shift) : series.deadline, updatedAt: at });
          changed.push({ kind: 'task', id: series.id });
        }
        return { changed };
      }
      store.put('task', { ...task, completedAt: null, archivedAt: null, updatedAt: at });
      changed.push({ kind: 'task', id: task.id });
      if (task.source) setBlock(store, task.source.noteId, task.source.blockId, { checked: false }, at, changed);
      return { changed };
    }
    case 'convert': {
      const note = store.get('note', op.noteId);
      if (!note) return { changed };
      let blocks = note.blocks.slice();
      const seen = new Set<string>();
      for (const item of op.items) {
        if (seen.has(item.blockId)) continue; // two rules, one block → one task
        seen.add(item.blockId);
        const i = blocks.findIndex((b) => b.id === item.blockId);
        if (i < 0) continue;
        const block = blocks[i];
        if (block.taskId) {
          const existing = store.get('task', block.taskId);
          if (existing && !existing.deletedAt) continue; // already converted
        }
        let taskId = `tb_${block.id}`;
        const clash = store.get('task', taskId);
        if (clash && (clash.source?.blockId !== block.id || clash.deletedAt)) taskId = `tb_${block.id}_${hash(op.opId)}`;
        if (!store.get('task', taskId)) {
          store.put('task', blankTask(taskId, at, {
            title: plainText(block.text).trim(), ...item.fields,
            source: { noteId: note.id, blockId: block.id, excerpt: plainText(block.text), noteTitle: note.title },
          }));
          changed.push({ kind: 'task', id: taskId });
        }
        blocks[i] = { ...block, type: 'check', checked: false, taskId };
      }
      if (!same(blocks, note.blocks)) {
        store.put('note', { ...note, blocks, updatedAt: at });
        changed.push({ kind: 'note', id: note.id });
      }
      blocks = [];
      return { changed };
    }
    case 'unlink': {
      const task = store.get('task', op.taskId);
      if (!task?.source) return { changed };
      setBlock(store, task.source.noteId, task.source.blockId, { taskId: null }, at, changed);
      store.put('task', { ...task, source: null, updatedAt: at });
      changed.push({ kind: 'task', id: task.id });
      return { changed };
    }
    case 'patchNote': {
      const note = store.get('note', op.noteId);
      if (!note) return { changed };
      const r = applyNotePatch(note, op);
      if (r.changed) {
        store.put('note', { ...r.note, updatedAt: at });
        changed.push({ kind: 'note', id: note.id });
      }
      return { changed, conflicts: r.conflicts || undefined };
    }
    case 'checkBlock': {
      const note = store.get('note', op.noteId);
      const block = note?.blocks.find((b) => b.id === op.blockId);
      if (!note || !block) return { changed };
      setBlock(store, note.id, block.id, { checked: op.checked }, at, changed);
      if (block.taskId) {
        const t = store.get('task', block.taskId);
        if (t && !t.recurrence) {
          const r = applyOp(store, { t: op.checked ? 'complete' : 'reopen', id: t.id, opId: op.opId + ':t', at } as Op, opts);
          changed.push(...r.changed);
        }
      }
      return { changed };
    }
  }
}

export const conflictId = (blockId: string, b: Pick<Block, 'type' | 'text'>) => `${blockId}~${hash(`${b.type}|${b.text}`)}`;
const sameText = (a?: Pick<Block, 'type' | 'text' | 'indent'> | null, b?: Pick<Block, 'type' | 'text' | 'indent'> | null) =>
  !!a && !!b && a.text === b.text && a.type === b.type && (a.indent || 0) === (b.indent || 0);

/** apply a block-level patch; concurrent edits to one block keep both versions */
export function applyNotePatch(note: Note, p: NotePatch): { note: Note; changed: boolean; conflicts: number } {
  let blocks = note.blocks.slice();
  let conflicts = 0;
  const next: Note = { ...note };
  if (p.title !== undefined && p.title !== note.title) {
    if (p.prevTitle === undefined || p.prevTitle === note.title) next.title = p.title;
    else if (!note.title) next.title = p.title;
    else conflicts++; // keep the newer server title; the revision history has theirs
  }
  if (p.tags) next.tags = p.tags;
  if (p.pinned !== undefined) next.pinned = p.pinned;
  for (const r of p.remove || []) {
    const i = blocks.findIndex((b) => b.id === r.id);
    if (i < 0) continue;
    if (r.prev && !sameText(blocks[i], r.prev)) { conflicts++; continue; } // edited elsewhere: keep it
    blocks.splice(i, 1);
  }
  for (const u of p.upsert || []) {
    const i = blocks.findIndex((b) => b.id === u.block.id);
    let target = u.block;
    if (i >= 0) {
      const cur = blocks[i];
      if (sameText(cur, u.block)) target = cur; // already applied (retry)
      else if (!u.prev || sameText(cur, u.prev)) target = { ...cur, type: u.block.type, text: u.block.text, indent: u.block.indent };
      else {
        // both sides edited this block: keep theirs in place, ours right after it
        conflicts++;
        // (one copy per version, so a third device's edit never replaces a second's)
        const copies = blocks.filter((b) => b.conflictOf === cur.id);
        if (copies.some((c) => sameText(c, u.block))) continue;
        const mine = copies.find((c) => sameText(c, u.prev)); // still typing in the version that clashed
        const copy: Block = { id: mine?.id ?? conflictId(cur.id, u.block), type: u.block.type, text: u.block.text, indent: u.block.indent, conflictOf: cur.id };
        if (mine) blocks[blocks.indexOf(mine)] = copy;
        else blocks.splice(i + 1 + copies.length, 0, copy);
        continue;
      }
      blocks[i] = target;
    }
    // position
    const at = blocks.findIndex((b) => b.id === target.id);
    let prevIdx = at - 1;
    while (prevIdx >= 0 && blocks[prevIdx].conflictOf) prevIdx--; // conflict copies sit beside their block
    const wantAfter = u.after ?? null;
    const currentAfter = prevIdx >= 0 ? blocks[prevIdx].id : null;
    if (at >= 0 && (u.after === undefined || currentAfter === wantAfter)) continue;
    if (at >= 0) blocks.splice(at, 1);
    let ai = wantAfter ? blocks.findIndex((b) => b.id === wantAfter) : -1;
    while (ai >= 0 && blocks[ai + 1]?.conflictOf === wantAfter) ai++;
    if (wantAfter && ai < 0) blocks.push(target);
    else blocks.splice(ai + 1, 0, target);
  }
  if (!blocks.length) blocks = [emptyBlock(note.id)];
  next.blocks = blocks;
  const changed = JSON.stringify(next) !== JSON.stringify(note);
  return { note: next, changed, conflicts };
}

/** compute the patch that turns `before` into `after` (text/type/order only) */
export function diffNote(before: Pick<Note, 'title' | 'blocks'> & Partial<Pick<Note, 'tags' | 'pinned'>>, after: Pick<Note, 'title' | 'blocks'> & Partial<Pick<Note, 'tags' | 'pinned'>>): NotePatch | null {
  const p: NotePatch = {};
  if (after.title !== before.title) { p.title = after.title; p.prevTitle = before.title; }
  if (after.tags && JSON.stringify(after.tags) !== JSON.stringify(before.tags)) p.tags = after.tags;
  if (after.pinned !== undefined && after.pinned !== before.pinned) p.pinned = after.pinned;
  const old = new Map(before.blocks.map((b, i) => [b.id, { b, after: i ? before.blocks[i - 1].id : null }]));
  const upsert: NonNullable<NotePatch['upsert']> = [];
  after.blocks.forEach((b, i) => {
    const prevId = i ? after.blocks[i - 1].id : null;
    const o = old.get(b.id);
    if (!o) upsert.push({ block: b, prev: null, after: prevId });
    else if (!sameText(o.b, b) || o.after !== prevId) upsert.push({ block: b, prev: { type: o.b.type, text: o.b.text, indent: o.b.indent }, after: prevId });
  });
  const keep = new Set(after.blocks.map((b) => b.id));
  const remove = before.blocks.filter((b) => !keep.has(b.id)).map((b) => ({ id: b.id, prev: { type: b.type, text: b.text, indent: b.indent } }));
  if (upsert.length) p.upsert = upsert;
  if (remove.length) p.remove = remove;
  return Object.keys(p).length ? p : null;
}
