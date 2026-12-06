// Saved filters: which open tasks match, in what order and under which headings.

import { addDays, formatDay } from './dates';
import type { FilterQuery, Group, Project, Task } from './types';
import { dueDay, isOpen, sortTasks } from './views';

export const EMPTY_QUERY: FilterQuery = { when: 'any', deadline: 'any', priorities: [], projects: [], labels: [], notLabels: [], text: '', sort: 'date', group: 'none' };
/** fill gaps so an older or newer app version can't break a filter */
export function normalizeQuery(q?: Partial<FilterQuery> | null): FilterQuery {
  const out = { ...EMPTY_QUERY, ...(q || {}) };
  for (const k of ['priorities', 'projects', 'labels', 'notLabels'] as const) if (!Array.isArray(out[k])) (out as Record<string, unknown>)[k] = [];
  out.text = String(out.text ?? '');
  return out;
}

const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

export function filterTasks(tasks: Task[], query: Partial<FilterQuery>, today: string, archived: Set<string> = new Set()): Task[] {
  const q = normalizeQuery(query);
  const text = q.text.trim().toLowerCase();
  const has = (t: Task, l: string) => t.labels.some((x) => x.toLowerCase() === l.toLowerCase());
  const when = (t: Task) => {
    const d = dueDay(t);
    switch (q.when) {
      case 'today': return !!d && d <= today;
      case 'overdue': return !!d && d < today;
      case 'week': return !!d && d >= today && d <= addDays(today, 6);
      case 'month': return !!d && d >= today && d <= addDays(today, 29);
      case 'dated': return !!d;
      case 'none': return !d;
      default: return true;
    }
  };
  const list = tasks.filter((t) => isOpen(t)
    && !(t.projectId && archived.has(t.projectId))
    && when(t)
    && (q.deadline === 'any' || (!!t.deadline && (q.deadline === 'set' || t.deadline <= addDays(today, 6))))
    && (!q.priorities.length || q.priorities.includes(t.priority))
    && (!q.projects.length || q.projects.includes(t.projectId || 'inbox'))
    && (!q.labels.length || q.labels.some((l) => has(t, l)))
    && !q.notLabels.some((l) => has(t, l))
    && (!text || `${t.title} ${t.description || ''}`.toLowerCase().includes(text)));
  const byDate = (a: Task, b: Task) => cmp(dueDay(a) || '9999', dueDay(b) || '9999') || sortTasks(a, b);
  return list.sort(q.sort === 'priority' ? (a, b) => a.priority - b.priority || byDate(a, b)
    : q.sort === 'title' ? (a, b) => a.title.localeCompare(b.title)
    : q.sort === 'newest' ? (a, b) => cmp(b.createdAt, a.createdAt) : byDate);
}

export interface TaskGroup { key: string; title: string; tasks: Task[] }

export function groupTasks(list: Task[], group: FilterQuery['group'], today: string, projects: Project[]): TaskGroup[] {
  if (group === 'none') return list.length ? [{ key: 'all', title: '', tasks: list }] : [];
  const m = new Map<string, TaskGroup & { rank: string }>();
  const put = (key: string, title: string, rank: string, t: Task) => {
    const g = m.get(key) || { key, title, rank, tasks: [] };
    g.tasks.push(t);
    m.set(key, g);
  };
  const order = new Map([...projects].sort((a, b) => a.order - b.order).map((p, i) => [p.id, { name: p.name, rank: String(i + 1).padStart(6, '0') }]));
  for (const t of list) {
    if (group === 'project') {
      const p = t.projectId ? order.get(t.projectId) : undefined;
      put(p ? t.projectId! : 'inbox', p?.name || 'Inbox', p?.rank || '0', t);
    } else if (group === 'priority') put(String(t.priority), t.priority === 4 ? 'No priority' : `Priority ${t.priority}`, String(t.priority), t);
    else if (group === 'label') {
      if (!t.labels.length) put('~', 'No label', '~', t);
      for (const l of t.labels) put(l.toLowerCase(), `@${l}`, l.toLowerCase(), t);
    } else {
      const d = dueDay(t);
      if (!d) put('~', 'No date', '~', t);
      else if (d < today) put('0', 'Overdue', '0', t);
      else put(d, formatDay(d, today), d, t);
    }
  }
  return [...m.values()].sort((a, b) => cmp(a.rank, b.rank)).map(({ rank: _r, ...g }) => g);
}

/** one-line summary, e.g. "Next 7 days · P1, P2 · @calls" */
export function describeQuery(query: Partial<FilterQuery>, projects: Project[], groups: Group[] = []): string {
  const q = normalizeQuery(query);
  const bits: string[] = [];
  if (q.when !== 'any') bits.push(WHEN_LABELS[q.when]);
  if (q.deadline !== 'any') bits.push(q.deadline === 'week' ? 'Deadline within 7 days' : 'Has a deadline');
  if (q.priorities.length) bits.push([...q.priorities].sort().map((p) => (p === 4 ? 'No priority' : `P${p}`)).join(', '));
  if (q.projects.length) bits.push(q.projects.map((id) => (id === 'inbox' ? 'Inbox' : id.startsWith('group:') ? groups.find((g) => `group:${g.id}` === id && !g.deletedAt)?.name || 'Deleted group' : projects.find((p) => p.id === id)?.name || 'Deleted project')).join(', '));
  if (q.labels.length) bits.push(q.labels.map((l) => `@${l}`).join(' or '));
  if (q.notLabels.length) bits.push(`not ${q.notLabels.map((l) => `@${l}`).join(', ')}`);
  if (q.text.trim()) bits.push(`“${q.text.trim()}”`);
  return bits.join(' · ') || 'All open tasks';
}
export const WHEN_LABELS: Record<FilterQuery['when'], string> = { any: 'Any time', today: 'Today and overdue', overdue: 'Overdue', week: 'Next 7 days', month: 'Next 30 days', dated: 'Has a date', none: 'No date' };
