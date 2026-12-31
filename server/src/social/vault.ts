// Encrypts tokens and app secrets before they touch the database. The key lives
// in its own file (or MARGIN_SECRET_KEY), so a copied database or backup alone
// can't post anywhere. The row's identity is bound in, so values can't be swapped.

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export interface Vault { seal(plain: string, about: string): string; open(sealed: string, about: string): string | null; sign(body: string): string }

export function createVault(dataDir: string | null, env = process.env.MARGIN_SECRET_KEY): Vault {
  let key: Buffer | null = null;
  const load = (): Buffer => {
    if (key) return key;
    if (env?.trim()) return (key = crypto.createHash('sha256').update(env.trim()).digest());
    if (!dataDir) return (key = crypto.randomBytes(32));
    const file = path.join(dataDir, 'social.key');
    try { fs.writeFileSync(file, crypto.randomBytes(32).toString('base64'), { flag: 'wx', mode: 0o600 }); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e; }
    const k = Buffer.from(fs.readFileSync(file, 'utf8').trim(), 'base64');
    if (k.length !== 32) throw new Error('social.key is damaged');
    return (key = k);
  };
  return {
    seal(plain, about) {
      const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', load(), iv);
      c.setAAD(Buffer.from(about));
      const body = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
      return `v1.${Buffer.concat([iv, c.getAuthTag(), body]).toString('base64url')}`;
    },
    open(sealed, about) {
      try {
        const b = Buffer.from(sealed.replace(/^v1\./, ''), 'base64url'), d = crypto.createDecipheriv('aes-256-gcm', load(), b.subarray(0, 12));
        d.setAAD(Buffer.from(about)); d.setAuthTag(b.subarray(12, 28));
        return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8');
      } catch { return null; } // another key, or changed
    },
    sign: (body) => crypto.createHmac('sha256', load()).update(`sign:${body}`).digest('base64url').slice(0, 32),
  };
}
