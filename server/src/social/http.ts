// One way to call the platforms, and one vocabulary for what can go wrong.

/** auth: access has ended. rate: slow down. busy: they're having trouble, nothing was accepted.
 *  lost: no clear answer, so it may or may not have happened. refused: they said no to this request.
 *  failed: they took the post and then reported that it won't appear. */
export type ErrorKind = 'auth' | 'rate' | 'busy' | 'lost' | 'refused' | 'failed';
export class SocialError extends Error {
  constructor(readonly kind: ErrorKind, message: string, readonly retryMs?: number) { super(message); }
}
export type Fetch = (url: string, init: RequestInit) => Promise<Response>;
export interface Call { method?: string; token?: string; headers?: Record<string, string>; query?: Record<string, string | number | undefined>; json?: unknown; form?: Record<string, string | undefined>; body?: BodyInit; timeout?: number }
export interface Reply { status: number; headers: Headers; data: any; text: string }
export type Http = (url: string, c?: Call) => Promise<Reply>;
export type Explain = (r: Reply) => SocialError | null;

export function createHttp(go: Fetch = fetch): Http {
  return async (url, c = {}) => {
    const u = new URL(url);
    for (const [k, v] of Object.entries(c.query || {})) if (v !== undefined) u.searchParams.set(k, String(v));
    const headers: Record<string, string> = { Accept: 'application/json', ...(c.token ? { Authorization: `Bearer ${c.token}` } : {}), ...c.headers };
    let body = c.body;
    if (c.json !== undefined) { body = JSON.stringify(c.json); headers['Content-Type'] ??= 'application/json'; }
    if (c.form) { body = new URLSearchParams(Object.entries(c.form).filter((e): e is [string, string] => e[1] !== undefined)).toString(); headers['Content-Type'] = 'application/x-www-form-urlencoded'; }
    let res: Response, text: string;
    try {
      // a redirect could carry the token somewhere else, so there are none; YouTube's 308 isn't one
      res = await go(u.href, { method: c.method || (body === undefined ? 'GET' : 'POST'), headers, body, redirect: 'manual', signal: AbortSignal.timeout(c.timeout || 30_000) });
      text = await res.text();
    } catch { throw new SocialError('lost', 'No answer from the platform.'); }
    let data: any = null;
    try { data = text ? JSON.parse(text) : {}; } catch { /* some answers are plain text */ }
    return { status: res.status, headers: res.headers, data, text };
  };
}

const words = (v: any): string => (typeof v === 'string' ? v : Array.isArray(v) ? v.map(words).filter(Boolean).join(' ') : v && typeof v === 'object' ? words(v.error_user_msg ?? v.message ?? v.detail ?? v.description ?? v.error_description ?? v.error ?? v.errors ?? v.title ?? '') : '');
/** the platform's own words, short, without anything that looks like a credential */
export const said = (r: Reply) => words(r.data).replace(/[A-Za-z0-9_\-.|]{40,}/g, '…').replace(/\s+/g, ' ').trim().slice(0, 300);
export const retryAfter = (r: Reply): number | undefined => {
  const s = Number(r.headers.get('retry-after')), reset = Number(r.headers.get('x-rate-limit-reset') || r.headers.get('ratelimit-reset'));
  if (s > 0) return Math.min(s, 86_400) * 1000;
  if (reset > 1e9) return Math.max(1000, Math.min(86_400_000, reset * 1000 - Date.now()));
  return undefined;
};

/** pass a good answer on; turn a bad one into a SocialError */
export function good(r: Reply, explain?: Explain): Reply {
  const e = explain?.(r);
  if (e) throw e;
  if (r.status >= 200 && r.status < 300) return r;
  if (r.status === 401) throw new SocialError('auth', said(r) || 'The platform no longer accepts Margin’s access.');
  if (r.status === 429) throw new SocialError('rate', said(r) || 'Too many requests.', retryAfter(r));
  if (r.status >= 500) throw new SocialError('lost', said(r) || `The platform had a problem (${r.status}).`);
  throw new SocialError('refused', said(r) || `The platform refused this (${r.status}).`);
}
/** upload addresses come from the platform's answer, so check they still belong to it */
export function trusted(url: unknown, hosts: string[]): string {
  try {
    const u = new URL(String(url));
    if (u.protocol === 'https:' && hosts.some((h) => u.hostname === h || u.hostname.endsWith('.' + h))) return u.href;
  } catch { /* below */ }
  throw new SocialError('refused', 'The platform gave an upload address Margin doesn’t recognise.');
}
