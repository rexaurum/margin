// A board's automations. Whoever makes a change (the app, an assistant, the Done
// button on a reminder) asks which further changes follow and sends them as
// ordinary ops, so the sync pipeline itself stays free of surprises.

import { addDays } from './dates';
import { hash, newOp } from './ops';
import { sectionOf } from './templates';
import type { Op, Project, Rule, RuleAction, Task } from './types';
import { isOpen } from './views';

/** a rule whose list has been removed does nothing */
const works = (r: Rule, p: Project) => !r.off && r.do.length > 0 && (r.on !== 'moved' || !!p.sections?.some((s) => s.id === r.sectionId));

function act(t: Task, a: RuleAction, p: Project, today: string, at: string, tasks: Task[]): Task {
  switch (a.t) {
    case 'done': return t.completedAt ? t : { ...t, completedAt: at };
    case 'archive': return t.archivedAt ? t : { ...t, archivedAt: at };
    case 'move': {
      if (!p.sections?.some((s) => s.id === a.sectionId) || t.sectionId === a.sectionId) return t;
      const there = tasks.filter((x) => x.projectId === p.id && x.sectionId === a.sectionId && !x.deletedAt && x.id !== t.id).map((x) => x.order);
      return { ...t, sectionId: a.sectionId, order: there.length ? Math.max(...there) + 1000 : t.order };
    }
    case 'top': {
      const there = tasks.filter((x) => x.projectId === p.id && (x.sectionId ?? null) === (t.sectionId ?? null) && !x.deletedAt && x.id !== t.id).map((x) => x.order);
      return there.length ? { ...t, order: Math.min(...there) - 1000 } : t;
    }
    case 'label': return t.labels.some((l) => l.toLowerCase() === a.label.toLowerCase()) ? t : { ...t, labels: [...t.labels, a.label] };
    case 'unlabel': return { ...t, labels: t.labels.filter((l) => l.toLowerCase() !== a.label.toLowerCase()) };
    case 'priority': return { ...t, priority: a.priority };
    case 'cover': return { ...t, cover: a.color };
    case 'date': return { ...t, date: a.days == null ? null : addDays(today, a.days), ...(a.days == null ? { time: null } : {}) };
    case 'deadline': return { ...t, deadline: a.days == null ? null : addDays(today, a.days) };
  }
}

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
export interface RuleContext { today: string; tasks: Task[]; at?: string }

/** the ops that turn `from` into `to`; ticking goes through complete/reopen so repeats and note lines follow */
function opsBetween(from: Task, to: Task, at: string, start?: Task): Op[] {
  const ops: Op[] = [];
  const fields: Record<string, unknown> = {};
  for (const k of ['sectionId', 'order', 'labels', 'priority', 'cover', 'date', 'time', 'deadline', 'archivedAt', 'ruleLog'] as const) if (!same(from[k], to[k])) fields[k] = to[k] ?? null;
  const ticks = !!to.completedAt && !from.completedAt;
  if (ticks && from.recurrence) {
    // a repeating card moves on to its next date, so it goes back to where it was
    delete fields.archivedAt;
    if (start) { fields.sectionId = start.sectionId ?? null; fields.order = start.order; } else delete fields.sectionId;
    if (same(fields.sectionId, from.sectionId)) { delete fields.sectionId; delete fields.order; }
  }
  if (Object.keys(fields).length) ops.push({ ...newOp('put', { kind: 'task', id: from.id, fields }), at });
  if (ticks) ops.push({ ...newOp('complete', { id: from.id, occurrence: from.date ?? null }), at });
  if (!to.completedAt && from.completedAt) ops.push({ ...newOp('reopen', { id: from.id }), at });
  return ops;
}

