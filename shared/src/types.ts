// Portable domain model for Margin. Everything here is plain JSON so native
// clients, widgets, the server and MCP tools can share the same records.

export type ID = string;
export type Priority = 1 | 2 | 3 | 4; // 1 = highest (p1)
export type Kind = 'task' | 'note' | 'project' | 'filter' | 'template' | 'habit' | 'habitDay' | 'focus' | 'group';
/** every record type and its name in exports; focus comes before tasks because it adds time to them */
export const COLLECTIONS: { [K in Kind]: string } = { group: 'groups', project: 'projects', note: 'notes', focus: 'focus', task: 'tasks', filter: 'filters', template: 'templates', habit: 'habits', habitDay: 'habitDays' };
export const KINDS = Object.keys(COLLECTIONS) as Kind[];

export interface BaseRecord {
  id: ID;
  createdAt: string; // ISO instant
  updatedAt: string; // ISO instant
  deletedAt?: string | null; // trash marker (soft delete / tombstone)
  rev?: number; // server sequence number of the last change
}

/** a heading for projects, one level deep; it never holds tasks or notes itself */
export interface Group extends BaseRecord { name: string; order: number }

export interface Section { id: ID; name: string }

export interface Project extends BaseRecord {
  name: string;
  color?: string | null;
  archived?: boolean;
  order: number;
  /** the group it's in; one that's gone counts as none */
  parentId?: ID | null;
  pinned?: boolean;
  /** in display order; a task whose section is gone shows under "No section" */
  sections?: Section[] | null;
  layout?: 'list' | 'board' | null;
}

export type RecurrenceFreq = 'day' | 'week' | 'month' | 'year';

export interface Recurrence {
  freq: RecurrenceFreq;
  interval: number;
  byDay?: number[]; // 0 = Sunday … 6 = Saturday
  monthDay?: number;
  /** fixed = "every Monday"; after = "3 days after I finish" */
  mode: 'fixed' | 'after';
  /** first occurrence, used to keep "every 2 weeks" on the right weeks */
  anchor?: string | null;
  /** human text as typed, e.g. "every Friday" */
  text: string;
}

export interface Reminder {
  id: ID;
  type: 'relative' | 'absolute';
  minutesBefore?: number; // relative: follows the task when rescheduled
  at?: string; // absolute ISO instant: stays put
}

export interface SourceLink {
  noteId: ID;
  blockId: ID;
  /** original wording of the line, kept even if the task title is edited */
  excerpt: string;
  noteTitle?: string;
}

export interface Task extends BaseRecord {
  title: string;
  description?: string;
  projectId: ID | null; // null = Inbox
  sectionId?: ID | null;
  parentId?: ID | null; // subtasks
  labels: string[];
  priority: Priority;
  /** all-day / scheduled local date YYYY-MM-DD */
  date?: string | null;
  /** local wall-clock start HH:mm (in tz) */
  time?: string | null;
  /** IANA zone the wall-clock time belongs to */
  tz?: string | null;
  durationMin?: number | null;
  /** hard deadline, local date */
  deadline?: string | null;
  recurrence?: Recurrence | null;
  /** unset = automatic (at start, when the task has a time); [] = none */
  reminders?: Reminder[] | null;
  /** remind again at this instant; cleared when the task is moved or repeats */
  snoozedUntil?: string | null;
  completedAt?: string | null;
  /** when it was chosen as "Up next"; the latest choice counts */
  nextAt?: string | null;
  /** completion records of a recurring series point back at the series task */
  seriesId?: ID | null;
  occurrence?: string | null;
  order: number;
  estimateMin?: number | null;
  actualMin?: number | null;
  source?: SourceLink | null;
}

/** text holds inline Markdown; a table's text is a Markdown table; a divider's is empty */
export type BlockType = 'p' | 'h1' | 'h2' | 'h3' | 'check' | 'bullet' | 'number' | 'quote' | 'code' | 'divider' | 'table';

export interface Block {
  id: ID;
  type: BlockType;
  text: string;
  /** list nesting, 0 to 3 */
  indent?: number;
  checked?: boolean;
  taskId?: ID | null;
  /** set when a sync merge kept two competing versions of the same block */
  conflictOf?: ID | null;
}

