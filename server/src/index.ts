import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb } from './db';
import { createApp } from './app';
import { createPush } from './push';
import { createCalendar } from './calendar';

const here = path.dirname(fileURLToPath(import.meta.url));
const dataDir = process.env.MARGIN_DATA_DIR || path.resolve(here, '../../data');
fs.mkdirSync(dataDir, { recursive: true });
const db = openDb(path.join(dataDir, 'margin.db'));

const webDir = process.env.MARGIN_WEB_DIR || path.resolve(here, '../../web/dist');
const port = Number(process.env.PORT || 8787);
const publicUrl = process.env.MARGIN_PUBLIC_URL?.replace(/\/$/, '');
const push = createPush(db, { publicUrl });
const calendar = createCalendar(db, { publicUrl });
const app = createApp({
  db,
  webDir,
  push,
  calendar,
  publicUrl,
  allowSignup: process.env.MARGIN_ALLOW_SIGNUP === '1',
});

// nightly-ish online backup of the SQLite file, keeping the last 14
async function backup() {
  const dir = path.join(dataDir, 'backups');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `margin-${new Date().toISOString().replace(/[:.]/g, '-')}.db`);
  await db.backup(file);
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.db')).sort();
  for (const f of files.slice(0, Math.max(0, files.length - 14))) fs.unlinkSync(path.join(dir, f));
  fs.writeFileSync(path.join(dataDir, 'last-backup.txt'), new Date().toISOString());
  console.log(`[margin] backup written ${file}`);
}
const hours = Number(process.env.MARGIN_BACKUP_HOURS || 24);
if (hours > 0) {
  setTimeout(() => backup().catch((e) => console.error('[margin] backup failed', e)), 60_000);
  setInterval(() => backup().catch((e) => console.error('[margin] backup failed', e)), hours * 3600_000);
}

push.start();
calendar.start();
app.listen(port, () => {
  console.log(`[margin] listening on http://localhost:${port}`);
  console.log(`[margin] data in ${dataDir}`);
});
