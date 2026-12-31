// Word from the platforms that something changed. A message is only a hint to go
// and look: what's true is always read back from the platform itself.

import crypto from 'node:crypto';
import { Router, raw, type Request } from 'express';
import { isPlatform, type Platform } from '@margin/shared';
import type { DB } from '../db';
import type { Accounts } from './accounts';
import type { Engine } from './engine';
import type { Vault } from './vault';

const same = (a: string, b: string) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && crypto.timingSafeEqual(x, y); };
export const hookWord = (v: Vault, p: Platform) => v.sign(`hook:${p}`);

export function hookRouter(d: { db: DB; accounts: Accounts; engine: Engine; vault: Vault; now: () => number; kick: () => void }) {
  const router = Router(), META = ['facebook', 'instagram', 'threads'];
  router.get('/:platform', (req, res) => {
    const p = req.params.platform;
    if (!isPlatform(p) || !META.includes(p) || req.query['hub.mode'] !== 'subscribe' || !same(String(req.query['hub.verify_token'] || ''), hookWord(d.vault, p))) return res.sendStatus(403);
    res.type('text/plain').send(String(req.query['hub.challenge'] || '').replace(/[^\w-]/g, '').slice(0, 200));
  });
  router.post('/:platform', raw({ type: () => true, limit: '200kb' }), (req: Request, res) => {
    const p = req.params.platform, app = isPlatform(p) ? d.accounts.app(p) : null, body = req.body as Buffer;
    if (!isPlatform(p) || !app || !Buffer.isBuffer(body)) return res.sendStatus(404);
    const hmac = (s: Buffer | string) => crypto.createHmac('sha256', app.secret).update(s).digest('hex');
    let ok = false;
    if (META.includes(p)) ok = same(String(req.get('x-hub-signature-256') || ''), `sha256=${hmac(body)}`);
    if (p === 'tiktok') {
      const h = Object.fromEntries(String(req.get('tiktok-signature') || '').split(',').map((x) => x.trim().split('=') as [string, string]));
      ok = !!h.t && !!h.s && Math.abs(d.now() / 1000 - Number(h.t)) < 600 && same(h.s, hmac(Buffer.concat([Buffer.from(`${h.t}.`), body])));
    }
    if (!ok) return res.sendStatus(403);
    res.sendStatus(200); // answer first; the work follows
    try {
      const e = JSON.parse(body.toString('utf8'));
      if (p === 'tiktok') {
        const id = (typeof e.content === 'string' ? JSON.parse(e.content) : e.content)?.publish_id;
        if (e.event === 'authorization.removed') { for (const r of d.db.prepare(`SELECT id FROM social_accounts WHERE platform='tiktok' AND remote_id=?`).all(String(e.user_openid)) as { id: string }[]) d.accounts.ended(d.accounts.row(r.id)!, 'Access was removed in TikTok.'); }
        else if (typeof id === 'string' && id.length > 5 && d.engine.nudge('tiktok', id)) d.kick();
      } else if (d.engine.nudge(p)) d.kick();
    } catch { /* a hint we can't read changes nothing; regular checks still run */ }
  });
  return router;
}
