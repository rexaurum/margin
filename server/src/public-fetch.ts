// Reading an address somebody typed in: https only, never inside the host's own
// network, never unbounded. Used by calendars and by Content Intelligence's feeds.

import dns from 'node:dns';
import https from 'node:https';
import net from 'node:net';

const blocked = new net.BlockList();
for (const [a, n] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 3]] as const) blocked.addSubnet(a, n);
const publicV6 = new net.BlockList();
publicV6.addSubnet('2000::', 3, 'ipv6');
export const isPublicAddress = (ip: string) => net.isIPv4(ip) ? !blocked.check(ip) : publicV6.check(ip, 'ipv6') && !/^2002:|^2001:0?:/i.test(ip);

export class FetchProblem extends Error {
  constructor(readonly kind: 'status' | 'size' | 'dns' | 'timeout' | 'other', message: string, readonly status = 0, readonly retryMs?: number) { super(message); }
}
export interface FetchOptions { agent: string; accept: string; maxBytes: number; timeout?: number }

/** one request; the address actually connected to is checked, so a name can't point inside the host's network */
export function getPublic(url: string, o: FetchOptions): Promise<string | { redirect: string }> {
  return new Promise((resolve, reject) => {
    const req = https.get(url, {
      headers: { 'User-Agent': o.agent, Accept: o.accept },
      signal: AbortSignal.timeout(o.timeout ?? 20_000),
      lookup: (host, opts, cb) => dns.lookup(host, { ...opts, all: true }, (err, addrs) => {
        if (err) return cb(err, '', 0);
        const ok = addrs.filter((a) => isPublicAddress(a.address));
        if (!ok.length) return cb(new Error('That address isn’t public.') as NodeJS.ErrnoException, '', 0);
        if (opts.all) (cb as unknown as (e: null, a: dns.LookupAddress[]) => void)(null, ok);
        else cb(null, ok[0].address, ok[0].family);
      }),
    }, (res) => {
      const code = res.statusCode || 0, wait = Number(res.headers['retry-after']);
      if (code >= 300 && code < 400 && res.headers.location) { res.resume(); return resolve({ redirect: res.headers.location }); }
      if (code !== 200) { res.resume(); return reject(new FetchProblem('status', `The site answered with error ${code}.`, code, wait > 0 ? Math.min(wait, 86_400) * 1000 : undefined)); }
      const parts: Buffer[] = [];
      let size = 0;
      res.on('data', (d: Buffer) => {
        size += d.length;
        if (size > o.maxBytes) req.destroy(new FetchProblem('size', 'That file is too large.'));
        else parts.push(d);
      });
      res.on('end', () => resolve(Buffer.concat(parts).toString('utf8')));
      res.on('error', reject);
    });
    req.on('error', (e) => reject(e instanceof FetchProblem ? e : /ENOTFOUND|EAI_AGAIN/.test(e.message) ? new FetchProblem('dns', 'Couldn’t find that address.') : e.name === 'AbortError' || e.name === 'TimeoutError' ? new FetchProblem('timeout', 'The site took too long to answer.') : new FetchProblem('other', e.message)));
  });
}
/** https on a named public host */
export const safeUrl = (raw: unknown): string | null => {
  try { const u = new URL(String(raw || '').trim()); return u.protocol !== 'https:' || u.port || u.username || u.href.length > 2000 || net.isIP(u.hostname.replace(/[[\]]/g, '')) || !u.hostname.includes('.') ? null : u.href; } catch { return null; }
};
export async function readPublic(url: string, o: FetchOptions): Promise<string> {
  for (let hop = 0; hop < 5; hop++) {
    const safe = safeUrl(url);
    if (!safe) throw new FetchProblem('other', 'Use an address that starts with https://');
    const r = await getPublic(safe, o);
    if (typeof r === 'string') return r;
    url = new URL(r.redirect, safe).href;
  }
  throw new FetchProblem('other', 'That address redirects too many times.');
}
