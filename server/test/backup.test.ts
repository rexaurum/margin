import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { openDb, type DB } from '../src/db';
import { createApp } from '../src/app';
import { createBackup } from '../src/backup';
import { issueToken } from '../src/auth';

const MB = 1024 * 1024;
describe('server backups', () => {
  let dir: string, db: DB;
  beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'margin-')); db = openDb(path.join(dir, 'margin.db')); });
  afterEach(() => { db.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const day = (n: number) => new Date(Date.UTC(2026, 0, n));
  const files = () => fs.readdirSync(path.join(dir, 'backups')).sort();

  it('keeps fourteen good copies and reports them', async () => {
    const b = createBackup(db, dir, () => ({ free: 900 * MB, total: 1000 * MB }));
    for (let i = 1; i <= 16; i++) await b.run(day(i));
    expect(files()).toHaveLength(14);
    expect(files()[0]).toContain('2026-01-03');
    expect(b.status()).toMatchObject({ copies: 14, last: day(16).toISOString(), error: null });
    expect(openDb(path.join(dir, 'backups', files()[13])).prepare('SELECT COUNT(*) AS n FROM users').get()).toEqual({ n: 0 });
  });
  it('stays within its share of a small disk', async () => {
    const size = (db.pragma('page_count', { simple: true }) as number) * 4096;
    const b = createBackup(db, dir, () => ({ free: 900 * MB, total: (size * 4) / 0.4 }));
    for (let i = 1; i <= 8; i++) await b.run(day(i));
    expect(files().length).toBeLessThanOrEqual(4);
    expect(files().length).toBeGreaterThanOrEqual(2);
  });
  it('keeps the last good copy when there is no room, and says so', async () => {
    let free = 900 * MB;
    const b = createBackup(db, dir, () => ({ free, total: 1000 * MB }));
    await b.run(day(1)); await b.run(day(2));
    free = 5 * MB;
    await expect(b.run(day(3))).rejects.toThrow(/nearly full/);
    expect(files().map((f) => f.slice(7, 17))).toEqual(['2026-01-02']);
    expect(b.status().error).toMatch(/nearly full/);
  });
  it('lets only a signed-in person manage connections', async () => {
    const app = createApp({ db });
    const r = await request(app).post('/api/auth/signup').send({ email: 'me@example.com', password: 'correct horse battery' });
    const key = { Authorization: `Bearer ${issueToken(db, r.body.user.id, 'api', 'Script').token}` };
    expect((await request(app).get('/api/sync/pull').set(key)).status).toBe(200);
    expect((await request(app).post('/api/tokens').set(key).send({ name: 'More' })).status).toBe(401);
    expect((await request(app).get('/api/tokens').set(key)).status).toBe(401);
    expect((await request(app).post('/api/tokens').set({ Authorization: `Bearer ${r.body.token}` }).send({ name: 'OK' })).status).toBe(200);
  });
});
