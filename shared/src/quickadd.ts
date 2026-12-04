// Plain-language Quick Add. Returns the cleaned title, structured fields and
// the exact spans it interpreted so the UI can show them as removable chips.
// Anything ambiguous is left unset rather than guessed.

import { addDays, addMonths, daysInMonth, dow, formatDay, formatDuration, formatTime, isValidDate, ymd } from './dates';
import { describeRecurrence, firstOnOrAfter } from './recurrence';
import type { Priority, Recurrence } from './types';

export type TokenKind = 'date' | 'time' | 'duration' | 'deadline' | 'recurrence' | 'project' | 'label' | 'priority';

export interface Token {
  kind: TokenKind;
  start: number;
  end: number;
  text: string;
  display: string;
}

export interface ParseCtx {
  today: string;
  locale?: string;
  weekStart?: 0 | 1;
  projects?: { id: string; name: string }[];
  /** [start, end) spans the user chose to keep as literal text */
  literal?: [number, number][];
}

export interface Parsed {
  title: string;
  date?: string;
  time?: string;
  durationMin?: number;
  deadline?: string;
  recurrence?: Recurrence;
  projectId?: string;
  projectName?: string; // set when #name does not match an existing project
  labels: string[];
  priority: Priority;
  tokens: Token[];
}

const NUM: Record<string, number> = {
  a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8,
  nine: 9, ten: 10, eleven: 11, twelve: 12, other: 2,
};
const NUMW = '(?:\\d+|a|an|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)';
const WD_RX = '(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|mon|tues?|wed|thu(?:rs?)?|fri|sat|sun)';
const WD_BARE = '(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|mon|tues?|wed|thu(?:rs?)?|fri)';
const MON_RX = '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const ORD = '(?:st|nd|rd|th)?';

const DATE_CORE = [
  'day after tomorrow', 'today', 'tonight', 'tomorrow', 'tmrw?', 'tmr',
  `(?:(?:this|next|on|coming)\\s+)${WD_RX}\\b`,
  `${WD_BARE}\\b`,
  'next week', 'next month', 'next year', '(?:this|next) weekend', 'end of (?:the )?(?:week|month)',
  `in\\s+${NUMW}\\s+(?:day|week|month|year)s?`,
  `${MON_RX}\\.?\\s+\\d{1,2}${ORD}(?:,?\\s+\\d{4})?`,
  `\\d{1,2}${ORD}\\s+(?:of\\s+)?${MON_RX}(?:\\s+\\d{4})?`,
  '\\d{4}-\\d{2}-\\d{2}',
  '\\d{1,2}/\\d{1,2}(?:/\\d{2,4})?',
].join('|');
const CORR = '(?:\\s*,?\\s*(?:actually|no,?|sorry,?|i mean|make that|or rather)\\s+)';
const DATE = `(?:${DATE_CORE})(?:${CORR}(?:${DATE_CORE}))?`;
const TIME_CORE = '(?:\\d{1,2}(?::\\d{2})?\\s?(?:am|pm)\\b|\\d{1,2}:\\d{2}\\b|noon|midnight)';
const TIME = `(?:at\\s+|@\\s?)?(?:${TIME_CORE}|(?<=at\\s)\\d{1,2}\\b)(?:${CORR}(?:at\\s+)?${TIME_CORE})?`;
const B = '(?<![\\w#@/])'; // left boundary

const monthIndex = (s: string) => ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'].indexOf(s.slice(0, 3).toLowerCase()) + 1;
const wdIndex = (s: string) => ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'].indexOf(s.slice(0, 3).toLowerCase());
const num = (s: string) => (/^\d+$/.test(s) ? Number(s) : NUM[s.toLowerCase()] ?? NaN);

function dayFirst(locale?: string): boolean {
  const l = (locale || 'en-AU').toLowerCase();
  return !(l === 'en-us' || l.startsWith('en-us') || l === 'en-ph' || l === 'fil-ph');
}

function futureYear(today: string, m: number, d: number, y?: number): string | undefined {
  if (y) return isValidDate(ymd(y, m, d)) ? ymd(y, m, d) : undefined;
  let yr = Number(today.slice(0, 4));
  let s = ymd(yr, m, d);
  if (!isValidDate(s)) return undefined;
  if (s < today) s = ymd(++yr, m, d);
  return isValidDate(s) ? s : undefined;
}

