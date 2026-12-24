// Boards: a project's cards in lists, in the style of a kanban board. A card is
// a task; a list is one of the project's sections.

import { addDays, diffDays, instantToLocal } from './dates';
import { sectionOf } from './templates';
import type { Color, CustomField, FieldValue, Priority, Project, Rule, Section, Task } from './types';
import { isOpen } from './views';

export const COLORS: Color[] = ['green', 'teal', 'blue', 'violet', 'rose', 'red', 'amber', 'olive'];
/** a label keeps its colour everywhere, without anyone having to choose one */
export function labelColor(label: string): Color {
  let h = 0;
  for (const c of label.toLowerCase()) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return COLORS[h % COLORS.length];
}

/** every project has a colour, chosen or not */
export const projectColor = (p: Pick<Project, 'id' | 'color'>): Color => p.color || labelColor(p.id);

const byOrder = (a: { order: number }, b: { order: number }) => a.order - b.order;
/** projects in use: pinned first, then in their own order */
export const activeProjects = (projects: Project[]) => projects.filter((p) => !p.deletedAt && !p.archived).sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || a.order - b.order);
/** the archive, latest first */
export const archivedProjects = (projects: Project[]) => projects.filter((p) => !p.deletedAt && p.archived).sort((a, b) => ((b.archivedAt || b.updatedAt) > (a.archivedAt || a.updatedAt) ? 1 : -1));

/** ticking a card puts it in Done, and dropping it in Done ticks it */
export function doneRules(sectionId: string, uid: (prefix: string) => string): Rule[] {
  return [{ id: uid('r_'), on: 'moved', sectionId, do: [{ t: 'done' }] }, { id: uid('r_'), on: 'done', do: [{ t: 'move', sectionId }] }];
}
export const STARTER_LISTS = ['To do', 'Doing', 'Done'];
/** lists for a new board; a last list called Done ticks what lands in it */
export function newLists(names: string[], uid: (prefix: string) => string): { sections: Section[]; rules: Rule[] } {
  const sections = names.map((name): Section => ({ id: uid('s_'), name }));
  const last = sections[sections.length - 1];
  return { sections, rules: last && /^(done|finished|complete[d]?)$/i.test(last.name) ? doneRules(last.id, uid) : [] };
}

/** where a card sits on this project's board, or undefined if it isn't on it */
export function placeOf(t: Task, p: Project): { sectionId: string | null; order: number; mirrored: boolean } | undefined {
  if (t.projectId === p.id) return { sectionId: sectionOf(t, p), order: t.order, mirrored: false };
  const m = t.mirrors?.find((x) => x.projectId === p.id);
  return m && { sectionId: sectionOf({ sectionId: m.sectionId } as Task, p), order: m.order, mirrored: true };
}
/** the change that puts a card somewhere on this board */
export function placeFields(t: Task, p: Project, sectionId: string | null, order: number): Partial<Task> {
  if (t.projectId === p.id) return { sectionId, order };
  return { mirrors: (t.mirrors || []).map((m) => (m.projectId === p.id ? { ...m, sectionId, order } : m)) };
}

/** finished cards stay in their list this long, then move to the archived cards by themselves */
export const DONE_DAYS = 7;
const onBoard = (t: Task, now: number) => !t.archivedAt && (!t.completedAt || now - Date.parse(t.completedAt) < DONE_DAYS * 86400_000);
const isCard = (t: Task) => !t.deletedAt && !t.parentId && !t.seriesId;

export interface Card { task: Task; sectionId: string | null; order: number; mirrored: boolean }
export function boardCards(tasks: Task[], p: Project, now: number): Card[] {
  const out: Card[] = [];
  for (const t of tasks) {
    if (!isCard(t) || !onBoard(t, now)) continue;
    const at = placeOf(t, p);
    if (at) out.push({ task: t, ...at });
  }
  return out.sort(byOrder);
}
/** cards put away by hand, and those finished a while ago */
export const archivedCards = (tasks: Task[], p: Project, now: number) => tasks
  .filter((t) => isCard(t) && t.projectId === p.id && !onBoard(t, now))
  .sort((a, b) => ((b.archivedAt || b.completedAt)! > (a.archivedAt || a.completedAt)! ? 1 : -1));

export interface Column { id: string | null; section?: Section; name: string; cards: Card[] }
export function boardColumns(cards: Card[], p: Project): Column[] {
  const cols: Column[] = [{ id: null, name: 'No list', cards: [] }, ...(p.sections || []).map((s) => ({ id: s.id, section: s, name: s.name, cards: [] as Card[] }))];
  const at = new Map(cols.map((c) => [c.id, c]));
  for (const c of cards) at.get(c.sectionId)!.cards.push(c);
  return cols;
}
export const overLimit = (c: Column) => !!c.section?.limit && c.cards.filter((x) => !x.task.completedAt).length > c.section.limit;

/** an order between two neighbours */
export function orderAt(list: { order: number }[], i: number, now: number): number {
  const a = list[i - 1]?.order, b = list[i]?.order;
  return a != null && b != null ? (a + b) / 2 : a != null ? a + 1000 : b != null ? b - 1000 : now;
}

