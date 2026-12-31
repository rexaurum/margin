import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb, runDueRules } from './db';
import { createApp } from './app';
import { createPush } from './push';
import { createBackup } from './backup';
import { createCalendar } from './calendar';
import { createPublish } from './publish';
import { createPostForMe } from './postforme';

const here = path.dirname(fileURLToPath(import.meta.url));
const dataDir = process.env.MARGIN_DATA_DIR || path.resolve(here, '../../data');
fs.mkdirSync(dataDir, { recursive: true });
const db = openDb(path.join(dataDir, 'margin.db'));

const webDir = process.env.MARGIN_WEB_DIR || path.resolve(here, '../../web/dist');
const port = Number(process.env.PORT || 8787);
const publicUrl = process.env.MARGIN_PUBLIC_URL?.replace(/\/$/, '');
const push = createPush(db, { publicUrl });
const calendar = createCalendar(db, { publicUrl });
const key = process.env.MARGIN_POSTFORME_KEY?.trim();
const publish = createPublish(db, { client: key ? createPostForMe({ key, base: process.env.MARGIN_POSTFORME_URL }) : null, notify: push.notify });
const backup = createBackup(db, dataDir);
const app = createApp({
  db,
  webDir,
  push,
  calendar,
  publish,
  backup,
  publicUrl,
  allowSignup: process.env.MARGIN_ALLOW_SIGNUP === '1',
});

const hours = Number(process.env.MARGIN_BACKUP_HOURS || 24);
if (hours > 0) {
  setTimeout(() => backup.run().then((f) => console.log(`[margin] backup written ${f}`)).catch((e) => console.error('[margin] backup failed', e)), 60_000);
  setInterval(() => backup.run().then((f) => console.log(`[margin] backup written ${f}`)).catch((e) => console.error('[margin] backup failed', e)), hours * 3600_000);
}

const dueRules = () => { try { runDueRules(db); } catch (e) { console.error('[margin] automations failed', e); } };
dueRules();
setInterval(dueRules, 60_000);
push.start();
calendar.start();
publish.start();
app.listen(port, () => {
  console.log(`[margin] listening on http://localhost:${port}`);
  console.log(`[margin] data in ${dataDir}`);
});
