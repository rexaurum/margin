import { describe, expect, it } from 'vitest';
import {
  activeProjects, applyOp, archivedCards, archivedProjects, awayIds, boardCards, boardColumns, boardStats, describeRule, dueRuleOps, fieldValue, followUps, isOpen, labelColor, matchCard, newLists, NO_FILTER, overLimit,
  placeFields, planTemplate, pressRule, sortCards, spanOf, templateFromProject, todayView, upcomingView, type Kind, type Op, type Project, type RecordOf, type Rule, type Store, type Task,
} from '../src';

const today = '2026-12-25', at = '2026-12-25T01:00:00Z', now = Date.parse(at);
let n = 0;
const uid = (p: string) => `${p}${n++}`;
const T = (f: Partial<Task>): Task => ({ id: `t${n++}`, title: 'x', labels: [], priority: 4, order: n, projectId: 'p', createdAt: at, updatedAt: at, ...f });
const lists = [{ id: 'todo', name: 'To do' }, { id: 'doing', name: 'Doing', limit: 1 }, { id: 'done', name: 'Done' }];
const P = (f: Partial<Project> = {}): Project => ({ id: 'p', name: 'Proj', order: 1, createdAt: at, updatedAt: at, sections: lists, ...f });
function world(p: Project, ...tasks: Task[]) {
  const m = new Map<string, any>([['project' + p.id, p], ...tasks.map((t): [string, any] => ['task' + t.id, t])]);
  const store: Store = { get: <K extends Kind>(k: K, id: string) => m.get(k + id) as RecordOf<K>, put: (k, r) => { m.set(k + r.id, r); } };
  const all = () => [...m.entries()].filter(([k]) => k.startsWith('task')).map(([, t]) => t as Task);
  const run = (op: object, id: string) => {
    const before = store.get('task', id);
    applyOp(store, { opId: uid('o'), at, ...op } as Op);
    const more = followUps(before, store.get('task', id), store.get('project', p.id), { today, tasks: all(), at });
    more.forEach((o) => applyOp(store, o));
    return store.get('task', id)!;
  };
  return { store, all, move: (id: string, sectionId: string) => run({ t: 'put', kind: 'task', id, fields: { sectionId } }, id), tick: (id: string) => run({ t: 'complete', id, occurrence: store.get('task', id)!.date ?? null }, id) };
}

