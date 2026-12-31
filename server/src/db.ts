import Database from 'better-sqlite3';
import { applyOp, dueRuleOps, followUps, noteText, todayIn, type AnyRecord, type Kind, type Note, type Op, type RecordOf, type Store, type Task } from '@margin/shared';

export type DB = Database.Database;

const MIGRATIONS: string[] = [
  `CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
   INSERT INTO meta VALUES ('seq', '0');
   CREATE TABLE users (
     id TEXT PRIMARY KEY, email TEXT UNIQUE NOT NULL, pw_hash TEXT NOT NULL,
     tz TEXT NOT NULL DEFAULT 'UTC', locale TEXT NOT NULL DEFAULT 'en-AU', created_at TEXT NOT NULL);
   CREATE TABLE tokens (
     id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), kind TEXT NOT NULL, name TEXT NOT NULL,
     hash TEXT UNIQUE NOT NULL, created_at TEXT NOT NULL, last_used_at TEXT, revoked_at TEXT);
   CREATE TABLE records (
     kind TEXT NOT NULL, id TEXT NOT NULL, user_id TEXT NOT NULL, data TEXT NOT NULL, rev INTEGER NOT NULL,
     updated_at TEXT NOT NULL, deleted_at TEXT, PRIMARY KEY (kind, id));
   CREATE INDEX records_user_rev ON records(user_id, rev);
   CREATE TABLE revisions (
     kind TEXT NOT NULL, id TEXT NOT NULL, rev INTEGER NOT NULL, data TEXT NOT NULL, created_at TEXT NOT NULL,
     PRIMARY KEY (kind, id, rev));
   CREATE TABLE applied_ops (
     op_id TEXT PRIMARY KEY, user_id TEXT NOT NULL, applied_at TEXT NOT NULL, result TEXT NOT NULL);
   CREATE VIRTUAL TABLE search_fts USING fts5(kind UNINDEXED, id UNINDEXED, user_id UNINDEXED, title, body, tokenize='unicode61 remove_diacritics 2');`,
  `CREATE TABLE push_subs (
     id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), token_id TEXT NOT NULL REFERENCES tokens(id),
     endpoint TEXT UNIQUE NOT NULL, p256dh TEXT NOT NULL, auth TEXT NOT NULL, created_at TEXT NOT NULL);
   CREATE TABLE push_log (
     sub_id TEXT NOT NULL REFERENCES push_subs(id) ON DELETE CASCADE, key TEXT NOT NULL,
     attempts INTEGER NOT NULL DEFAULT 0, done INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL, PRIMARY KEY (sub_id, key));`,
  `CREATE TABLE calendars (
     id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), name TEXT NOT NULL, color INTEGER NOT NULL DEFAULT 0,
     url TEXT NOT NULL, hidden INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, fetched_at TEXT, error TEXT, hash TEXT);
   CREATE TABLE cal_events (
     calendar_id TEXT NOT NULL REFERENCES calendars(id) ON DELETE CASCADE, start INTEGER NOT NULL, end INTEGER NOT NULL, data TEXT NOT NULL);
   CREATE INDEX cal_events_range ON cal_events(calendar_id, start);`,
  `CREATE TABLE push_timers (
     id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), at INTEGER NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL);`,
  `CREATE TABLE publish_accounts (
     id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), platform TEXT NOT NULL, username TEXT NOT NULL,
     photo TEXT, connected INTEGER NOT NULL, brand TEXT NOT NULL DEFAULT '');
   CREATE TABLE publish_posts (
     id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), data TEXT NOT NULL, status TEXT NOT NULL, scheduled_at TEXT,
     remote_id TEXT, error TEXT, results TEXT NOT NULL, sent_at INTEGER, checked_at INTEGER NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
   CREATE INDEX publish_posts_status ON publish_posts(status);
   CREATE TABLE publish_media (url TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), at INTEGER NOT NULL);`,
];

export function openDb(file: string): DB {
  const db = new Database(file);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  const version = db.pragma('user_version', { simple: true }) as number;
  for (let v = version; v < MIGRATIONS.length; v++) {
    db.transaction(() => {
      db.exec(MIGRATIONS[v]);
      db.pragma(`user_version = ${v + 1}`);
    })();
  }
  return db;
}

