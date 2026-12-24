import { instantToLocal, localToInstant } from './dates';
import { plainText } from './inline';
import type { Note, Project, Task } from './types';

export const isOpen = (t: Task) => !t.deletedAt && !t.completedAt && !t.archivedAt;
/** projects whose tasks stay out of every other view */
export const awayIds = (projects: Project[]) => new Set(projects.filter((p) => p.archived).map((p) => p.id));
export const isCompletionRecord = (t: Task) => !!t.seriesId;

/** day a task is "due" for list purposes: its scheduled date, else deadline */
export function dueDay(t: Task): string | null {
  return t.date || t.deadline || null;
}

export function sortTasks(a: Task, b: Task): number {
  const ta = a.time || '99', tb = b.time || '99';
  if (ta !== tb) return ta < tb ? -1 : 1;
  if (a.priority !== b.priority) return a.priority - b.priority;
  return a.order - b.order;
}

export function todayView(tasks: Task[], today: string, archived: Set<string> = new Set(), tz = 'UTC') {
  const overdue: Task[] = [];
  const due: Task[] = [];
  const doneToday: Task[] = [];
  /** planned for a later day, but the deadline has already gone */
  const missed: Task[] = [];
  for (const t of tasks) {
    if (t.deletedAt || (t.projectId && archived.has(t.projectId))) continue;
    if (t.completedAt) {
      if (instantToLocal(Date.parse(t.completedAt), tz).date >= today || (t.occurrence && t.occurrence === today)) doneToday.push(t);
      continue;
    }
    if (t.parentId || t.archivedAt) continue;
    const d = t.date;
    const dl = t.deadline;
    if ((d && d < today) || (!d && dl && dl < today)) overdue.push(t);
    else if (d === today || (dl === today && (!d || d > today))) due.push(t);
    else if (d && d > today && dl && dl < today) missed.push(t);
  }
  overdue.sort((a, b) => (dueDay(a)! < dueDay(b)! ? -1 : dueDay(a)! > dueDay(b)! ? 1 : sortTasks(a, b)));
  due.sort(sortTasks);
  missed.sort((a, b) => (a.deadline! < b.deadline! ? -1 : a.deadline! > b.deadline! ? 1 : sortTasks(a, b)));
  return { overdue, due, doneToday, missed };
}

export function upcomingView(tasks: Task[], today: string, archived: Set<string> = new Set()) {
  const groups = new Map<string, Task[]>();
  const unscheduled: Task[] = [];
  for (const t of tasks) {
    if (!isOpen(t) || t.parentId || (t.projectId && archived.has(t.projectId))) continue;
    const d = t.date;
    if (!d) {
      if (!t.deadline) unscheduled.push(t);
      else if (t.deadline >= today) push(groups, t.deadline, t);
      continue;
    }
    if (d < today) continue;
    push(groups, d, t);
  }
  const keys = [...groups.keys()].sort();
  return { days: keys.map((k) => ({ date: k, tasks: groups.get(k)!.sort(sortTasks) })), unscheduled };
}
function push<K, V>(m: Map<K, V[]>, k: K, v: V) {
  const a = m.get(k);
  if (a) a.push(v);
  else m.set(k, [v]);
}

export function inboxView(tasks: Task[]) {
  return tasks.filter((t) => isOpen(t) && !t.projectId && !t.parentId).sort((a, b) => a.order - b.order);
}

export function projectView(tasks: Task[], projectId: string) {
  return tasks.filter((t) => isOpen(t) && t.projectId === projectId && !t.parentId).sort((a, b) => a.order - b.order);
}

export function noteText(n: Note): string {
  return n.blocks.map((b) => b.text).join('\n');
}

export interface SearchHit {
  kind: 'task' | 'note' | 'project';
  id: string;
  title: string;
  snippet?: string;
  blockId?: string;
  score: number;
}

export function search(q: string, data: { tasks: Task[]; notes: Note[]; projects: Project[] }, limit = 50): SearchHit[] {
  const terms = q.toLowerCase().split(/\s+/).filter(Boolean);
  if (!terms.length) return [];
  const hits: SearchHit[] = [];
  const score = (title: string, body = '') => {
    const T = title.toLowerCase(), Bd = body.toLowerCase();
    let s = 0;
    for (const term of terms) {
      if (T.includes(term)) s += T.startsWith(term) ? 4 : 3;
      else if (Bd.includes(term)) s += 1;
      else return 0;
    }
    return s;
  };
  for (const t of data.tasks) {
    if (t.deletedAt || t.seriesId) continue;
    const s = score(t.title, `${t.description || ''} ${t.labels.join(' ')} ${t.source?.excerpt || ''}`);
    if (s) hits.push({ kind: 'task', id: t.id, title: t.title, snippet: t.completedAt ? 'Completed' : t.archivedAt ? 'Archived' : undefined, score: s + (isOpen(t) ? 0.5 : 0) });
  }
  for (const n of data.notes) {
    if (n.deletedAt) continue;
    const s = score(n.title, noteText(n) + ' ' + n.tags.join(' '));
    if (!s) continue;
    const block = n.blocks.find((b) => terms.every((term) => b.text.toLowerCase().includes(term))) || n.blocks.find((b) => terms.some((term) => b.text.toLowerCase().includes(term)));
    hits.push({ kind: 'note', id: n.id, title: n.title || 'Untitled note', snippet: block ? plainText(block.text).slice(0, 140) : undefined, blockId: block?.id, score: s });
  }
  for (const p of data.projects) {
    if (p.deletedAt) continue;
    const s = score(p.name);
    if (s) hits.push({ kind: 'project', id: p.id, title: p.name, snippet: p.archived ? 'In the archive' : undefined, score: s + (p.archived ? 0 : 1) });
  }
  return hits.sort((a, b) => b.score - a.score).slice(0, limit);
}

/** instant a reminder fires, or null when the task has no time to anchor it */
export function reminderInstant(t: Task, r: NonNullable<Task['reminders']>[number], fallbackTz: string): number | null {
  if (r.type === 'absolute') return r.at ? Date.parse(r.at) : null;
  if (!t.date) return null;
  const start = localToInstant(t.date, t.time || '09:00', t.tz || fallbackTz);
  return start - (r.minutesBefore || 0) * 60000;
}

/** the one task chosen to do next; moving it to a later day lets it go */
export function upNext(tasks: Task[], today: string, tz: string, archived: Set<string> = new Set()): Task | undefined {
  let best: Task | undefined;
  for (const t of tasks) {
    if (!t.nextAt || !isOpen(t) || (t.projectId && archived.has(t.projectId))) continue;
    if (t.date && t.date > instantToLocal(Date.parse(t.nextAt), tz).date) continue;
    if (!best || t.nextAt > best.nextAt!) best = t;
  }
  return best;
}