describe('boards', () => {
  it('keeps finished cards for a week, then archives them', () => {
    const p = P();
    const tasks = [
      T({ id: 'a', sectionId: 'todo', order: 2 }), T({ id: 'b', sectionId: 'todo', order: 1 }), T({ id: 'c', sectionId: 'removed' }),
      T({ id: 'new', sectionId: 'done', completedAt: '2026-12-24T00:00:00Z' }), T({ id: 'old', sectionId: 'done', completedAt: '2026-12-01T00:00:00Z' }),
      T({ id: 'away', archivedAt: at }), T({ id: 'sub', parentId: 'a' }), T({ id: 'rec', seriesId: 'a', completedAt: at }), T({ id: 'else', projectId: 'q' }),
    ];
    const cols = boardColumns(boardCards(tasks, p, now), p);
    expect(cols.map((c) => c.cards.map((x) => x.task.id))).toEqual([['c'], ['b', 'a'], [], ['new']]);
    expect(archivedCards(tasks, p, now).map((t) => t.id)).toEqual(['away', 'old']);
    expect(isOpen(tasks[5])).toBe(false);
  });
  it('shows a card on a second board with a place of its own', () => {
    const t = T({ id: 'm', projectId: 'q', sectionId: 's9', mirrors: [{ projectId: 'p', sectionId: 'doing', order: 5 }] });
    expect(boardCards([t], P(), now)[0]).toMatchObject({ sectionId: 'doing', order: 5, mirrored: true });
    expect(placeFields(t, P(), 'done', 9)).toEqual({ mirrors: [{ projectId: 'p', sectionId: 'done', order: 9 }] });
    const w = world(P(), t);
    applyOp(w.store, { t: 'put', kind: 'task', id: 'm', opId: 'mv', at, fields: { projectId: 'p' } } as Op);
    expect(w.store.get('task', 'm')).toMatchObject({ projectId: 'p', mirrors: [] }); // never twice on one board
  });
  it('limits, sorts, finds and spans', () => {
    const p = P(), tasks = [T({ title: 'b', sectionId: 'doing', deadline: '2026-12-30', labels: ['Art'] }), T({ title: 'a', sectionId: 'doing', date: '2026-12-26', deadline: '2026-12-28', priority: 1 }), T({ title: 'c', sectionId: 'doing', completedAt: at })];
    const doing = boardColumns(boardCards(tasks, p, now), p)[2];
    expect(overLimit(doing)).toBe(true);
    expect(sortCards(doing.cards, 'due').map((c) => c.task.title)).toEqual(['a', 'b', 'c']);
    expect(sortCards(doing.cards, 'name').map((c) => c.task.title)).toEqual(['a', 'b', 'c']);
    expect(tasks.filter((t) => matchCard(t, { ...NO_FILTER, labels: ['art'] }, today)).map((t) => t.title)).toEqual(['b']);
    expect(tasks.filter((t) => matchCard(t, { ...NO_FILTER, due: 'none' }, today)).map((t) => t.title)).toEqual(['c']);
    expect(spanOf(tasks[1])).toEqual({ from: '2026-12-26', to: '2026-12-28' });
    expect(labelColor('Art')).toBe(labelColor('art'));
  });
  it('counts what the dashboard shows', () => {
    const s = boardStats([T({ sectionId: 'todo', date: '2026-12-20', labels: ['x'] }), T({ sectionId: 'todo', deadline: '2026-12-31', labels: ['X', 'y'] }), T({}), T({ completedAt: '2026-12-15T00:00:00Z' }), T({ completedAt: at }), T({ completedAt: '2025-01-01T00:00:00Z' })], P(), today, 'UTC');
    expect([s.open, s.done, s.late, s.soon, s.undated]).toEqual([3, 3, 1, 1, 1]);
    expect(s.lists).toEqual([{ name: 'No list', count: 1 }, { name: 'To do', count: 2 }, { name: 'Doing', count: 0 }, { name: 'Done', count: 0 }]);
    expect(s.labels.map((l) => l.count)).toEqual([2, 1]);
    expect(s.weeks.map((w) => w.count)).toEqual([0, 0, 0, 0, 0, 0, 1, 1]);
    expect(s.weeks[7].from).toBe('2026-12-21');
  });
  it('checks custom field values', () => {
    const f = (type: any, options?: string[]) => ({ id: 'f', name: 'F', type, options });
    expect([fieldValue(f('number'), '3.5'), fieldValue(f('number'), 'x'), fieldValue(f('check'), 'yes'), fieldValue(f('choice', ['Big']), 'big'), fieldValue(f('choice', ['Big']), 'no'), fieldValue(f('date'), '2026-01-01'), fieldValue(f('text'), '')]).toEqual([3.5, undefined, true, 'Big', undefined, '2026-01-01', null]);
  });
});

describe('the project archive', () => {
  it('takes a finished project out of every list, latest first', () => {
    const ps = [P({ id: 'a', order: 2 }), P({ id: 'b', order: 3, pinned: true }), P({ id: 'x', archived: true, archivedAt: '2026-12-01T00:00:00Z' }), P({ id: 'y', archived: true, archivedAt: '2026-12-02T00:00:00Z' })];
    expect(activeProjects(ps).map((p) => p.id)).toEqual(['b', 'a']);
    expect(archivedProjects(ps).map((p) => p.id)).toEqual(['y', 'x']);
    const tasks = [T({ projectId: 'x', date: today }), T({ projectId: 'a', date: today, id: 'keep' }), T({ projectId: 'a', date: today, archivedAt: at })];
    expect(todayView(tasks, today, awayIds(ps)).due.map((t) => t.id)).toEqual(['keep']);
    expect(upcomingView(tasks, today, awayIds(ps)).days.flatMap((d) => d.tasks).map((t) => t.id)).toEqual(['keep']);
  });
});