export function currentSeq(db: DB): number {
  return Number((db.prepare(`SELECT value FROM meta WHERE key='seq'`).get() as { value: string }).value);
}

/** applyOp-compatible store scoped to one user's data */
export class SqlStore implements Store {
  private getStmt; private putStmt; private seqStmt; private revStmt; private getRevStmt; private ftsDel; private ftsIns;
  touched = new Map<string, number>();
  constructor(private db: DB, private userId: string) {
    this.getStmt = db.prepare(`SELECT data, user_id FROM records WHERE kind=? AND id=?`);
    this.putStmt = db.prepare(`INSERT INTO records (kind,id,user_id,data,rev,updated_at,deleted_at) VALUES (?,?,?,?,?,?,?)
      ON CONFLICT(kind,id) DO UPDATE SET data=excluded.data, rev=excluded.rev, updated_at=excluded.updated_at, deleted_at=excluded.deleted_at`);
    this.seqStmt = db.prepare(`UPDATE meta SET value = CAST(value AS INTEGER) + 1 WHERE key='seq' RETURNING value`);
    this.revStmt = db.prepare(`INSERT OR REPLACE INTO revisions (kind,id,rev,data,created_at) VALUES (?,?,?,?,?)`);
    this.getRevStmt = db.prepare(`SELECT data FROM revisions WHERE kind=? AND id=? AND rev<=? ORDER BY rev DESC LIMIT 1`);
    this.ftsDel = db.prepare(`DELETE FROM search_fts WHERE kind=? AND id=?`);
    this.ftsIns = db.prepare(`INSERT INTO search_fts (kind,id,user_id,title,body) VALUES (?,?,?,?,?)`);
  }
  get<K extends Kind>(kind: K, id: string): RecordOf<K> | undefined {
    const row = this.getStmt.get(kind, id) as { data: string; user_id: string } | undefined;
    if (!row) return undefined;
    if (row.user_id !== this.userId) throw new Error('forbidden');
    return JSON.parse(row.data);
  }
  put<K extends Kind>(kind: K, rec: RecordOf<K>): void {
    const existing = this.getStmt.get(kind, rec.id) as { user_id: string } | undefined;
    if (existing && existing.user_id !== this.userId) throw new Error('forbidden');
    const rev = Number((this.seqStmt.get() as { value: string }).value);
    const data = { ...rec, rev } as AnyRecord;
    this.putStmt.run(kind, rec.id, this.userId, JSON.stringify(data), rev, rec.updatedAt, rec.deletedAt || null);
    if (kind === 'note') this.revStmt.run(kind, rec.id, rev, JSON.stringify(data), new Date().toISOString());
    this.ftsDel.run(kind, rec.id);
    if (!rec.deletedAt && (kind === 'task' || kind === 'note' || kind === 'project')) {
      const title = kind === 'project' ? (rec as any).name : (rec as any).title;
      const body = kind === 'note' ? noteText(rec as Note) + ' ' + (rec as Note).tags.join(' ') : kind === 'task' ? `${(rec as Task).description || ''} ${(rec as Task).labels.join(' ')}` : '';
      this.ftsIns.run(kind, rec.id, this.userId, title || '', body);
    }
    this.touched.set(`${kind}:${rec.id}`, rev);
  }
  getRevision(kind: 'note', id: string, rev: number): Note | undefined {
    const row = this.getRevStmt.get(kind, id, rev) as { data: string } | undefined;
    return row ? JSON.parse(row.data) : undefined;
  }
}

export interface OpResult { opId: string; ok: boolean; duplicate?: boolean; conflicts?: number; error?: string; note?: string }

