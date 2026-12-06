// Daily copies of the database. They share a small disk with the live one, so
// old copies make way for new ones and nothing is written without room for it.

import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import type { DB } from './db';

const KEEP = 14, KEEP_MIN = 2;
const SHARE = 0.4; // of the disk, for all copies together
const RESERVE = 30 * 1024 * 1024; // left for the live database and its journal

export interface Disk { free: number; total: number }
const statfs = (dir: string): Disk => { const s = fs.statfsSync(dir); return { free: s.bavail * s.bsize, total: s.blocks * s.bsize }; };

export function createBackup(db: DB, dataDir: string, disk: (dir: string) => Disk = statfs) {
  const dir = path.join(dataDir, 'backups');
  let error: string | null = null;
  const list = () => (fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => /^margin-.*\.db$/.test(f)).sort().map((f) => ({ f: path.join(dir, f), bytes: fs.statSync(path.join(dir, f)).size })) : []);

  async function run(now = new Date()): Promise<string> {
    const tmp = path.join(dir, 'writing.tmp');
    const clean = (...ends: string[]) => ends.forEach((e) => fs.rmSync(tmp + e, { force: true }));
    try {
      fs.mkdirSync(dir, { recursive: true });
      clean('', '-wal', '-shm', '-journal');
      const size = (db.pragma('page_count', { simple: true }) as number) * (db.pragma('page_size', { simple: true }) as number);
      const copies = list();
      let { free } = disk(dataDir);
      // make room, but never give up the newest good copy for one that isn't written yet
      while (free < size + RESERVE && copies.length > 1) { const old = copies.shift()!; fs.unlinkSync(old.f); free += old.bytes; }
      if (free < size + RESERVE) throw new Error('The server’s disk is nearly full.');
      await db.backup(tmp);
      const check = new Database(tmp, { readonly: true });
      let ok: unknown;
      try { ok = check.pragma('quick_check', { simple: true }); } finally { check.close(); clean('-wal', '-shm'); }
      if (ok !== 'ok') throw new Error('The copy didn’t pass its check.');
      const file = path.join(dir, `margin-${now.toISOString().replace(/[:.]/g, '-')}.db`);
      fs.renameSync(tmp, file);
      const all = list();
      let bytes = all.reduce((n, c) => n + c.bytes, 0);
      const limit = disk(dataDir).total * SHARE;
      while (all.length > KEEP || (all.length > KEEP_MIN && bytes > limit)) { const old = all.shift()!; fs.unlinkSync(old.f); bytes -= old.bytes; }
      fs.writeFileSync(path.join(dataDir, 'last-backup.txt'), now.toISOString());
      error = null;
      return file;
    } catch (e) {
      clean('', '-wal', '-shm', '-journal');
      error = (e as Error).message;
      throw e;
    }
  }
  function status() {
    const copies = list();
    const last = path.join(dataDir, 'last-backup.txt');
    return { last: fs.existsSync(last) ? fs.readFileSync(last, 'utf8').trim() : null, copies: copies.length, bytes: copies.reduce((n, c) => n + c.bytes, 0), freeBytes: disk(dataDir).free, error };
  }
  return { run, status };
}
