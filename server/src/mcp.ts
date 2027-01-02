// MCP interface for authorised assistants (Claude, ChatGPT, …). Every tool runs
// through the same op pipeline and per-user scope as the app itself.

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type { Request, Response } from 'express';
import { z } from 'zod';
import {
  addDays, findSlots, taskItems, upNext, activeProjects, archivedProjects, awayIds, boardCards, archivedCards, COLORS, describeRule, expandGroups, fieldValue, isOpen, newLists, orderAt, STARTER_LISTS, backlinksTo, blockMarkdown, plainText, describeRecurrence, eventItems, filterTasks, fromMin, describeHabit, describeQuery, doneDates, formatDuration, habitDayId, habitDue, habitStreak, habitWeek, isActive, reviewMarkdown, weekStart, weekSummary, planTemplate, sectionOf, isValidDate, formatDay, inboxView, markdownToBlocks, newOp, parseQuickAdd, todayIn,
  todayView, uid, upcomingView, type Color, type Note, type Op, type Project, type Section, type Task,
} from '@margin/shared';
import { allRecords, applyWithRules, ftsSearch, getRecord, type DB } from './db';
import { eventsBetween } from './calendar';
import { bearer, userForToken, type User } from './auth';
import type { Social } from './social';
import { socialTools } from './social/mcp';
import { intelTools } from './intel/mcp';

const text = (s: string) => ({ content: [{ type: 'text' as const, text: s }] });
const fail = (s: string) => ({ content: [{ type: 'text' as const, text: s }], isError: true });

function fmtTask(t: Task, projects: Map<string, Project>, today: string): string {
  const bits = [`[${t.completedAt ? 'x' : ' '}] ${t.title}`, `id:${t.id}`];
  if (t.date) bits.push(`date:${t.date}${t.time ? ' ' + t.time : ''} (${formatDay(t.date, today)})`);
  if (t.deadline) bits.push(`deadline:${t.deadline}`);
  if (t.durationMin) bits.push(`duration:${t.durationMin}m`);
  if (t.priority < 4) bits.push(`p${t.priority}`);
  bits.push(t.projectId ? `#${projects.get(t.projectId)?.name ?? 'project'}` : '#Inbox');
  const section = t.projectId ? projects.get(t.projectId)?.sections?.find((s) => s.id === t.sectionId) : undefined;
  if (section) bits.push(`section:${section.name}`);
  for (const f of (t.projectId && projects.get(t.projectId)?.fields) || []) if (t.custom?.[f.id] != null) bits.push(`${f.name}:${t.custom[f.id] === true ? 'yes' : t.custom[f.id]}`);
  if (t.archivedAt) bits.push('archived');
  if (t.labels.length) bits.push(t.labels.map((l) => '@' + l).join(' '));
  if (t.recurrence) bits.push(`repeats:${describeRecurrence(t.recurrence)}`);
  if (t.source) bits.push(`from-note:${t.source.noteId}`);
  if (t.parentId) bits.push(`subtask-of:${t.parentId}`);
  return bits.join(' · ');
}

