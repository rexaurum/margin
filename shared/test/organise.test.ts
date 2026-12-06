import { describe, expect, it } from 'vitest';
import { applyOp, describeQuery, expandGroups, filterTasks, groupTasks, normalizeQuery, planTemplate, projectTree, sectionOf, STARTER_TEMPLATES, templateFromProject, type FilterQuery, type Kind, type Op, type Project, type RecordOf, type Store, type Task } from '../src';

const today = '2026-12-07'; // Monday
const at = '2026-12-01T00:00:00Z';
let n = 0;
const T = (f: Partial<Task>): Task => ({ id: `t${n++}`, title: 'x', labels: [], priority: 4, order: n, projectId: null, createdAt: at, updatedAt: at, ...f });
const P = (f: Partial<Project>): Project => ({ id: 'p', name: 'Proj', order: 1, createdAt: at, updatedAt: at, ...f });

describe('saved filters', () => {
  const tasks = [
    T({ title: 'late', date: '2026-12-01', priority: 1, labels: ['Calls'] }),
    T({ title: 'now', date: today, projectId: 'p' }),
    T({ title: 'sunday', date: '2026-12-13', priority: 2 }),
    T({ title: 'monday next', date: '2026-12-14', labels: ['calls', 'home'] }),
    T({ title: 'someday', description: 'Ring the BANK' }),
    T({ title: 'deadline only', deadline: '2026-12-10', projectId: 'arch' }),
    T({ title: 'done', date: today, completedAt: at }), T({ title: 'gone', date: today, deletedAt: at }),
  ];
  const run = (q: Partial<FilterQuery>, arch = new Set<string>()) => filterTasks(tasks, q, today, arch).map((t) => t.title);

  it('matches dates, priority, project, labels and words', () => {
    expect(run({})).toEqual(['late', 'now', 'deadline only', 'sunday', 'monday next', 'someday']);
    expect(run({ when: 'today' })).toEqual(['late', 'now']);
    expect(run({ when: 'week' })).toEqual(['now', 'deadline only', 'sunday']);
    expect(run({ when: 'none' })).toEqual(['someday']);
    expect(run({ priorities: [1, 2] })).toEqual(['late', 'sunday']);
    expect(run({ projects: ['p'] })).toEqual(['now']);
    expect(run({ projects: ['inbox'], when: 'overdue' })).toEqual(['late']);
    expect(run({ labels: ['calls'] })).toEqual(['late', 'monday next']);
    expect(run({ labels: ['calls'], notLabels: ['Home'] })).toEqual(['late']);
    expect(run({ text: ' bank ' })).toEqual(['someday']);
    expect(run({ deadline: 'week' })).toEqual(['deadline only']);
    expect(run({ deadline: 'week' }, new Set(['arch']))).toEqual([]);
  });
  it('groups, describes and survives a damaged query', () => {
    const list = filterTasks(tasks, { when: 'dated' }, today);
    expect(groupTasks(list, 'date', today, []).map((g) => g.title)).toEqual(['Overdue', 'Today', 'Thursday', 'Sunday', 'Mon 14 Dec']);
    expect(groupTasks(list, 'project', today, [P({})]).map((g) => g.title)).toEqual(['Inbox', 'Proj']);
    expect(groupTasks(list, 'label', today, []).map((g) => [g.title, g.tasks.length])).toEqual([['@Calls', 2], ['@home', 1], ['No label', 3]]);
    expect(describeQuery({ when: 'week', priorities: [2, 1], labels: ['calls'] }, [])).toBe('Next 7 days · P1, P2 · @calls');
    expect(normalizeQuery({ labels: null as never, text: undefined })).toMatchObject({ labels: [], text: '', when: 'any' });
  });
});

