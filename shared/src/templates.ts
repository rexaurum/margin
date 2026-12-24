// Templates: a project's shape with dates stored as "days after the start".

import { addDays, diffDays } from './dates';
import { firstOnOrAfter } from './recurrence';
import type { CustomField, Project, Rule, Section, Task, Template, TemplateTask } from './types';

/** the task's section if its project still has it */
export const sectionOf = (t: Task, p?: Project | null): string | null => (t.sectionId && p?.sections?.some((s) => s.id === t.sectionId) ? t.sectionId : null);

export function templateFromProject(p: Project, tasks: Task[]): Pick<Template, 'name' | 'sections' | 'tasks' | 'layout' | 'color' | 'fields' | 'rules'> {
  // finished tasks count too, so a completed project makes a good template
  const mine = tasks.filter((t) => t.projectId === p.id && !t.deletedAt && !t.seriesId).sort((a, b) => a.order - b.order);
  const ids = new Set(mine.map((t) => t.id));
  const dates = mine.flatMap((t) => [t.date, t.deadline]).filter((d): d is string => !!d).sort();
  const rel = (d?: string | null) => (d ? diffDays(dates[0], d) : null);
  return {
    name: p.name, layout: p.layout ?? null, color: p.color ?? null, fields: p.fields ?? null, rules: p.rules ?? null, sections: (p.sections || []).map((s) => ({ ...s })),
    tasks: mine.map((t): TemplateTask => ({
      key: t.id, title: t.title, description: t.description || undefined, day: rel(t.date), deadlineDay: rel(t.deadline), time: t.time ?? null,
      durationMin: t.durationMin ?? null, priority: t.priority, labels: [...t.labels], sectionId: sectionOf(t, p),
      parentKey: t.parentId && ids.has(t.parentId) ? t.parentId : null, recurrence: t.recurrence ? { ...t.recurrence, anchor: null } : null, cover: t.cover ?? null, custom: t.custom ?? null,
    })),
  };
}

export interface TemplatePlan { sections: Section[]; /** for a new project */ fields: CustomField[]; rules: Rule[]; tasks: { id: string; fields: Partial<Task> }[] }

/** what to create; `existing` sections with the same name are reused */
export function planTemplate(t: Pick<Template, 'sections' | 'tasks' | 'fields' | 'rules'>, o: { projectId: string | null; start: string; tz: string; existing?: Section[]; uid: (prefix: string) => string; order?: number }): TemplatePlan {
  const sections = [...(o.existing || [])];
  const sec = new Map<string, string>();
  if (o.projectId) {
    for (const s of t.sections) {
      let hit = sections.find((x) => x.name.trim().toLowerCase() === s.name.trim().toLowerCase());
      if (!hit) sections.push((hit = { ...s, id: o.uid('s_') }));
      sec.set(s.id, hit.id);
    }
  }
  const ids = new Map(t.tasks.map((x) => [x.key, o.uid('t_')]));
  const base = o.order ?? Date.now();
  return {
    sections,
    fields: t.fields || [],
    rules: (t.rules || []).map((r) => ({ ...r, id: o.uid('r_'), sectionId: r.sectionId ? sec.get(r.sectionId) ?? r.sectionId : r.sectionId, do: r.do.map((a) => (a.t === 'move' ? { ...a, sectionId: sec.get(a.sectionId) ?? a.sectionId } : a)) })),
    tasks: t.tasks.filter((x) => x.title.trim()).map((x, i) => {
      let date = x.day == null ? null : addDays(o.start, x.day);
      if (date && x.recurrence) date = firstOnOrAfter({ ...x.recurrence, anchor: null }, date);
      return {
        id: ids.get(x.key)!,
        fields: {
          title: x.title.trim(), description: x.description, projectId: o.projectId, sectionId: (x.sectionId && sec.get(x.sectionId)) || null,
          date, time: date ? x.time ?? null : null, tz: o.tz, durationMin: x.durationMin ?? null, deadline: x.deadlineDay == null ? null : addDays(o.start, x.deadlineDay),
          priority: x.priority, labels: [...x.labels], recurrence: x.recurrence ?? null, parentId: (x.parentKey && ids.get(x.parentKey)) || null, cover: x.cover ?? null, custom: x.custom ?? null, order: base + i,
        },
      };
    }),
  };
}

const T = (title: string, day: number | null = null, sectionId: string | null = null): TemplateTask => ({ key: title, title, day, sectionId, priority: 4, labels: [] });
/** ready-made starting points the user can copy and change */
export const STARTER_TEMPLATES: Pick<Template, 'name' | 'sections' | 'tasks' | 'layout'>[] = [
  { name: 'Weekly review', layout: 'list', sections: [], tasks: [T('Empty the Inbox', 0), T('Check what’s overdue', 0), T('Look at next week’s calendar', 0), T('Pick three things that matter next week', 0)] },
  {
    name: 'Trip', layout: 'list', sections: [{ id: 'book', name: 'Book' }, { id: 'pack', name: 'Pack' }, { id: 'go', name: 'Before leaving' }],
    tasks: [T('Book transport', 0, 'book'), T('Book somewhere to stay', 1, 'book'), T('Check passport and ID', 1, 'book'), T('Clothes', 12, 'pack'), T('Chargers', 12, 'pack'), T('Medicine and toiletries', 13, 'pack'), T('Take out the rubbish', 14, 'go'), T('Lock up', 14, 'go')],
  },
  {
    name: 'App release', layout: 'board', sections: [{ id: 'todo', name: 'To do' }, { id: 'doing', name: 'Doing' }, { id: 'done', name: 'Ready' }],
    tasks: [T('Decide what’s in this version', 0, 'todo'), T('Build it', 1, 'todo'), T('Test on a real phone', 5, 'todo'), T('Write the store description', 6, 'todo'), T('Publish', 7, 'todo')],
  },
];