/** what a board's rules do after a card changed from `before` (undefined = new) to `after` */
export function followUps(before: Task | undefined, after: Task | undefined, p: Project | undefined, ctx: RuleContext): Op[] {
  if (!after || !p?.rules?.length || p.archived || after.deletedAt || after.parentId || after.seriesId) return [];
  const at = ctx.at || new Date().toISOString();
  const fired = new Set<string>();
  let prev = before, cur = after;
  // one rule may set off another, but none runs twice
  for (let i = 0; i < 5; i++) {
    const here = sectionOf(cur, p);
    const was = prev && prev.projectId === p.id ? sectionOf(prev, p) : null;
    const hits = p.rules.filter((r) => works(r, p) && !fired.has(r.id) && ((r.on === 'moved' && here === r.sectionId && was !== here) || (r.on === 'done' && !!cur.completedAt && !prev?.completedAt)));
    let next = cur;
    // taking a card out of the list that ticks things opens it again
    const ticksIn = (s: string | null) => !!s && p.rules!.some((r) => works(r, p) && r.on === 'moved' && r.sectionId === s && r.do.some((a) => a.t === 'done'));
    if (i === 0 && prev?.completedAt && cur.completedAt && was !== here && ticksIn(was) && !ticksIn(here)) next = { ...next, completedAt: null };
    for (const r of hits) { fired.add(r.id); for (const a of r.do) next = act(next, a, p, ctx.today, at, ctx.tasks); }
    if (next === cur) break;
    prev = cur;
    cur = next;
  }
  return opsBetween(after, cur, at, before && before.projectId === p.id ? before : undefined);
}

/** a button on a card */
export function pressRule(t: Task, r: Rule, p: Project, ctx: RuleContext): Op[] {
  const at = ctx.at || new Date().toISOString();
  return opsBetween(t, r.do.reduce((x, a) => act(x, a, p, ctx.today, at, ctx.tasks), t), at, t);
}

/** due-date rules that should have run by now; the ids are fixed, so a retry changes nothing */
export function dueRuleOps(tasks: Task[], projects: Project[], today: string, at = new Date().toISOString()): Op[] {
  const out: Op[] = [];
  for (const p of projects) {
    if (p.deletedAt || p.archived) continue;
    const rules = (p.rules || []).filter((r) => r.on === 'due' && works(r, p));
    if (!rules.length) continue;
    for (const t of tasks) {
      const due = t.deadline || t.date;
      if (t.projectId !== p.id || !due || !isOpen(t) || t.parentId) continue;
      const hits = rules.filter((r) => t.ruleLog?.[r.id] !== due && today >= addDays(due, -(r.days || 0)));
      if (!hits.length) continue;
      let next: Task = { ...t, ruleLog: { ...t.ruleLog, ...Object.fromEntries(hits.map((r) => [r.id, due])) } };
      for (const r of hits) for (const a of r.do) next = act(next, a, p, today, at, tasks);
      const key = hash(`${t.id}|${due}|${hits.map((r) => r.id).join()}`);
      out.push(...opsBetween(t, next, at, t).map((o, i) => ({ ...o, opId: `auto_${key}_${i}` })));
    }
  }
  return out;
}

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
export function describeRule(r: Rule, p: Pick<Project, 'sections'>): string {
  const list = (id?: string | null) => { const s = p.sections?.find((x) => x.id === id); return s ? `“${s.name}”` : 'a list that’s gone'; };
  const when = r.on === 'moved' ? `When a card lands in ${list(r.sectionId)}`
    : r.on === 'done' ? 'When a card is ticked'
    : r.on === 'button' ? `Button “${r.name || 'Button'}”`
    : !r.days ? 'On the day a card is due' : r.days > 0 ? `${plural(r.days, 'day')} before a card is due` : `${plural(-r.days, 'day')} after a card is due`;
  const day = (d: number | null, what: string) => (d == null ? `clear the ${what}` : `set the ${what} to ${d === 0 ? 'today' : d === 1 ? 'tomorrow' : `${plural(d, 'day')} from now`}`);
  const what = r.do.map((a) => {
    switch (a.t) {
      case 'done': return 'tick it';
      case 'archive': return 'archive it';
      case 'top': return 'put it at the top';
      case 'move': return `move it to ${list(a.sectionId)}`;
      case 'label': return `add @${a.label}`;
      case 'unlabel': return `remove @${a.label}`;
      case 'priority': return a.priority === 4 ? 'clear the priority' : `make it P${a.priority}`;
      case 'cover': return a.color ? `colour it ${a.color}` : 'remove its colour';
      case 'date': return day(a.days, 'date');
      case 'deadline': return day(a.days, 'deadline');
    }
  });
  return `${when}: ${what.join(', ') || 'do nothing'}`;
}