/** apply ops idempotently, each in its own transaction */
export function applyOps(db: DB, userId: string, ops: Op[], tz: string): OpResult[] {
  const seen = db.prepare(`SELECT result FROM applied_ops WHERE op_id=?`);
  const mark = db.prepare(`INSERT INTO applied_ops (op_id,user_id,applied_at,result) VALUES (?,?,?,?)`);
  const results: OpResult[] = [];
  for (const op of ops) {
    if (!op || typeof op.opId !== 'string' || typeof op.t !== 'string') {
      results.push({ opId: String(op?.opId), ok: false, error: 'malformed op' });
      continue;
    }
    const prev = seen.get(op.opId) as { result: string } | undefined;
    if (prev) {
      results.push({ ...JSON.parse(prev.result), duplicate: true });
      continue;
    }
    try {
      const r = db.transaction(() => {
        const store = new SqlStore(db, userId);
        const res = applyOp(store, op, { tz });
        const out: OpResult = { opId: op.opId, ok: true, conflicts: res.conflicts || undefined, note: res.note };
        mark.run(op.opId, userId, new Date().toISOString(), JSON.stringify(out));
        return out;
      })();
      results.push(r);
    } catch (e) {
      results.push({ opId: op.opId, ok: false, error: (e as Error).message });
    }
  }
  return results;
}

export function pull(db: DB, userId: string, since: number, limit = 2000) {
  const rows = db.prepare(`SELECT kind, data, rev FROM records WHERE user_id=? AND rev>? ORDER BY rev LIMIT ?`).all(userId, since, limit + 1) as { kind: Kind; data: string; rev: number }[];
  const more = rows.length > limit;
  const page = rows.slice(0, limit);
  return {
    records: page.map((r) => ({ kind: r.kind, data: JSON.parse(r.data) })),
    rev: page.length ? page[page.length - 1].rev : since,
    more,
  };
}

export function allRecords<K extends Kind>(db: DB, userId: string, kind: K): RecordOf<K>[] {
  return (db.prepare(`SELECT data FROM records WHERE user_id=? AND kind=?`).all(userId, kind) as { data: string }[]).map((r) => JSON.parse(r.data));
}

export function getRecord<K extends Kind>(db: DB, userId: string, kind: K, id: string): RecordOf<K> | undefined {
  const row = db.prepare(`SELECT data FROM records WHERE user_id=? AND kind=? AND id=?`).get(userId, kind, id) as { data: string } | undefined;
  return row ? JSON.parse(row.data) : undefined;
}

export function ftsSearch(db: DB, userId: string, q: string, limit = 20): { kind: Kind; id: string; title: string; snippet: string }[] {
  const terms = q.split(/\s+/).map((t) => t.replace(/["*^:()]/g, '')).filter(Boolean);
  if (!terms.length) return [];
  const match = terms.map((t) => `"${t}"*`).join(' ');
  return db.prepare(`SELECT kind, id, title, snippet(search_fts, 4, '', '', '…', 16) AS snippet FROM search_fts
    WHERE search_fts MATCH ? AND user_id=? ORDER BY rank LIMIT ?`).all(match, userId, limit) as any;
}

/** for changes made here rather than in the app: apply them, then whatever the board's automations add */
export function applyWithRules(db: DB, userId: string, ops: Op[], tz: string): OpResult[] {
  const ids = [...new Set(ops.flatMap((o) => (o.t === 'put' && o.kind === 'task') || o.t === 'complete' ? [o.id] : []))];
  const before = new Map(ids.map((id) => [id, getRecord(db, userId, 'task', id)]));
  const results = applyOps(db, userId, ops, tz);
  if (results.some((r) => !r.ok || r.duplicate)) return results;
  for (const id of ids) {
    const after = getRecord(db, userId, 'task', id);
    const p = after?.projectId ? getRecord(db, userId, 'project', after.projectId) : undefined;
    if (!p?.rules?.length) continue;
    const more = followUps(before.get(id), after, p, { today: todayIn(tz), tasks: allRecords(db, userId, 'task') });
    if (more.length) results.push(...applyOps(db, userId, more, tz));
  }
  return results;
}

/** due-date automations for everyone; safe to run as often as you like */
export function runDueRules(db: DB, now = Date.now()): number {
  let n = 0;
  const users = db.prepare(`SELECT DISTINCT u.id, u.tz FROM users u JOIN records r ON r.user_id=u.id WHERE r.kind='project' AND r.deleted_at IS NULL AND r.data LIKE '%"on":"due"%'`).all() as { id: string; tz: string }[];
  for (const u of users) {
    const ops = dueRuleOps(allRecords(db, u.id, 'task'), allRecords(db, u.id, 'project'), todayIn(u.tz, now), new Date(now).toISOString());
    if (ops.length) n += applyOps(db, u.id, ops, u.tz).filter((r) => r.ok && !r.duplicate).length;
  }
  return n;
}