describe('templates and sections', () => {
  const uid = (() => { let i = 0; return (p: string) => `${p}${i++}`; })();
  const p = P({ sections: [{ id: 's1', name: 'Book' }, { id: 's2', name: 'Pack' }], layout: 'board' });
  const tasks = [
    T({ id: 'a', title: 'Flights', projectId: 'p', date: '2026-12-10', time: '09:00', sectionId: 's1', completedAt: at }),
    T({ id: 'b', title: 'Compare', projectId: 'p', parentId: 'a', deadline: '2026-12-12' }),
    T({ id: 'c', title: 'Standup', projectId: 'p', date: '2026-12-11', sectionId: 'removed', recurrence: { freq: 'week', interval: 1, byDay: [5], mode: 'fixed', anchor: '2026-12-11', text: 'every Friday' } }),
    T({ id: 'c@x', title: 'Standup', projectId: 'p', seriesId: 'c', completedAt: at }), T({ title: 'Other', projectId: 'q' }),
  ];

  it('turns a project into a template and back with shifted dates', () => {
    const tpl = templateFromProject(p, tasks);
    expect(tpl.tasks.map((x) => [x.title, x.day, x.deadlineDay, x.sectionId])).toEqual([['Flights', 0, null, 's1'], ['Compare', null, 2, null], ['Standup', 1, null, null]]);
    const plan = planTemplate(tpl, { projectId: 'new', start: '2027-02-01', tz: 'Australia/Sydney', uid, existing: [{ id: 'old', name: 'book' }] });
    expect(plan.sections.map((s) => s.name)).toEqual(['book', 'Pack']);
    const [f, c, s] = plan.tasks;
    expect(f.fields).toMatchObject({ date: '2027-02-01', time: '09:00', sectionId: 'old', projectId: 'new' });
    expect(f.fields.completedAt).toBeUndefined();
    expect(c.fields).toMatchObject({ date: null, deadline: '2027-02-03', parentId: f.id });
    expect(s.fields.date).toBe('2027-02-05'); // the next Friday
    for (const t of STARTER_TEMPLATES) expect(planTemplate(t, { projectId: 'n', start: today, tz: 'UTC', uid }).tasks).toHaveLength(t.tasks.length);
  });

  it('clears the section when a task changes project, and ignores a removed one', () => {
    const m = new Map<string, any>();
    const store: Store = { get: <K extends Kind>(k: K, id: string) => m.get(k + id) as RecordOf<K>, put: (k, r) => { m.set(k + r.id, r); } };
    const put = (kind: Kind, id: string, fields: object) => applyOp(store, { t: 'put', kind, id, opId: `o${n++}`, at, fields } as Op);
    put('task', 'a', { title: 'A', projectId: 'p', sectionId: 's1' });
    put('task', 'a', { projectId: 'p', title: 'B' });
    expect(store.get('task', 'a')!.sectionId).toBe('s1');
    put('task', 'a', { projectId: 'q' });
    expect(store.get('task', 'a')!.sectionId).toBeNull();
    expect(sectionOf(tasks[2], p)).toBeNull();
    put('filter', 'f', { name: 'F' });
    put('template', 'm', { name: 'M' });
    expect([store.get('filter', 'f')!.query.when, store.get('template', 'm')!.tasks]).toEqual(['any', []]);
  });
});

describe('project groups', () => {
  const G = (id: string, f = {}) => ({ id, name: id, order: 1, createdAt: at, updatedAt: at, ...f });
  const groups = [G('apps', { order: 2 }), G('work'), G('gone', { deletedAt: at })];
  const ps = [P({ id: 'a', parentId: 'apps', pinned: true }), P({ id: 'b', parentId: 'gone' }), P({ id: 'c', parentId: 'never-synced' }), P({ id: 'd', parentId: 'work', archived: true }), P({ id: 'e', parentId: 'work' })];
  it('sorts projects, treating a missing group as none', () => {
    const t = projectTree(ps, groups);
    expect(t.groups.map((g) => [g.group.id, g.projects.map((p) => p.id)])).toEqual([['work', ['e']], ['apps', ['a']]]);
    expect([t.pinned, t.loose].map((l) => l.map((p) => p.id))).toEqual([['a'], ['b', 'c']]);
  });
  it('filters by whatever is in a group now', () => {
    const tasks = [T({ title: 'in a', projectId: 'a' }), T({ title: 'in e', projectId: 'e' }), T({ title: 'inbox' })];
    const run = (...projects: string[]) => filterTasks(tasks, expandGroups({ projects }, ps, groups), today).map((t) => t.title);
    expect(run('group:apps')).toEqual(['in a']);
    expect(run('group:work', 'inbox')).toEqual(['in e', 'inbox']);
    expect(run('group:gone')).toEqual([]); // not everything
    expect(describeQuery({ projects: ['group:apps', 'group:gone'] }, ps, groups)).toBe('apps, Deleted group');
  });
});
