// Reads numbers back from the platforms. What they don't report stays empty.

import { instantToLocal, platformName, type FollowerDay, type Platform, type SocialItem } from '@margin/shared';
import type { DB } from '../db';
import type { AccountRow, Accounts, Log } from './accounts';
import { SocialError } from './http';
import type { PlatformApi } from './platforms';

const HOUR = 3600_000, DAY = 24 * HOUR;
export function createStats(d: { db: DB; accounts: Accounts; apis: Record<Platform, PlatformApi>; now: () => number; log: Log; wantsX: (uid: string) => boolean }) {
  const { db, accounts, now } = d;
  const allowed = (r: AccountRow) => r.status === 'ok' && d.apis[r.platform].canStats(r.scopes.split(' ')) && (r.platform !== 'x' || d.wantsX(r.user_id)); // X charges for reading
  async function read(r: AccountRow) {
    const api = d.apis[r.platform];
    db.prepare('UPDATE social_accounts SET stats_at=? WHERE id=?').run(now(), r.id);
    const sent = (db.prepare(`SELECT d.remote_id, d.url, d.finished_at, p.data FROM social_deliveries d JOIN social_posts p ON p.id=d.post_id WHERE d.account_id=? AND d.status='posted' ORDER BY d.finished_at DESC LIMIT 25`).all(r.id) as any[]).map((x) => ({ remoteId: x.remote_id as string, url: x.url as string | null, text: JSON.parse(x.data).text as string, at: new Date(x.finished_at).toISOString() }));
    const go = async (force: boolean) => api.stats!(accounts.ctx, await accounts.use(r.id, force), sent);
    try {
      const s = await go(false).catch((e) => { if (e instanceof SocialError && e.kind === 'auth') return go(true); throw e; }), at = new Date(now()).toISOString();
      const tz = (db.prepare('SELECT tz FROM users WHERE id=?').get(r.user_id) as { tz: string }).tz;
      db.transaction(() => {
        if (!accounts.row(r.id)) return; // disconnected meanwhile
        const put = db.prepare('INSERT INTO social_items VALUES (?,?,?,?,?,?,?) ON CONFLICT(account_id,remote_id) DO UPDATE SET url=excluded.url, text=excluded.text, metrics=excluded.metrics, checked_at=excluded.checked_at');
        for (const i of s.items) if (Number.isFinite(Date.parse(i.at))) put.run(r.id, i.remoteId, i.url && /^https:\/\//.test(i.url) ? i.url : null, i.text.slice(0, 5000), Date.parse(i.at), JSON.stringify(i.metrics), at);
        if (s.followers != null) db.prepare('INSERT INTO social_followers VALUES (?,?,?) ON CONFLICT DO UPDATE SET followers=excluded.followers').run(r.id, instantToLocal(now(), tz).date, s.followers);
        db.prepare('UPDATE social_accounts SET followers=COALESCE(?, followers), stats_error=NULL WHERE id=?').run(s.followers, r.id);
      })();
    } catch (e) {
      const text = e instanceof SocialError ? e.message : 'The numbers couldn’t be read.';
      if (!(e instanceof SocialError)) console.error('[margin] social stats failed', (e as Error).message);
      if (row(r.id)?.status === 'ok') db.prepare('UPDATE social_accounts SET stats_error=? WHERE id=?').run(`Numbers: ${text}`.slice(0, 300), r.id);
      d.log(r.user_id, 'warn', `Couldn’t read numbers for ${r.name} on ${platformName(r.platform)}: ${text}`, { accountId: r.id });
    }
  }
  const row = accounts.row;
  let going = false;
  /** one account per turn, each every six hours (X once a day) */
  async function tick() {
    if (going) return;
    going = true;
    try { const r = (db.prepare(`SELECT * FROM social_accounts WHERE status='ok' ORDER BY stats_at LIMIT 50`).all() as AccountRow[]).find((x) => allowed(x) && now() - x.stats_at > (x.platform === 'x' || x.platform === 'linkedin' ? DAY : 6 * HOUR)); if (r) await read(r); }
    finally { going = false; }
  }
  async function refresh(uid: string) { for (const r of accounts.rows(uid)) if (allowed(r) && now() - r.stats_at > 5 * 60_000) await read(r); }
  function data(uid: string, days = 400): { items: SocialItem[]; followers: FollowerDay[] } {
    const mine = new Map(accounts.rows(uid).map((a) => [a.id, a])), since = now() - days * DAY;
    const sent = db.prepare(`SELECT account_id, post_id, remote_id FROM social_deliveries WHERE user_id=? AND status='posted' AND remote_id IS NOT NULL`).all(uid) as { account_id: string; post_id: string; remote_id: string }[];
    const by = new Map<string, typeof sent>();
    for (const s of sent) by.set(s.account_id, [...(by.get(s.account_id) || []), s]);
    const items = (db.prepare('SELECT i.* FROM social_items i JOIN social_accounts a ON a.id=i.account_id WHERE a.user_id=? AND i.at>? ORDER BY i.at DESC LIMIT 5000').all(uid, since) as any[]).map((i): SocialItem => ({
      accountId: i.account_id, platform: mine.get(i.account_id)!.platform, remoteId: i.remote_id, url: i.url, text: i.text, at: new Date(i.at).toISOString(), metrics: JSON.parse(i.metrics), checkedAt: i.checked_at,
      postId: by.get(i.account_id)?.find((s) => s.remote_id === i.remote_id || (s.remote_id.length > 6 && !!i.url?.includes(s.remote_id)))?.post_id ?? null,
    }));
    return { items, followers: db.prepare('SELECT f.account_id AS accountId, f.date, f.followers FROM social_followers f JOIN social_accounts a ON a.id=f.account_id WHERE a.user_id=? ORDER BY f.date').all(uid) as FollowerDay[] };
  }
  return { tick, refresh, data };
}
export type Stats = ReturnType<typeof createStats>;