/** resolve one date phrase (last phrase wins for self-corrections) */
export function resolveDate(raw: string, ctx: ParseCtx): string | undefined {
  const all = [...raw.matchAll(new RegExp(`${B}(?:${DATE_CORE})`, 'gi'))];
  const s = (all.length ? all[all.length - 1][0] : raw).toLowerCase().trim();
  const t = ctx.today;
  const ws = ctx.weekStart ?? 1;
  if (s === 'today' || s === 'tonight') return t;
  if (/^(tomorrow|tmrw?|tmr)$/.test(s)) return addDays(t, 1);
  if (s === 'day after tomorrow') return addDays(t, 2);
  if (s === 'next week') return addDays(t, ((ws - dow(t) + 7) % 7) || 7);
  if (s === 'next month') return addMonths(t.slice(0, 8) + '01', 1, 1);
  if (s === 'next year') return `${Number(t.slice(0, 4)) + 1}-01-01`;
  if (/weekend$/.test(s)) {
    const sat = addDays(t, (6 - dow(t) + 7) % 7);
    return s.startsWith('next') ? addDays(sat, 7) : sat;
  }
  if (/^end of (the )?week$/.test(s)) return addDays(t, (5 - dow(t) + 7) % 7);
  if (/^end of (the )?month$/.test(s)) {
    const y = Number(t.slice(0, 4)), m = Number(t.slice(5, 7));
    return ymd(y, m, daysInMonth(y, m));
  }
  let m = s.match(/^in\s+(\S+)\s+(day|week|month|year)s?$/);
  if (m) {
    const n = num(m[1]);
    if (!n) return undefined;
    if (m[2] === 'day') return addDays(t, n);
    if (m[2] === 'week') return addDays(t, 7 * n);
    if (m[2] === 'month') return addMonths(t, n);
    return addMonths(t, 12 * n);
  }
  m = s.match(/^(?:(this|next|on|coming)\s+)?([a-z]+)$/);
  if (m && wdIndex(m[2]) >= 0) {
    const target = wdIndex(m[2]);
    let delta = (target - dow(t) + 7) % 7;
    if (m[1] === 'next') {
      if (delta === 0) delta = 7;
      // "next Friday" said early in the week means the following week's Friday
      const daysLeftInWeek = (ws + 6 - dow(t) + 7) % 7;
      if (delta <= daysLeftInWeek) delta += 7;
    }
    return addDays(t, delta);
  }
  m = s.match(/^([a-z]+)\.?\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s+(\d{4}))?$/);
  if (m && monthIndex(m[1]) > 0) return futureYear(t, monthIndex(m[1]), Number(m[2]), m[3] ? Number(m[3]) : undefined);
  m = s.match(/^(\d{1,2})(?:st|nd|rd|th)?\s+(?:of\s+)?([a-z]+)(?:\s+(\d{4}))?$/);
  if (m && monthIndex(m[2]) > 0) return futureYear(t, monthIndex(m[2]), Number(m[1]), m[3] ? Number(m[3]) : undefined);
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return isValidDate(s) ? s : undefined;
  m = s.match(/^(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?$/);
  if (m) {
    const [a, b] = [Number(m[1]), Number(m[2])];
    const [d, mo] = dayFirst(ctx.locale) ? [a, b] : [b, a];
    let y = m[3] ? Number(m[3]) : undefined;
    if (y && y < 100) y += 2000;
    return futureYear(t, mo, d, y);
  }
  return undefined;
}

export function resolveTime(raw: string): string | undefined {
  const all = [...raw.matchAll(new RegExp(`${TIME_CORE}|\\d{1,2}\\b`, 'gi'))];
  const s = (all.length ? all[all.length - 1][0] : raw).toLowerCase().replace(/\s/g, '');
  if (s === 'noon') return '12:00';
  if (s === 'midnight') return '00:00';
  const m = s.match(/^(\d{1,2})(?::(\d{2}))?(am|pm)?$/);
  if (!m) return undefined;
  let h = Number(m[1]);
  const min = m[2] ? Number(m[2]) : 0;
  if (min > 59) return undefined;
  if (m[3]) {
    if (h < 1 || h > 12) return undefined;
    if (m[3] === 'am') h = h === 12 ? 0 : h;
    else h = h === 12 ? 12 : h + 12;
  } else if (!m[2] && h >= 1 && h <= 6) {
    h += 12; // "at 3" → afternoon
  }
  if (h > 23) return undefined;
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
}