export interface Note extends BaseRecord {
  title: string;
  blocks: Block[];
  tags: string[];
  pinned?: boolean;
  projectId?: ID | null;
}

export interface FilterQuery {
  when: 'any' | 'today' | 'overdue' | 'week' | 'month' | 'dated' | 'none';
  deadline: 'any' | 'week' | 'set';
  priorities: Priority[];
  /** project ids; 'inbox' for tasks without one; 'group:<id>' for whatever is in a group */
  projects: string[];
  labels: string[];
  notLabels: string[];
  text: string;
  sort: 'date' | 'priority' | 'title' | 'newest';
  group: 'none' | 'date' | 'project' | 'priority' | 'label';
}
export interface Filter extends BaseRecord { name: string; query: FilterQuery; order: number }

export interface TemplateTask {
  key: string;
  title: string;
  description?: string;
  /** days after the start date; null = no date */
  day: number | null;
  deadlineDay?: number | null;
  time?: string | null;
  durationMin?: number | null;
  priority: Priority;
  labels: string[];
  sectionId?: ID | null;
  parentKey?: string | null;
  recurrence?: Recurrence | null;
}
export interface Template extends BaseRecord { name: string; sections: Section[]; tasks: TemplateTask[]; layout?: Project['layout']; order: number }

export interface Habit extends BaseRecord {
  name: string;
  /** weekdays it's meant for, 0 = Sunday; ignored when timesPerWeek is set */
  days: number[];
  /** "3 times a week, any days" */
  timesPerWeek?: number | null;
  /** remind at this local time if it isn't done yet */
  time?: string | null;
  archived?: boolean;
  order: number;
}
/** one habit on one day; the id is `habitId@date`, so two devices can't double it */
export interface HabitDay extends BaseRecord { habitId: ID; date: string; done: boolean }

/** time spent, from the focus timer or a task's own timer */
export interface FocusSession extends BaseRecord { taskId?: ID | null; title?: string; date: string; startedAt: string; minutes: number }

export interface Records { task: Task; note: Note; project: Project; filter: Filter; template: Template; habit: Habit; habitDay: HabitDay; focus: FocusSession; group: Group }
export type AnyRecord = Records[Kind];
export type RecordOf<K extends Kind> = Records[K];

// ---------------------------------------------------------------------------
// Mutations. Every change, on any client or via MCP, is one of these. They are
// idempotent by opId and deterministic, so retries never duplicate anything.

interface OpBase {
  opId: string;
  at: string; // ISO instant when the user acted
}

export type Op =
  | (OpBase & { t: 'put'; kind: Kind; id: ID; fields: Record<string, unknown>; baseRev?: number | null })
  | (OpBase & { t: 'delete'; kind: Kind; id: ID })
  | (OpBase & { t: 'restore'; kind: Kind; id: ID })
  | (OpBase & { t: 'complete'; id: ID; occurrence?: string | null })
  | (OpBase & { t: 'reopen'; id: ID })
  | (OpBase & { t: 'convert'; noteId: ID; items: { blockId: ID; fields: Partial<Task> }[] })
  | (OpBase & { t: 'unlink'; taskId: ID })
  | (OpBase & { t: 'checkBlock'; noteId: ID; blockId: ID; checked: boolean })
  | (OpBase & { t: 'patchNote'; noteId: ID } & NotePatch);

/**
 * Block-level note edit. Each changed block carries the version it was edited
 * from (`prev`), so the server can detect a concurrent edit of the same block
 * and keep both versions instead of silently overwriting one.
 */
export interface NotePatch {
  title?: string;
  prevTitle?: string;
  tags?: string[];
  pinned?: boolean;
  upsert?: { block: Block; prev?: Pick<Block, 'type' | 'text' | 'indent'> | null; after?: ID | null }[];
  remove?: { id: ID; prev?: Pick<Block, 'type' | 'text' | 'indent'> | null }[];
}

export interface Store {
  get<K extends Kind>(kind: K, id: ID): RecordOf<K> | undefined;
  put<K extends Kind>(kind: K, rec: RecordOf<K>): void;
  /** server only: a past revision, used as the merge base for notes */
  getRevision?(kind: 'note', id: ID, rev: number): Note | undefined;
}

export interface Settings {
  tz: string;
  locale: string;
  weekStart: 0 | 1;
}