describe('automations', () => {
  const fresh = newLists(['To do', 'Doing', 'Done'], uid);
  const [todo, doing, done] = fresh.sections.map((s) => s.id);
  const p = P(fresh);
  it('ticks what lands in Done, moves what is ticked, and undoes both', () => {
    const w = world(p, T({ id: 'a', sectionId: todo }), T({ id: 'b', sectionId: todo }));
    expect(w.move('a', done).completedAt).toBe(at);
    expect(w.move('a', doing)).toMatchObject({ completedAt: null, sectionId: doing });
    expect(w.tick('b')).toMatchObject({ completedAt: at, sectionId: done });
    expect(newLists(['Ideas', 'Later'], uid).rules).toEqual([]);
  });
  it('sends a repeating card back to its list on the next date', () => {
    const w = world(p, T({ id: 'r', sectionId: doing, date: today, recurrence: { freq: 'day', interval: 1, mode: 'fixed', text: 'every day' } }));
    expect(w.move('r', done)).toMatchObject({ sectionId: doing, date: '2026-12-26' });
    expect(w.store.get('task', `r@${today}`)!.completedAt).toBe(at);
    expect(w.tick('r')).toMatchObject({ sectionId: doing, date: '2026-12-27' });
  });
  it('chains rules without looping, and skips rules that are off or whose list is gone', () => {
    const R = (r: Partial<Rule>): Rule => ({ id: uid('r'), on: 'moved', do: [], ...r });
    const loop = P({ rules: [R({ sectionId: 'todo', do: [{ t: 'move', sectionId: 'doing' }] }), R({ sectionId: 'doing', do: [{ t: 'move', sectionId: 'todo' }, { t: 'label', label: 'seen' }] }), R({ sectionId: 'nope', do: [{ t: 'done' }] }), R({ sectionId: 'done', do: [{ t: 'done' }], off: true })] });
    const w = world(loop, T({ id: 'a', sectionId: null }));
    expect(w.move('a', 'todo')).toMatchObject({ sectionId: 'todo', labels: ['seen'] });
    expect(w.move('a', 'done').completedAt ?? null).toBeNull();
  });
  it('presses card buttons and runs due rules once', () => {
    const b: Rule = { id: 'b', on: 'button', name: 'Send', do: [{ t: 'deadline', days: 3 }, { t: 'priority', priority: 1 }, { t: 'cover', color: 'teal' }, { t: 'top' }] };
    const late: Rule = { id: 'l', on: 'due', days: -1, do: [{ t: 'move', sectionId: 'doing' }] };
    const q = P({ rules: [b, late] }), t = T({ id: 'a', sectionId: 'todo', order: 50 }), w = world(q, t, T({ id: 'z', sectionId: 'todo', order: 10 }));
    pressRule(t, b, q, { today, tasks: w.all(), at }).forEach((o) => applyOp(w.store, o));
    expect(w.store.get('task', 'a')).toMatchObject({ deadline: '2026-12-28', priority: 1, cover: 'teal', order: -990 });
    expect(dueRuleOps(w.all(), [q], '2026-12-28')).toEqual([]);
    const ops = dueRuleOps(w.all(), [q], '2026-12-29', at);
    expect(ops.map((o) => o.opId)).toEqual(dueRuleOps(w.all(), [q], '2026-12-29', at).map((o) => o.opId));
    ops.forEach((o) => applyOp(w.store, o));
    expect(w.store.get('task', 'a')!.sectionId).toBe('doing');
    expect(dueRuleOps(w.all(), [q], '2026-12-30')).toEqual([]);
    expect(describeRule(b, q)).toBe('Button “Send”: set the deadline to 3 days from now, make it P1, colour it teal, put it at the top');
    expect(describeRule(late, q)).toBe('1 day after a card is due: move it to “Doing”');
  });
  it('copies lists, fields and automations into a template', () => {
    const src = P({ ...fresh, color: 'rose', fields: [{ id: 'c', name: 'Cost', type: 'number' }] });
    const plan = planTemplate(templateFromProject(src, [T({ sectionId: done, custom: { c: 4 } })]), { projectId: 'n', start: today, tz: 'UTC', uid });
    expect(plan.rules[0]).toMatchObject({ on: 'moved', sectionId: plan.sections[2].id });
    expect(plan.rules[1].do).toEqual([{ t: 'move', sectionId: plan.sections[2].id }]);
    expect([plan.fields[0].name, plan.tasks[0].fields.custom]).toEqual(['Cost', { c: 4 }]);
  });
});