function parseRecurrence(s: string, ctx: ParseCtx): Recurrence | undefined {
  const t = s.toLowerCase().replace(/\s+/g, ' ').trim();
  const after = /after (?:completion|i finish|i'm done|im done|done|completing|finishing|it'?s done|i complete it)/.test(t);
  const mode = after ? 'after' : 'fixed';
  const text = s.trim();
  const simple: Record<string, [Recurrence['freq'], number]> = {
    daily: ['day', 1], weekly: ['week', 1], monthly: ['month', 1], yearly: ['year', 1], annually: ['year', 1], fortnightly: ['week', 2],
  };
  if (simple[t]) return { freq: simple[t][0], interval: simple[t][1], mode, text };
  if (/^every weekday/.test(t)) return { freq: 'week', interval: 1, byDay: [1, 2, 3, 4, 5], mode: 'fixed', text };
  if (/^every weekend/.test(t)) return { freq: 'week', interval: 1, byDay: [0, 6], mode: 'fixed', text };
  let m = t.match(/^(?:every )?(?:month on the |)(\d{1,2})(?:st|nd|rd|th)(?: of (?:each|every|the) month)?$/);
  if (m && /every|month/.test(t)) {
    const d = Number(m[1]);
    if (d >= 1 && d <= 31) return { freq: 'month', interval: 1, monthDay: d, mode: 'fixed', text };
  }
  m = t.match(/^every month on the (\d{1,2})(?:st|nd|rd|th)?/);
  if (m) return { freq: 'month', interval: 1, monthDay: Number(m[1]), mode: 'fixed', text };
  m = t.match(/^(?:every )?(?:(other|\S+) )?(day|week|month|year|morning|evening|night)s?\b/);
  if (m) {
    const n = m[1] ? num(m[1]) : 1;
    if (!n) return undefined;
    const freq = (['morning', 'evening', 'night'].includes(m[2]) ? 'day' : m[2]) as Recurrence['freq'];
    return { freq, interval: n, mode, text };
  }
  const days = [...t.matchAll(new RegExp(WD_RX, 'g'))].map((x) => wdIndex(x[0])).filter((x) => x >= 0);
  if (days.length && t.startsWith('every')) {
    const other = /^every other/.test(t);
    return { freq: 'week', interval: other ? 2 : 1, byDay: [...new Set(days)].sort(), mode: 'fixed', text };
  }
  void ctx;
  return undefined;
}