export type ListSort = 'due' | 'priority' | 'name' | 'newest';
export function sortCards(cards: Card[], by: ListSort): Card[] {
  const due = (c: Card) => c.task.deadline || c.task.date || '9999';
  const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
  return [...cards].sort((a, b) => (by === 'due' ? cmp(due(a), due(b)) : by === 'priority' ? a.task.priority - b.task.priority : by === 'name' ? a.task.title.localeCompare(b.task.title) : cmp(b.task.createdAt, a.task.createdAt)) || a.order - b.order);
}

// ---- finding cards on a board ----------------------------------------------------
export interface CardFilter { text: string; labels: string[]; priorities: Priority[]; due: 'any' | 'late' | 'week' | 'none' }
export const NO_FILTER: CardFilter = { text: '', labels: [], priorities: [], due: 'any' };
export const filtering = (f: CardFilter) => !!(f.text.trim() || f.labels.length || f.priorities.length || f.due !== 'any');
export function matchCard(t: Task, f: CardFilter, today: string): boolean {
  const text = f.text.trim().toLowerCase(), d = t.deadline || t.date;
  return (!text || `${t.title} ${t.description || ''} ${t.labels.join(' ')} ${Object.values(t.custom || {}).join(' ')}`.toLowerCase().includes(text))
    && (!f.labels.length || t.labels.some((l) => f.labels.some((x) => x.toLowerCase() === l.toLowerCase())))
    && (!f.priorities.length || f.priorities.includes(t.priority))
    && (f.due === 'any' || (f.due === 'none' ? !d : !!d && !t.completedAt && (f.due === 'late' ? d < today : d >= today && d <= addDays(today, 6))));
}

// ---- custom fields ---------------------------------------------------------------
export const FIELD_TYPES: Record<CustomField['type'], string> = { text: 'Text', number: 'Number', date: 'Date', choice: 'Choice', check: 'Tick box' };
/** what was typed, as the value to keep; undefined when it doesn't fit the field */
export function fieldValue(f: CustomField, raw: FieldValue | undefined): FieldValue | undefined {
  if (raw == null || raw === '' || raw === false) return null;
  if (f.type === 'check') return raw === true || /^(true|yes|1)$/i.test(String(raw)) ? true : /^(false|no|0)$/i.test(String(raw)) ? null : undefined;
  if (f.type === 'number') { const n = Number(raw); return Number.isFinite(n) ? n : undefined; }
  if (f.type === 'date') return /^\d{4}-\d{2}-\d{2}$/.test(String(raw)) ? String(raw) : undefined;
  if (f.type === 'choice') return f.options?.find((o) => o.toLowerCase() === String(raw).trim().toLowerCase());
  return String(raw);
}

// ---- timeline and dashboard ---------------------------------------------------------
/** the days a card covers: from when it's scheduled to its deadline */
export function spanOf(t: Task): { from: string; to: string } | null {
  const a = t.date || t.deadline, b = t.deadline || t.date;
  return a && b ? { from: a < b ? a : b, to: a < b ? b : a } : null;
}

export interface BoardStats {
  open: number; done: number; late: number; soon: number; undated: number;
  lists: { name: string; count: number }[];
  labels: { name: string; count: number }[];
  /** cards finished in each of the last 8 weeks, oldest first */
  weeks: { from: string; count: number }[];
}
export function boardStats(tasks: Task[], p: Project, today: string, tz: string): BoardStats {
  const mine = tasks.filter((t) => !t.deletedAt && !t.parentId && t.projectId === p.id);
  const open = mine.filter(isOpen), done = mine.filter((t) => t.completedAt);
  const due = (t: Task) => t.deadline || t.date;
  const labels = new Map<string, { name: string; count: number }>();
  for (const t of open) for (const l of t.labels) { const k = l.toLowerCase(), x = labels.get(k) || { name: l, count: 0 }; x.count++; labels.set(k, x); }
  const monday = addDays(today, -((new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7));
  const weeks = Array.from({ length: 8 }, (_, i) => ({ from: addDays(monday, (i - 7) * 7), count: 0 }));
  for (const t of done) { const i = Math.floor(diffDays(weeks[0].from, instantToLocal(Date.parse(t.completedAt!), tz).date) / 7); if (weeks[i]) weeks[i].count++; }
  const loose = open.filter((t) => !sectionOf(t, p)).length;
  return {
    open: open.length, done: done.length, late: open.filter((t) => due(t) && due(t)! < today).length,
    soon: open.filter((t) => due(t) && due(t)! >= today && due(t)! <= addDays(today, 6)).length, undated: open.filter((t) => !due(t)).length,
    lists: [...(loose ? [{ name: 'No list', count: loose }] : []), ...(p.sections || []).map((s) => ({ name: s.name, count: open.filter((t) => sectionOf(t, p) === s.id).length }))],
    labels: [...labels.values()].sort((a, b) => b.count - a.count).slice(0, 8), weeks,
  };
}
