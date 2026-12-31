import type { Metrics, Platform, SocialAccount, SocialContent, SocialFormat } from '@margin/shared';
import type { Http } from '../http';
import type { MediaFile, Variant } from '../media';

/** the owner's own developer app on a platform */
export interface PlatformApp { id: string; secret: string; options: Record<string, boolean> }
export interface Tokens { access: string; refresh?: string | null; expiresAt?: number | null; refreshExpiresAt?: number | null; scopes?: string[] }
/** an account the person just gave access to */
export interface Found { remoteId: string; name: string; handle: string; photo: string | null; tokens: Tokens; meta?: Record<string, any>; extra?: SocialAccount['extra']; followers?: number | null }
export interface Acct { id: string; remoteId: string; name: string; handle: string; token: string; scopes: string[]; meta: Record<string, any> }
export interface Ctx { http: Http; now: () => number }

export interface Job extends Ctx {
  account: Acct; app: PlatformApp | null; content: SocialContent; text: string; format: SocialFormat; board?: string;
  media: MediaFile[]; thumbnail?: MediaFile; startedAt: number;
  /** progress that survives a restart */
  state: Record<string, any>; save(patch: Record<string, any>): void;
  /** already the receipt of another post on this account */
  claimed(remoteId: string): boolean;
  /** wraps the one request that makes the post real. If its answer is lost, the
   *  engine calls settle() before anything could be sent again. */
  commit<T>(go: () => Promise<T>): Promise<T>;
  /** an address the platform can fetch the file from */
  address(m: MediaFile, v?: Variant): string;
}
export type Outcome = { done: true; remoteId: string; url?: string | null; note?: string | null } | { wait: number };
/** what became of a request whose answer never came. absent: it certainly didn't post, so trying
 *  again is safe. unseen: it isn't in the account's list, which can lag, so look twice. */
export type Settled = Outcome | 'absent' | 'unseen' | 'unknown';

export interface ReadItem { remoteId: string; url: string | null; text: string; at: string; metrics: Metrics }
export interface PlatformApi {
  platform: Platform;
  /** app password instead of a developer app */
  password?: (c: Ctx, handle: string, password: string) => Promise<Found[]>;
  authorize?: (o: { app: PlatformApp; redirect: string; state: string; challenge: string }) => string;
  exchange?: (c: Ctx, o: { app: PlatformApp; redirect: string; code: string; verifier: string }) => Promise<Found[]>;
  refresh?: (c: Ctx, app: PlatformApp | null, t: { access: string; refresh: string | null }, meta: Record<string, any>) => Promise<Tokens>;
  /** renew this long before it runs out */
  renewMs?: number;
  /** what the account may do now, read before composing */
  extra?: (c: Ctx, a: Acct) => Promise<SocialAccount['extra']>;
  publish(j: Job): Promise<Outcome>;
  settle(j: Job): Promise<Settled>;
  canStats(scopes: string[]): boolean;
  stats?: (c: Ctx, a: Acct, sent: { remoteId: string; url: string | null; text: string; at: string }[]) => Promise<{ followers: number | null; items: ReadItem[] }>;
  revoke?: (c: Ctx, app: PlatformApp | null, t: { access: string; refresh: string | null }, meta: Record<string, any>) => Promise<unknown>;
}

export const query = (base: string, q: Record<string, string>) => `${base}?${new URLSearchParams(q)}`;
export const SEC = 1000, MIN = 60_000, DAY = 86400_000;
export const n = (v: unknown): number | null => { const x = typeof v === 'string' && v.trim() ? Number(v) : v; return typeof x === 'number' && Number.isFinite(x) ? x : null; };
/** Which of these came from the lost request? Same words, not older than it, and not another post's
 *  receipt. Links are ignored because platforms rewrite them, so two that match can't be told apart. */
export function findSent<T>(list: T[], j: Job, get: (x: T) => { id: string; text: string; at: string }): T | 'unseen' | 'unknown' {
  const clean = (s: string) => s.replace(/https?:\/\/\S+/g, '').replace(/\s+/g, ' ').trim().toLowerCase(), want = clean(j.text), since = (j.state.commit || j.startedAt) - 90 * SEC;
  if (!want) return 'unknown';
  const hits = list.filter((x) => { const g = get(x); return Date.parse(g.at) >= since && clean(g.text || '') === want && !j.claimed(g.id); });
  return hits.length > 1 ? 'unknown' : hits[0] ?? 'unseen';
}
