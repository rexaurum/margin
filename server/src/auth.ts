import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import type { DB } from './db';

export interface User { id: string; email: string; tz: string; locale: string }
export type AuthedRequest = Request & { user: User; tokenId: string; tokenKind: string };

export function hashPassword(pw: string): string {
  const salt = crypto.randomBytes(16);
  const key = crypto.scryptSync(pw, salt, 64, { N: 16384, r: 8, p: 1 });
  return `scrypt$${salt.toString('base64')}$${key.toString('base64')}`;
}
export function verifyPassword(pw: string, stored: string): boolean {
  const [, s, k] = stored.split('$');
  const key = crypto.scryptSync(pw, Buffer.from(s, 'base64'), 64, { N: 16384, r: 8, p: 1 });
  return crypto.timingSafeEqual(key, Buffer.from(k, 'base64'));
}
const sha = (t: string) => crypto.createHash('sha256').update(t).digest('hex');

export function issueToken(db: DB, userId: string, kind: 'session' | 'mcp' | 'api' | 'feed', name: string) {
  const token = `mgn_${kind === 'session' ? 's' : kind === 'mcp' ? 'm' : kind === 'feed' ? 'f' : 'a'}_${crypto.randomBytes(24).toString('base64url')}`;
  const id = crypto.randomUUID();
  db.prepare(`INSERT INTO tokens (id,user_id,kind,name,hash,created_at) VALUES (?,?,?,?,?,?)`).run(id, userId, kind, name, sha(token), new Date().toISOString());
  return { id, token };
}

export function userForToken(db: DB, token: string | undefined | null): { user: User; tokenId: string; kind: string } | null {
  if (!token) return null;
  const row = db.prepare(`SELECT t.id AS tid, t.kind, u.id, u.email, u.tz, u.locale FROM tokens t JOIN users u ON u.id=t.user_id
    WHERE t.hash=? AND t.revoked_at IS NULL`).get(sha(token)) as any;
  if (!row) return null;
  db.prepare(`UPDATE tokens SET last_used_at=? WHERE id=?`).run(new Date().toISOString(), row.tid);
  return { user: { id: row.id, email: row.email, tz: row.tz, locale: row.locale }, tokenId: row.tid, kind: row.kind };
}

export function bearer(req: Request): string | null {
  const h = req.headers.authorization;
  if (h?.startsWith('Bearer ')) return h.slice(7).trim();
  return null;
}

export function requireAuth(db: DB, kinds: string[] = ['session', 'api']) {
  return (req: Request, res: Response, next: NextFunction) => {
    const found = userForToken(db, bearer(req));
    if (!found || !kinds.includes(found.kind)) return res.status(401).json({ error: 'Sign in required' });
    Object.assign(req, { user: found.user, tokenId: found.tokenId, tokenKind: found.kind });
    next();
  };
}

/** small fixed-window limiter; a technical safeguard, unrelated to any plan */
export function rateLimit(max: number, windowMs: number) {
  const hits = new Map<string, { n: number; reset: number }>();
  return (req: Request, res: Response, next: NextFunction) => {
    const key = req.ip || 'unknown';
    const now = Date.now();
    const h = hits.get(key);
    if (!h || h.reset < now) hits.set(key, { n: 1, reset: now + windowMs });
    else if (++h.n > max) {
      res.setHeader('Retry-After', Math.ceil((h.reset - now) / 1000));
      return res.status(429).json({ error: 'Too many attempts. Please wait a moment and try again.' });
    }
    next();
  };
}
