import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express, { type Request } from 'express';
import { COLLECTIONS, KINDS, type Op } from '@margin/shared';
import { allRecords, applyOps, currentSeq, pull, type DB } from './db';
import { hashPassword, issueToken, rateLimit, requireAuth, verifyPassword, type AuthedRequest } from './auth';
import { mcpHandler } from './mcp';
import { createPush } from './push';
import type { createBackup } from './backup';
import { createCalendar } from './calendar';
import { createSocial, type Social } from './social';
import { privacyPage, termsPage } from './legal';

export interface AppOptions { db: DB; webDir?: string; publicUrl?: string; allowSignup?: boolean; push?: ReturnType<typeof createPush>; calendar?: ReturnType<typeof createCalendar>; social?: Social; backup?: ReturnType<typeof createBackup> }

export function createApp({ db, webDir, publicUrl, allowSignup, push = createPush(db, { publicUrl }), calendar = createCalendar(db, { publicUrl }), social = createSocial(db, { publicUrl }), backup }: AppOptions) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use((_, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    next();
  });
  // token auth (no cookies), so cross-origin clients are safe to allow
  app.use(['/api', '/mcp'], (req, res, next) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, Mcp-Session-Id, Mcp-Protocol-Version');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    res.setHeader('Access-Control-Expose-Headers', 'Mcp-Session-Id');
    if (req.method === 'OPTIONS') return res.sendStatus(204);
    next();
  });
  const base = (req: Request) => publicUrl || `${req.protocol}://${req.get('host')}`;
  const json = express.json({ limit: '10mb' });
  const authLimit = rateLimit(20, 10 * 60 * 1000);
  const auth = requireAuth(db);
  const signedIn = requireAuth(db, ['session']); // a person, not a key: only they manage connections
  const userCount = () => (db.prepare('SELECT COUNT(*) AS n FROM users').get() as { n: number }).n;

  app.get('/api/health', (_req, res) => res.json({ ok: true, rev: currentSeq(db) }));

  app.get('/api/auth/status', (_req, res) => res.json({ needsSetup: userCount() === 0, signupOpen: userCount() === 0 || !!allowSignup }));

  app.post('/api/auth/signup', authLimit, json, (req, res) => {
    const { email, password, tz, locale } = req.body || {};
    if (userCount() > 0 && !allowSignup) return res.status(403).json({ error: 'This server already has an owner. Ask them to enable sign-ups (MARGIN_ALLOW_SIGNUP=1).' });
    if (typeof email !== 'string' || !/^\S+@\S+$/.test(email)) return res.status(400).json({ error: 'Enter a valid email address.' });
    if (typeof password !== 'string' || password.length < 10) return res.status(400).json({ error: 'Use a password of at least 10 characters.' });
    if (db.prepare('SELECT 1 FROM users WHERE email=?').get(email.toLowerCase())) return res.status(409).json({ error: 'That email already has an account. Sign in instead.' });
    const id = crypto.randomUUID();
    db.prepare('INSERT INTO users (id,email,pw_hash,tz,locale,created_at) VALUES (?,?,?,?,?,?)').run(id, email.toLowerCase(), hashPassword(password), tz || 'UTC', locale || 'en-AU', new Date().toISOString());
    const { token } = issueToken(db, id, 'session', String(req.headers['user-agent'] || 'device').slice(0, 80));
    res.json({ token, user: { id, email: email.toLowerCase() } });
  });

  app.post('/api/auth/login', authLimit, json, (req, res) => {
    const { email, password } = req.body || {};
    const u = db.prepare('SELECT id, email, pw_hash FROM users WHERE email=?').get(String(email || '').toLowerCase()) as any;
    if (!u || !verifyPassword(String(password || ''), u.pw_hash)) return res.status(401).json({ error: 'Email or password is incorrect.' });
    const { token } = issueToken(db, u.id, 'session', String(req.headers['user-agent'] || 'device').slice(0, 80));
    res.json({ token, user: { id: u.id, email: u.email } });
  });

  app.post('/api/auth/logout', auth, (req, res) => {
    db.prepare('DELETE FROM push_subs WHERE token_id=?').run((req as AuthedRequest).tokenId);
    db.prepare('UPDATE tokens SET revoked_at=? WHERE id=?').run(new Date().toISOString(), (req as AuthedRequest).tokenId);
    res.json({ ok: true });
  });

  app.get('/api/me', auth, (req, res) => res.json({ user: (req as AuthedRequest).user, rev: currentSeq(db) }));
  app.put('/api/me', auth, json, (req, res) => {
    const u = (req as AuthedRequest).user;
    const { tz, locale } = req.body || {};
    if (tz) {
      try { new Intl.DateTimeFormat('en', { timeZone: tz }); } catch { return res.status(400).json({ error: 'Unknown time zone' }); }
      db.prepare('UPDATE users SET tz=? WHERE id=?').run(tz, u.id);
    }
    if (locale) db.prepare('UPDATE users SET locale=? WHERE id=?').run(String(locale).slice(0, 20), u.id);
    res.json({ ok: true });
  });

  // --- sync --------------------------------------------------------------
  app.post('/api/sync/push', auth, json, (req, res) => {
    const u = (req as AuthedRequest).user;
    const ops = (req.body?.ops || []) as Op[];
    if (!Array.isArray(ops) || ops.length > 500) return res.status(400).json({ error: 'Send between 0 and 500 ops' });
    const results = applyOps(db, u.id, ops, u.tz);
    res.json({ results, rev: currentSeq(db) });
  });

  app.get('/api/sync/pull', auth, (req, res) => {
    const u = (req as AuthedRequest).user;
    const since = Number(req.query.since || 0) || 0;
    res.json(pull(db, u.id, since));
  });

  app.get('/api/notes/:id/revisions', auth, (req, res) => {
    const u = (req as AuthedRequest).user;
    const owner = db.prepare(`SELECT user_id FROM records WHERE kind='note' AND id=?`).get(req.params.id) as any;
    if (!owner || owner.user_id !== u.id) return res.status(404).json({ error: 'Not found' });
    const rows = db.prepare(`SELECT rev, data, created_at FROM revisions WHERE kind='note' AND id=? ORDER BY rev DESC LIMIT 100`).all(req.params.id) as any[];
    res.json({ revisions: rows.map((r) => ({ rev: r.rev, createdAt: r.created_at, note: JSON.parse(r.data) })) });
  });

  // --- background reminders -----------------------------------------------
  app.use('/api/push', push.router);
  app.use('/api/calendars', calendar.router);
  app.use('/api/social', social.router);

  // --- tokens for assistants / API ----------------------------------------
  app.get('/api/tokens', signedIn, (req, res) => {
    const u = (req as AuthedRequest).user;
    res.json({ tokens: db.prepare(`SELECT id, kind, name, created_at AS createdAt, last_used_at AS lastUsedAt FROM tokens WHERE user_id=? AND revoked_at IS NULL AND kind NOT IN ('session','feed') ORDER BY created_at DESC`).all(u.id) });
  });
  app.post('/api/tokens', signedIn, json, (req, res) => {
    const u = (req as AuthedRequest).user;
    const kind = req.body?.kind === 'api' ? 'api' : 'mcp';
    const name = String(req.body?.name || 'Assistant').slice(0, 60);
    const { id, token } = issueToken(db, u.id, kind, name);
    res.json({ id, token, mcpUrl: `${base(req)}/mcp/${token}` });
  });
  app.delete('/api/tokens/:id', signedIn, (req, res) => {
    const u = (req as AuthedRequest).user;
    db.prepare('UPDATE tokens SET revoked_at=? WHERE id=? AND user_id=?').run(new Date().toISOString(), req.params.id, u.id);
    res.json({ ok: true });
  });

  app.get('/api/backup', signedIn, (_req, res) => (backup ? res.json(backup.status()) : res.status(404).json({ error: 'Backups are off' })));

  // --- export ---------------------------------------------------------------
  app.get('/api/export', auth, (req, res) => {
    const u = (req as AuthedRequest).user;
    res.setHeader('Content-Disposition', `attachment; filename="margin-export-${new Date().toISOString().slice(0, 10)}.json"`);
    res.json({ format: 'margin-archive', version: 1, exportedAt: new Date().toISOString(), ...Object.fromEntries(KINDS.map((k) => [COLLECTIONS[k], allRecords(db, u.id, k)])) });
  });

  // --- MCP ----------------------------------------------------------------
  const mcp = mcpHandler(db, () => publicUrl || '', social);
  app.all('/mcp', json, mcp);
  app.all('/mcp/:token', json, mcp);

  // --- public pages -------------------------------------------------------
  for (const [at, html] of [['/privacy', privacyPage], ['/terms', termsPage]]) {
    app.get(at, (_req, res) => { res.setHeader('Content-Security-Policy', `default-src 'none'; style-src 'unsafe-inline'`); res.type('html').send(html); });
  }

  // --- web app ------------------------------------------------------------
  if (webDir && fs.existsSync(webDir)) {
    app.use(express.static(webDir, {
      index: false,
      setHeaders: (res, p) => {
        if (p.endsWith('sw.js') || p.endsWith('.webmanifest')) res.setHeader('Cache-Control', 'no-cache');
        else if (p.includes(`${path.sep}assets${path.sep}`)) res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      },
    }));
    app.get(/^(?!\/api|\/mcp).*/, (_req, res) => res.sendFile(path.join(webDir, 'index.html')));
  }
  return app;
}