export function buildMcpServer(db: DB, user: User, baseUrl: string, social?: Social): McpServer {
  const server = new McpServer({ name: 'margin', version: '0.1.0' }, {
    instructions: 'Margin is the user\'s task and notes app. Use list_tasks view=today for "what should I do today". Prefer add_task with natural `text` (e.g. "Call Ana tomorrow 3pm #Work p2"). Tasks created from notes link back to their source line. Destructive changes go to Trash and can be restored in the app. Social Studio posts can only be saved as drafts here: the user reviews, schedules and publishes them in Margin. For what to make next, read content_research, then save full briefs with save_content_idea.',
  });
  const run = (ops: Op[]) => {
    const r = applyWithRules(db, user.id, ops, user.tz);
    const bad = r.find((x) => !x.ok);
    if (bad) throw new Error(bad.error || 'change rejected');
    return r;
  };
  const today = () => todayIn(user.tz);
  const projects = () => new Map(allRecords(db, user.id, 'project').filter((p) => !p.deletedAt).map((p) => [p.id, p]));
  const groups = () => allRecords(db, user.id, 'group');
  const findProject = (name: string, create: boolean, lists: string[] = STARTER_LISTS): string | null => {
    const named = [...projects().values()].filter((x) => x.name.toLowerCase() === name.replace(/^#/, '').toLowerCase());
    const p = named.find((x) => !x.archived) || (create ? undefined : named[0]); // a new project may reuse an archived one's name
    if (p) return p.id;
    if (!create) throw new Error(`No project named "${name}"`);
    const id = uid('p_');
    run([newOp('put', { kind: 'project', id, fields: { name: name.replace(/^#/, ''), ...newLists(lists, uid) } })]);
    return id;
  };
  const findSection = (name: string, projectId: string | null | undefined): string => {
    const list = (projectId && projects().get(projectId)?.sections) || [];
    const s = list.find((x) => x.name.toLowerCase() === name.toLowerCase());
    if (!s) throw new Error(list.length ? `No section named "${name}". Sections: ${list.map((x) => x.name).join(', ')}` : 'That project has no sections.');
    return s.id;
  };
  const byName = <T extends { name: string; deletedAt?: string | null }>(list: T[], name: string, what: string): T => {
    const live = list.filter((x) => !x.deletedAt);
    const hit = live.find((x) => x.name.toLowerCase() === name.toLowerCase());
    if (!hit) throw new Error(`No ${what} named "${name}". ${live.length ? `Available: ${live.map((x) => x.name).join(', ')}` : `There are no ${what}s yet.`}`);
    return hit;
  };
  /** custom field values by name, merged into what the task has */
  const customOf = (values: Record<string, string | number | boolean | null>, projectId: string | null | undefined, now: Task['custom']) => {
    const list = (projectId && projects().get(projectId)?.fields) || [];
    const out = { ...now };
    for (const [name, raw] of Object.entries(values)) {
      const f = list.find((x) => x.name.toLowerCase() === name.toLowerCase());
      if (!f) throw new Error(`No field named "${name}". ${list.length ? `Fields: ${list.map((x) => x.name).join(', ')}` : 'That project has no custom fields.'}`);
      const v = fieldValue(f, raw);
      if (v === undefined) throw new Error(`"${raw}" doesn’t fit the ${f.type} field ${f.name}.${f.options?.length ? ` Choices: ${f.options.join(', ')}` : ''}`);
      out[f.id] = v;
    }
    return out;
  };
  const link = (kind: string, id: string) => `${baseUrl}/${kind === 'task' ? 'task' : 'notes'}/${id}`;

  server.registerTool('search', {
    title: 'Search Margin',
    description: 'Full-text search across tasks, notes and projects. Returns ids usable with `fetch`.',
    inputSchema: { query: z.string().describe('Words to search for') },
    annotations: { readOnlyHint: true },
  }, async ({ query }) => {
    const hits = ftsSearch(db, user.id, query, 20).map((h) => ({ id: `${h.kind}:${h.id}`, title: h.title || '(untitled)', url: link(h.kind, h.id), snippet: h.snippet }));
    return text(JSON.stringify({ results: hits }));
  });

  server.registerTool('fetch', {
    title: 'Fetch a task or note',
    description: 'Full content of a search result by id ("task:<id>" or "note:<id>").',
    inputSchema: { id: z.string() },
    annotations: { readOnlyHint: true },
  }, async ({ id }) => {
    const [kind, rid] = id.includes(':') ? id.split(/:(.*)/s) : ['task', id];
    if (kind === 'note') {
      const n = getRecord(db, user.id, 'note', rid);
      if (!n || n.deletedAt) return fail('Note not found');
      const lines = blockMarkdown(n.blocks);
      const md = n.blocks.map((b, i) => `${lines[i]}${b.type === 'table' || b.type === 'code' ? '\n' : '  '}<!-- block:${b.id}${b.taskId ? ` task:${b.taskId}` : ''} -->`).join('\n');
      const linkedFrom = backlinksTo(n, allRecords(db, user.id, 'note')).map((l) => ({ id: `note:${l.note.id}`, title: l.note.title, line: l.snippet }));
      return text(JSON.stringify({ id, title: n.title, text: md, url: link('note', n.id), metadata: { tags: n.tags, updatedAt: n.updatedAt, linkedFrom } }));
    }
    const t = getRecord(db, user.id, 'task', rid);
    if (!t || t.deletedAt) return fail('Task not found');
    const subs = allRecords(db, user.id, 'task').filter((s) => s.parentId === t.id && !s.deletedAt).sort((x, y) => x.order - y.order);
    const body = [fmtTask(t, projects(), today()), t.description ? `\n${t.description}` : '', t.source ? `\nSource line (note ${t.source.noteTitle ?? t.source.noteId}): "${t.source.excerpt}"` : '', subs.length ? `\n\nSubtasks:\n${subs.map((s) => fmtTask(s, projects(), today())).join('\n')}` : ''].join('');
    return text(JSON.stringify({ id, title: t.title, text: body, url: link('task', t.id), metadata: { completed: !!t.completedAt } }));
  });

  server.registerTool('list_events', {
    title: 'List calendar events',
    description: 'Read-only events from the calendars the user connected to Margin (Google, Outlook, iCloud), in their time zone. Use with list_tasks to plan a day or find free time.',
    inputSchema: {
      from: z.string().optional().describe('First day, YYYY-MM-DD (default today)'),
      days: z.number().int().min(1).max(31).default(1),
    },
    annotations: { readOnlyHint: true },
  }, async ({ from, days }) => {
    const start = from || today();
    if (!isValidDate(start)) return fail('from must be YYYY-MM-DD');
    const end = addDays(start, days - 1);
    const items = eventItems(eventsBetween(db, user.id, start, end, user.tz), start, end, user.tz)
      .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : (a.startMin ?? -1) - (b.startMin ?? -1)));
    if (!items.length) return text(`No calendar events from ${start} to ${end}.`);
    return text(items.map((i) => `${i.date} ${i.startMin == null ? 'all day' : `${fromMin(i.startMin)}–${i.endMin >= 1440 ? '24:00' : fromMin(i.endMin)}`} · ${i.event.title}${i.event.location ? ` · at ${i.event.location}` : ''}`).join('\n'));
  });

  server.registerTool('find_time', {
    title: 'Find free time', description: 'Free slots around the user’s timed tasks and connected calendars, in their time zone. Book one with update_task (date, time, duration_minutes). All-day events don’t block a day.',
    inputSchema: {
      duration_minutes: z.number().int().min(5).max(720),
      from: z.string().optional().describe('First day, YYYY-MM-DD (default today)'),
      days: z.number().int().min(1).max(31).default(7),
      earliest: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).default('08:00'),
      latest: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).default('21:00'),
      count: z.number().int().min(1).max(20).default(5),
    },
    annotations: { readOnlyHint: true },
  }, async (a) => {
    const from = a.from || today();
    if (!isValidDate(from)) return fail('from must be YYYY-MM-DD');
    const to = addDays(from, a.days - 1), min = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
    const away = awayIds([...projects().values()]);
    const busy = [...eventItems(eventsBetween(db, user.id, from, to, user.tz), from, to, user.tz), ...taskItems(allRecords(db, user.id, 'task').filter((t) => !t.completedAt), from, to, user.tz, away)];
    const slots = findSlots(busy, { duration: a.duration_minutes, from, days: a.days, start: min(a.earliest), end: min(a.latest), tz: user.tz, now: Date.now(), count: a.count });
    return text(slots.map((x) => `${x.date} (${formatDay(x.date, today())}) ${fromMin(x.startMin)} to ${fromMin(x.endMin)}`).join('\n') || 'No free slot that long in those days and hours.');
  });

  server.registerTool('list_tasks', {
    title: 'List tasks',
    description: 'List open tasks for a view: today (incl. overdue), inbox, upcoming, project, filter (one the user saved), or completed.',
    inputSchema: {
      view: z.enum(['today', 'inbox', 'upcoming', 'project', 'filter', 'completed']).default('today'),
      project: z.string().optional().describe('Project name when view=project'),
      filter: z.string().optional().describe('Saved filter name when view=filter; list_filters shows them'),
      limit: z.number().int().min(1).max(200).default(50),
    },
    annotations: { readOnlyHint: true },
  }, async ({ view, project, filter, limit }) => {
    const tasks = allRecords(db, user.id, 'task');
    const P = projects();
    const away = awayIds([...P.values()]);
    const t0 = today();
    let list: Task[] = [];
    let head = '';
    if (view === 'today') {
      const v = todayView(tasks, t0, away, user.tz);
      list = [...v.overdue, ...v.missed, ...v.due];
      const next = upNext(tasks, t0, user.tz, away);
      head = `${next ? `Up next: ${next.title} (id:${next.id})\n` : ''}Today ${t0}: ${v.overdue.length} overdue, ${v.due.length} due${v.missed.length ? `, ${v.missed.length} planned for later but past the deadline` : ''}`;
    } else if (view === 'inbox') list = inboxView(tasks);
    else if (view === 'upcoming') list = upcomingView(tasks, t0, away).days.flatMap((d) => d.tasks);
    else if (view === 'project') {
      if (!project) return fail('project is required for view=project');
      const pid = findProject(project, false);
      list = tasks.filter((t) => t.projectId === pid && isOpen(t));
    } else if (view === 'filter') {
      if (!filter) return fail('filter is required for view=filter');
      const f = byName(allRecords(db, user.id, 'filter'), filter, 'filter');
      list = filterTasks(tasks, expandGroups(f.query, [...P.values()], groups()), t0, away);
      head = `${f.name} (${describeQuery(expandGroups(f.query, [...P.values()], groups()), [...P.values()])}): ${list.length}`;
    } else list = tasks.filter((t) => t.completedAt && !t.deletedAt).sort((a, b) => (b.completedAt! > a.completedAt! ? 1 : -1));
    const lines = list.slice(0, limit).map((t) => fmtTask(t, P, t0));
    return text([head, ...lines].filter(Boolean).join('\n') || 'No tasks.');
  });

  server.registerTool('add_task', {
    title: 'Add a task',
    description: 'Create a task. `text` accepts natural language like "Send invoice every Friday at 9am #Clients @finance p1". Explicit fields override parsed ones. Projects that do not exist are created only when create_project is true. Pass parent_id to make it a subtask.',
    inputSchema: {
      text: z.string().optional(),
      title: z.string().optional(),
      date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      time: z.string().regex(/^\d{2}:\d{2}$/).optional(),
      deadline: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      duration_minutes: z.number().int().positive().optional(),
      priority: z.number().int().min(1).max(4).optional(),
      project: z.string().optional(),
      section: z.string().optional().describe('Existing list (section) of the project’s board'),
      labels: z.array(z.string()).optional(),
      description: z.string().optional(),
      fields: z.record(z.union([z.string(), z.number(), z.boolean(), z.null()])).optional().describe('Values for the project’s custom fields, by name; list_projects shows them'),
      create_project: z.boolean().default(false),
      parent_id: z.string().optional().describe('Id of an open task to put this under as a subtask. It joins that task’s project, so leave project and section out'),
    },
  }, async (a) => {
    if (!a.text && !a.title) return fail('Provide text or title');
    const parent = a.parent_id ? getRecord(db, user.id, 'task', a.parent_id.replace(/^task:/, '')) : null;
    if (a.parent_id && (!parent || parent.deletedAt)) return fail('Parent task not found');
    if (parent?.completedAt) return fail('The parent task is completed. Reopen it first.');
    const P = [...projects().values()].filter((p) => !p.archived).map((p) => ({ id: p.id, name: p.name }));
    const parsed = a.text ? parseQuickAdd(a.text, { today: today(), locale: user.locale, projects: P }) : null;
    if (parent && (a.project || a.section || parsed?.projectId || parsed?.projectName)) return fail('A subtask uses its parent’s project. Leave out project and section.');
    let projectId: string | null = parent ? parent.projectId ?? null : parsed?.projectId ?? null;
    const pname = a.project ?? parsed?.projectName;
    if (pname) projectId = findProject(pname, a.create_project || (!!parsed?.projectName && !a.project));
    const id = uid('t_');
    const fields: Partial<Task> = {
      title: a.title ?? parsed?.title ?? a.text!, date: a.date ?? parsed?.date ?? null, time: a.time ?? parsed?.time ?? null,
      tz: user.tz, deadline: a.deadline ?? parsed?.deadline ?? null, durationMin: a.duration_minutes ?? parsed?.durationMin ?? null,
      priority: (a.priority ?? parsed?.priority ?? 4) as Task['priority'], projectId, sectionId: a.section ? findSection(a.section, projectId) : null, labels: a.labels ?? parsed?.labels ?? [],
      recurrence: parsed?.recurrence ?? null, description: a.description, parentId: parent?.id ?? null,
      ...(a.fields ? { custom: customOf(a.fields, projectId, null) } : {}),
    };
    run([newOp('put', { kind: 'task', id, fields })]);
    return text(`Created: ${fmtTask(getRecord(db, user.id, 'task', id)!, projects(), today())}`);
  });

  server.registerTool('update_task', {
    title: 'Update a task',
    description: 'Change fields of a task. Use null to clear date/time/deadline. Moving a work block never changes its deadline unless you pass one.',
    inputSchema: {
      id: z.string(),
      title: z.string().optional(),
      date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
      time: z.string().regex(/^\d{2}:\d{2}$/).nullable().optional(),
      deadline: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
      duration_minutes: z.number().int().positive().nullable().optional(),
      priority: z.number().int().min(1).max(4).optional(),
      project: z.string().nullable().optional().describe('Project name, or null for Inbox'),
      section: z.string().nullable().optional().describe('Move the card to this list (section) of its project’s board, or null for none. The board’s automations run'),
      fields: z.record(z.union([z.string(), z.number(), z.boolean(), z.null()])).optional().describe('Custom field values by name; null clears one'),
      archived: z.boolean().optional().describe('Put the card in its board’s archive without finishing it, or bring it back'),
      labels: z.array(z.string()).optional(),
      description: z.string().optional(),
      up_next: z.boolean().optional().describe('Make this the one task shown first on Today, or take it off'),
    },
  }, async (a) => {
    const t = getRecord(db, user.id, 'task', a.id);
    if (!t || t.deletedAt) return fail('Task not found');
    const f: Record<string, unknown> = {};
    for (const k of ['title', 'date', 'time', 'deadline', 'priority', 'labels', 'description'] as const) if (a[k] !== undefined) f[k] = a[k];
    if (a.duration_minutes !== undefined) f.durationMin = a.duration_minutes;
    if (a.archived !== undefined) f.archivedAt = a.archived ? new Date().toISOString() : null;
    if (a.up_next !== undefined) f.nextAt = a.up_next ? new Date().toISOString() : null;
    if (a.project !== undefined) f.projectId = a.project === null ? null : findProject(a.project, false);
    if (a.section !== undefined) f.sectionId = a.section === null ? null : findSection(a.section, (a.project === undefined ? t.projectId : f.projectId) as string | null);
    if (f.sectionId && f.sectionId !== t.sectionId) { // last in the list
      const there = allRecords(db, user.id, 'task').filter((x) => x.sectionId === f.sectionId && !x.deletedAt).sort((x, y) => x.order - y.order);
      f.order = orderAt(there, there.length, Date.now());
    }
    if (a.fields) f.custom = customOf(a.fields, (a.project === undefined ? t.projectId : f.projectId) as string | null, t.custom);
    run([newOp('put', { kind: 'task', id: a.id, fields: f })]);
    return text(`Updated: ${fmtTask(getRecord(db, user.id, 'task', a.id)!, projects(), today())}`);
  });

  for (const [name, t, desc] of [
    ['complete_task', 'complete', 'Mark a task done (recurring tasks advance to the next occurrence; linked note checkboxes update).'],
    ['reopen_task', 'reopen', 'Reopen a completed task.'],
  ] as const) {
    server.registerTool(name, { title: name.replace('_', ' '), description: desc, inputSchema: { id: z.string() } }, async ({ id }) => {
      const task = getRecord(db, user.id, 'task', id);
      if (!task) return fail('Task not found');
      run([t === 'complete' ? newOp('complete', { id, occurrence: task.date ?? null }) : newOp('reopen', { id })]);
      return text(`${t === 'complete' ? 'Completed' : 'Reopened'}: ${task.title}`);
    });
  }

  server.registerTool('delete_task', {
    title: 'Move a task to Trash', description: 'Moves a task to Trash (restorable in the app).', inputSchema: { id: z.string() },
    annotations: { destructiveHint: true },
  }, async ({ id }) => {
    run([newOp('delete', { kind: 'task', id })]);
    return text('Moved to Trash.');
  });

  server.registerTool('list_projects', {
    title: 'List projects', description: 'Projects in use (or the archive of finished ones), pinned first, with open task counts, their board’s lists, custom fields and automations.',
    inputSchema: { archived: z.boolean().default(false).describe('Show the archive instead') }, annotations: { readOnlyHint: true },
  }, async ({ archived }) => {
    const tasks = allRecords(db, user.id, 'task'), all = [...projects().values()];
    const line = (p: Project) => {
      const open = tasks.filter((t) => t.projectId === p.id && isOpen(t));
      return [`${p.name}${p.pinned && !p.archived ? ' (pinned)' : ''}`, `id:${p.id}`, `${open.length} open`,
        ...(p.archivedAt && p.archived ? [`archived ${todayIn(user.tz, Date.parse(p.archivedAt))}`] : []),
        ...(p.sections?.length ? [`sections: ${p.sections.map((s) => `${s.name} (${open.filter((t) => sectionOf(t, p) === s.id).length}${s.limit ? ` of ${s.limit} at most` : ''})`).join(', ')}`] : []),
        ...(p.fields?.length ? [`fields: ${p.fields.map((f) => `${f.name} (${f.type}${f.options?.length ? `: ${f.options.join('/')}` : ''})`).join(', ')}`] : []),
        ...(p.rules?.some((r) => !r.off) ? [`automations: ${p.rules.filter((r) => !r.off).map((r) => describeRule(r, p)).join('; ')}`] : [])].join(' · ');
    };
    return text((archived ? archivedProjects(all) : activeProjects(all)).map(line).join('\n') || (archived ? 'The archive is empty.' : 'No projects yet.'));
  });

  server.registerTool('show_board', {
    title: 'Show a project’s board', description: 'A project as a kanban board: each list with its cards in order. Finished cards stay for a week. Move a card with update_task section.',
    inputSchema: { project: z.string() }, annotations: { readOnlyHint: true },
  }, async ({ project }) => {
    const P = projects(), p = P.get(findProject(project, false)!)!, tasks = allRecords(db, user.id, 'task');
    const cards = boardCards(tasks, p, Date.now()), away = archivedCards(tasks, p, Date.now()).length;
    const lists: (Section | null)[] = [...(cards.some((c) => !c.sectionId) ? [null] : []), ...(p.sections || [])];
    return text([`${p.name}${p.archived ? ' (archived)' : ''}`, ...lists.flatMap((s) => {
      const mine = cards.filter((c) => c.sectionId === (s?.id ?? null));
      return [`\n[${s?.name ?? 'No list'}] ${mine.length}`, ...mine.map((c) => `${fmtTask(c.task, P, today())}${c.mirrored ? ' · mirrored here' : ''}`)];
    }), ...(away ? [`\n${away} archived`] : [])].join('\n'));
  });

  server.registerTool('organise_project', {
    title: 'Organise a project', description: 'Archive a finished project (its tasks leave every other view; nothing is deleted) or restore it, pin it, colour it, or add lists to its board.',
    inputSchema: { project: z.string(), archived: z.boolean().optional(), pinned: z.boolean().optional(), color: z.enum(COLORS as [Color, ...Color[]]).nullable().optional(), add_lists: z.array(z.string().min(1)).max(20).optional() },
  }, async (a) => {
    const id = findProject(a.project, false)!, now = projects().get(id)!;
    const f: Partial<Project> = {};
    if (a.archived !== undefined && a.archived !== !!now.archived) { f.archived = a.archived; f.archivedAt = a.archived ? new Date().toISOString() : null; }
    if (a.pinned !== undefined) f.pinned = a.pinned;
    if (a.color !== undefined) f.color = a.color;
    if (a.add_lists?.length) {
      const have = new Set((now.sections || []).map((s) => s.name.toLowerCase()));
      const fresh = newLists(a.add_lists.map((n) => n.trim()).filter((n) => n && !have.has(n.toLowerCase())), uid);
      f.sections = [...(now.sections || []), ...fresh.sections];
      if (fresh.rules.length && !now.rules?.length) f.rules = fresh.rules;
    }
    if (a.archived === undefined && a.pinned === undefined && a.color === undefined && !a.add_lists?.length) return fail('Give archived, pinned, color or add_lists');
    if (Object.keys(f).length) run([newOp('put', { kind: 'project', id, fields: f as Record<string, unknown> })]);
    const p = projects().get(id)!;
    return text(`${p.name}: ${p.archived ? 'in the archive' : 'active'}${p.pinned ? ', pinned' : ''}${p.sections?.length ? `, lists: ${p.sections.map((s) => s.name).join(', ')}` : ''}.`);
  });

  server.registerTool('list_filters', { title: 'List saved filters', description: 'The user’s saved filters. Read one with list_tasks view=filter.', inputSchema: {}, annotations: { readOnlyHint: true } }, async () =>
    text(allRecords(db, user.id, 'filter').filter((f) => !f.deletedAt).map((f) => `${f.name} · ${describeQuery(expandGroups(f.query, [...projects().values()], groups()), [...projects().values()])}`).join('\n') || 'No saved filters yet.'));

  server.registerTool('list_templates', { title: 'List templates', description: 'Reusable sets of tasks. Start one with use_template.', inputSchema: {}, annotations: { readOnlyHint: true } }, async () =>
    text(allRecords(db, user.id, 'template').filter((t) => !t.deletedAt).map((t) => `${t.name} · ${t.tasks.length} tasks: ${t.tasks.slice(0, 8).map((x) => x.title).join('; ')}${t.tasks.length > 8 ? '; …' : ''}`).join('\n') || 'No templates yet.'));

  server.registerTool('use_template', {
    title: 'Use a template',
    description: 'Create the tasks of a saved template, in a new project (new_project) or an existing one (project). Dates count from start.',
    inputSchema: {
      template: z.string(),
      new_project: z.string().min(1).optional().describe('Name for a new project'),
      project: z.string().optional().describe('Existing project to add to'),
      start: z.string().optional().describe('YYYY-MM-DD, default today'),
    },
  }, async (a) => {
    if (!a.new_project === !a.project) return fail('Give either new_project or project');
    const start = a.start || today();
    if (!isValidDate(start)) return fail('start must be YYYY-MM-DD');
    const t = byName(allRecords(db, user.id, 'template'), a.template, 'template');
    const projectId = a.project ? findProject(a.project, false)! : uid('p_');
    const plan = planTemplate(t, { projectId, start, tz: user.tz, uid, existing: projects().get(projectId)?.sections || [] });
    run([newOp('put', { kind: 'project', id: projectId, fields: { sections: plan.sections, ...(a.new_project ? { name: a.new_project, layout: t.layout ?? null, color: t.color ?? null, fields: plan.fields, rules: plan.rules } : {}) } }), ...plan.tasks.map((x) => newOp('put', { kind: 'task', id: x.id, fields: x.fields as Record<string, unknown> }))]);
    return text(`Created ${plan.tasks.length} tasks in ${a.new_project || a.project}, starting ${start}.`);
  });

  server.registerTool('list_habits', { title: 'List habits', description: 'The user’s habits: how often, whether today is done, this week’s count and the streak.', inputSchema: {}, annotations: { readOnlyHint: true } }, async () => {
    const t0 = today();
    const done = doneDates(allRecords(db, user.id, 'habitDay'));
    return text(allRecords(db, user.id, 'habit').filter(isActive).sort((a, b) => a.order - b.order).map((h) => {
      const d = done.get(h.id), w = habitWeek(h, d, t0), s = habitStreak(h, d, t0);
      return `${h.name} · ${describeHabit(h)} · ${d?.has(t0) ? 'done today' : habitDue(h, d, t0) ? 'still to do today' : 'not needed today'} · ${w.done} of ${w.target} this week · streak ${s.count} ${s.unit}${s.count === 1 ? '' : 's'}`;
    }).join('\n') || 'No habits yet.');
  });

  server.registerTool('mark_habit', {
    title: 'Tick a habit', description: 'Mark a habit done (or not done) on a day.',
    inputSchema: { habit: z.string(), date: z.string().optional().describe('YYYY-MM-DD, default today; not in the future'), done: z.boolean().default(true) },
  }, async (a) => {
    const date = a.date || today();
    if (!isValidDate(date) || date > today()) return fail('date must be YYYY-MM-DD and not in the future');
    const h = byName(allRecords(db, user.id, 'habit').filter((x) => !x.archived), a.habit, 'habit');
    run([newOp('put', { kind: 'habitDay', id: habitDayId(h.id, date), fields: { habitId: h.id, date, done: a.done } })]);
    return text(`${h.name}: ${a.done ? 'done' : 'not done'} on ${date}.`);
  });

  server.registerTool('week_summary', {
    title: 'Week summary', description: 'Finished tasks, focus time and habits for a Monday-to-Sunday week. Useful for a weekly review.',
    inputSchema: { date: z.string().optional().describe('Any day in the week, YYYY-MM-DD (default this week)') }, annotations: { readOnlyHint: true },
  }, async ({ date }) => {
    if (date && !isValidDate(date)) return fail('date must be YYYY-MM-DD');
    const s = weekSummary({ tasks: allRecords(db, user.id, 'task'), habits: allRecords(db, user.id, 'habit'), habitDays: allRecords(db, user.id, 'habitDay'), focus: allRecords(db, user.id, 'focus') }, weekStart(date || today()), user.tz);
    return text(`Week ${s.from} to ${s.to}\nFocus by day (Mon to Sun): ${s.focus.map((m) => (m ? formatDuration(m) : '0')).join(', ')}\n${reviewMarkdown(s, [...projects().values()])}`);
  });

  server.registerTool('create_project', {
    title: 'Create project', description: 'Create a project with a kanban board. When the last list is called Done, cards dropped there are ticked, and ticked cards move there.',
    inputSchema: { name: z.string().min(1), lists: z.array(z.string().min(1)).max(20).default(STARTER_LISTS).describe('The board’s lists, left to right') },
  }, async ({ name, lists }) => {
    const id = findProject(name, true, lists)!;
    return text(`Project ready: ${name} · id:${id} · lists: ${(projects().get(id)!.sections || []).map((s) => s.name).join(', ') || 'none'}`);
  });

  server.registerTool('list_notes', {
    title: 'List notes', description: 'Recent notes, optionally filtered by words in title/body.',
    inputSchema: { query: z.string().optional(), limit: z.number().int().min(1).max(100).default(20) }, annotations: { readOnlyHint: true },
  }, async ({ query, limit }) => {
    let notes = allRecords(db, user.id, 'note').filter((n) => !n.deletedAt);
    if (query) {
      const ids = new Set(ftsSearch(db, user.id, query, 100).filter((h) => h.kind === 'note').map((h) => h.id));
      notes = notes.filter((n) => ids.has(n.id));
    }
    notes.sort((a, b) => (b.updatedAt > a.updatedAt ? 1 : -1));
    return text(notes.slice(0, limit).map((n) => `${n.title || 'Untitled'} · id:note:${n.id} · updated ${todayIn(user.tz, Date.parse(n.updatedAt))}`).join('\n') || 'No notes.');
  });

  server.registerTool('create_note', {
    title: 'Create note', description: 'Create a note from Markdown (headings, nested bullets, numbered lists, - [ ] checklists, tables, quotes, code fences, ---, **bold**, *italic*, ~~strike~~, links). Link to another note with [[its title]].',
    inputSchema: { title: z.string(), markdown: z.string().default(''), tags: z.array(z.string()).default([]) },
  }, async ({ title, markdown, tags }) => {
    const id = uid('n_');
    const parsed = markdownToBlocks(markdown);
    run([newOp('put', { kind: 'note', id, fields: { title, blocks: parsed.blocks, tags } })]);
    return text(`Created note "${title}" · id:note:${id}`);
  });

  server.registerTool('append_to_note', {
    title: 'Append to note', description: 'Append Markdown to the end of an existing note. Same formatting as create_note, including [[note title]] links.',
    inputSchema: { id: z.string().describe('note id, with or without "note:" prefix'), markdown: z.string() },
  }, async ({ id, markdown }) => {
    const nid = id.replace(/^note:/, '');
    const n = getRecord(db, user.id, 'note', nid);
    if (!n || n.deletedAt) return fail('Note not found');
    const add = markdownToBlocks(markdown).blocks;
    let after: string | null = n.blocks[n.blocks.length - 1]?.id ?? null;
    const upsert = add.map((block) => { const u = { block, prev: null, after }; after = block.id; return u; });
    run([newOp('patchNote', { noteId: nid, upsert })]);
    return text(`Appended ${add.length} block(s) to "${n.title}".`);
  });

  server.registerTool('convert_note_lines', {
    title: 'Turn note lines into linked tasks',
    description: 'Propose or create tasks from specific lines of a note. Each task links back to its line and ticking either side updates the other. Lines already converted are skipped. Use dry_run=true first to show the user the proposals.',
    inputSchema: {
      note_id: z.string(),
      block_ids: z.array(z.string()).optional().describe('Block ids from fetch output'),
      line_texts: z.array(z.string()).optional().describe('Alternatively, exact or partial text of the lines'),
      dry_run: z.boolean().default(true),
    },
  }, async ({ note_id, block_ids, line_texts, dry_run }) => {
    const nid = note_id.replace(/^note:/, '');
    const n = getRecord(db, user.id, 'note', nid);
    if (!n || n.deletedAt) return fail('Note not found');
    const chosen = n.blocks.filter((b) => b.text.trim() && b.type !== 'table' && (block_ids?.includes(b.id) || line_texts?.some((t) => b.text.toLowerCase().includes(t.toLowerCase()))));
    if (!chosen.length) return fail('No matching lines found in that note.');
    const P = [...projects().values()].filter((p) => !p.archived).map((p) => ({ id: p.id, name: p.name }));
    const items = chosen.filter((b) => !b.taskId).map((b) => {
      const p = parseQuickAdd(plainText(b.text), { today: today(), locale: user.locale, projects: P });
      return { blockId: b.id, fields: { title: p.title || plainText(b.text), date: p.date ?? null, time: p.time ?? null, deadline: p.deadline ?? null, durationMin: p.durationMin ?? null, priority: p.priority, labels: p.labels, projectId: p.projectId ?? n.projectId ?? null, tz: user.tz, recurrence: p.recurrence ?? null } as Partial<Task> };
    });
    const skipped = chosen.length - items.length;
    const preview = items.map((i) => `• ${i.fields.title}${i.fields.date ? ' · date ' + i.fields.date : ''}${i.fields.deadline ? ' · deadline ' + i.fields.deadline : ''}`).join('\n');
    if (dry_run) return text(`Proposed ${items.length} task(s)${skipped ? `, ${skipped} line(s) already linked` : ''}:\n${preview}\nCall again with dry_run=false to create them.`);
    if (items.length) run([newOp('convert', { noteId: nid, items })]);
    return text(`Created ${items.length} linked task(s)${skipped ? `; ${skipped} already linked` : ''}:\n${preview}`);
  });

  if (social) { socialTools(server, social, user, baseUrl); intelTools(server, social.intel, user, baseUrl); }
  return server;
}

export function mcpHandler(db: DB, publicUrl: () => string, social?: Social) {
  return async (req: Request, res: Response) => {
    const token = (req.params as any).token || bearer(req) || (typeof req.query.token === 'string' ? req.query.token : null);
    const found = userForToken(db, token);
    if (!found || !['mcp', 'api'].includes(found.kind)) {
      res.status(401).json({ jsonrpc: '2.0', error: { code: -32001, message: 'Unauthorized: create an assistant token in Margin → Settings → Connect an assistant' }, id: null });
      return;
    }
    if (req.method !== 'POST') {
      res.status(405).setHeader('Allow', 'POST').json({ jsonrpc: '2.0', error: { code: -32000, message: 'Method not allowed' }, id: null });
      return;
    }
    const server = buildMcpServer(db, found.user, publicUrl() || `${req.protocol}://${req.get('host')}`, social);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on('close', () => {
      transport.close();
      server.close();
    });
    await server.connect(transport);
    await transport.handleRequest(req as any, res as any, req.body);
  };
}

export type { Note };