export function parseQuickAdd(input: string, ctx: ParseCtx): Parsed {
  const text = input;
  const claimed: [number, number][] = [...(ctx.literal || [])];
  const tokens: Token[] = [];
  const free = (s: number, e: number) => !claimed.some(([a, b]) => s < b && e > a);
  const out: Parsed = { title: '', labels: [], priority: 4, tokens };

  function scan(rx: RegExp, kind: TokenKind, handle: (m: RegExpMatchArray) => string | false, once = true) {
    for (const m of text.matchAll(rx)) {
      const start = m.index!;
      let full = m[0];
      // keep surrounding whitespace/commas out of the span itself
      const trimmedLeft = full.length - full.trimStart().length;
      const s = start + trimmedLeft;
      full = full.trim();
      const e = s + full.length;
      if (!full || !free(s, e)) continue;
      const display = handle(m);
      if (display === false) continue;
      claimed.push([s, e]);
      tokens.push({ kind, start: s, end: e, text: text.slice(s, e), display });
      if (once) return;
    }
  }

  // 1. recurrence
  const REC = [
    'every\\s+month\\s+on\\s+the\\s+\\d{1,2}(?:st|nd|rd|th)?',
    `(?:every\\s+)?${NUMW}\\s+(?:day|week|month|year)s?\\s+after\\s+(?:completion|i finish|i'?m done|done|completing|finishing|it'?s done|i complete it)`,
    `every\\s+(?:other\\s+|${NUMW}\\s+)?(?:day|week|month|year|weekday|weekend|morning|evening|night)s?(?:\\s+after\\s+(?:completion|i finish|i'?m done|done|completing|finishing))?`,
    'every\\s+\\d{1,2}(?:st|nd|rd|th)(?:\\s+of\\s+(?:each|every|the)\\s+month)?',
    `every\\s+(?:other\\s+)?${WD_RX}(?:(?:\\s*,\\s*|\\s+and\\s+|\\s*&\\s*)${WD_RX})*`,
    '(?:daily|weekly|monthly|yearly|annually|fortnightly)',
  ];
  scan(new RegExp(`${B}(?:${REC.join('|')})\\b`, 'gi'), 'recurrence', (m) => {
    const r = parseRecurrence(m[0], ctx);
    if (!r) return false;
    out.recurrence = r;
    return describeRecurrence(r);
  });

  // 2. deadline
  scan(new RegExp(`${B}(?:deadline:?|due(?:\\s+(?:by|on))?|by|no later than)\\s+(?:${DATE})`, 'gi'), 'deadline', (m) => {
    const d = resolveDate(m[0].replace(/^(deadline:?|due(\s+(by|on))?|by|no later than)\s+/i, ''), ctx);
    if (!d) return false;
    out.deadline = d;
    return `Deadline ${formatDay(d, ctx.today)}`;
  });

  // 3. scheduled date
  scan(new RegExp(`${B}(?:(?:starting|from|on)\\s+)?(?:${DATE})`, 'gi'), 'date', (m) => {
    const d = resolveDate(m[0].replace(/^(starting|from)\s+/i, ''), ctx);
    if (!d) return false;
    out.date = d;
    return formatDay(d, ctx.today);
  });

  // 4. time
  scan(new RegExp(`${B}${TIME}`, 'gi'), 'time', (m) => {
    const t = resolveTime(m[0].replace(/^(at\s+|@\s?)/i, ''));
    if (!t) return false;
    out.time = t;
    return formatTime(t);
  });

  // 5. duration
  scan(new RegExp(`${B}(?:for\\s+)?(?:(\\d+(?:\\.\\d+)?)\\s?(minutes?|mins?|m|hours?|hrs?|h)(?:\\s?(\\d{1,2})\\s?(?:m|min|mins|minutes))?|(an?|one)\\s+hour|half\\s+an\\s+hour)\\b`, 'gi'), 'duration', (m) => {
    let min: number;
    if (/half/i.test(m[0])) min = 30;
    else if (m[4]) min = 60;
    else {
      const v = Number(m[1]);
      min = /^h/i.test(m[2]) ? Math.round(v * 60) + (m[3] ? Number(m[3]) : 0) : Math.round(v);
    }
    if (!min || min > 24 * 60) return false;
    out.durationMin = min;
    return formatDuration(min);
  });

  // 6. project
  const projects = [...(ctx.projects || [])].sort((a, b) => b.name.length - a.name.length);
  for (const m of text.matchAll(/(?<![\w])#/g)) {
    const s = m.index!;
    const rest = text.slice(s + 1);
    let name: string | undefined;
    let id: string | undefined;
    for (const p of projects) {
      if (rest.toLowerCase().startsWith(p.name.toLowerCase()) && !/[\w]/.test(rest.charAt(p.name.length))) {
        name = rest.slice(0, p.name.length);
        id = p.id;
        break;
      }
    }
    if (!name) {
      const w = rest.match(/^[\p{L}\p{N}_-]+/u);
      if (!w) continue;
      name = w[0];
    }
    const e = s + 1 + name.length;
    if (!free(s, e)) continue;
    claimed.push([s, e]);
    if (id) out.projectId = id;
    else out.projectName = name;
    tokens.push({ kind: 'project', start: s, end: e, text: text.slice(s, e), display: `#${name}${id ? '' : ' (new)'}` });
    break;
  }

  // 7. labels
  scan(/(?<![\w])@([\p{L}\p{N}_-]+)/gu, 'label', (m) => {
    out.labels.push(m[1]);
    return `@${m[1]}`;
  }, false);

  // 8. priority
  scan(/(?<![\w])(?:p([1-4])|!!([1-4]))\b/gi, 'priority', (m) => {
    out.priority = Number(m[1] || m[2]) as Priority;
    return `Priority ${out.priority}`;
  });

  // recurring tasks start on their first occurrence
  if (out.recurrence) {
    if (out.recurrence.mode === 'fixed') {
      const first = out.date ?? firstOnOrAfter(out.recurrence, ctx.today);
      out.date = first;
      out.recurrence = { ...out.recurrence, anchor: first };
    } else if (!out.date) {
      out.date = ctx.today;
    }
  }

  // title = text minus interpreted spans, tidied
  const own = tokens.map((t) => [t.start, t.end] as [number, number]).sort((a, b) => b[0] - a[0]);
  let title = text;
  for (const [s, e] of own) title = title.slice(0, s) + ' ' + title.slice(e);
  title = title.replace(/\s+([,.;:!?])/g, '$1').replace(/\s{2,}/g, ' ').trim();
  for (let i = 0; i < 4; i++) {
    const before = title;
    title = title
      .replace(/(?:^|[\s,])(?:at|on|by|for|due|every|and|,|-|–)\s*$/i, '')
      .replace(/^(?:,|-|–)\s*/, '')
      .replace(/[,;:]+$/, '')
      .trim();
    if (before === title) break;
  }
  if (out.durationMin || out.time) title = title.replace(/^(block|schedule)\s+(?:(?:out|off|time)\s+)?/i, '');
  title = title.replace(/^to\s+(?=\S)/i, '');
  title = title.replace(/,\s*,/g, ',').trim();
  if (title) title = title.charAt(0).toUpperCase() + title.slice(1);
  out.title = title;
  tokens.sort((a, b) => a.start - b.start);
  return out;
}

/** split a dictated or pasted utterance into separate task candidates */
export function splitUtterance(text: string): string[] {
  return text
    .split(/\n+|(?<=[.!?])\s+(?=[A-Z])|;\s+|\s+(?:and then|and also|also|then)\s+(?=[a-z])/i)
    .map((s) => s.replace(/^[-*•\d.)\s]+/, '').replace(/[.]+$/, '').trim())
    .filter((s) => s.length > 1);
}
