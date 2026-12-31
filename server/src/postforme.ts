// A small client for Post for Me (api.postforme.dev), which holds the approved
// apps that post to YouTube, Facebook, Instagram, TikTok and Threads.
// Its account records include login tokens, so only picked fields leave here.

import type { publishPayload } from '@margin/shared';

export type Fetcher = (url: string, init: { method: string; headers: Record<string, string>; body?: string; signal: AbortSignal }) => Promise<{ status: number; text(): Promise<string> }>;
export type RemoteStatus = 'draft' | 'scheduled' | 'processing' | 'processed';
export interface RemotePost { id: string; status: RemoteStatus; scheduledAt: string | null }
export interface RemoteAccount { id: string; platform: string; username: string; photo: string | null; connected: boolean }
export interface RemoteResult { accountId: string; ok: boolean; url: string | null; error: string | null }

/** unsure: the request may or may not have been carried out (no answer, or a server error) */
export class PostForMeError extends Error {
  constructor(message: string, readonly unsure: boolean, readonly status = 0) { super(message); }
}

const words = (v: unknown): string => {
  if (typeof v === 'string') return v;
  if (Array.isArray(v)) return v.map(words).filter(Boolean).join(' ');
  if (v && typeof v === 'object') { const o = v as Record<string, unknown>; return words(o.message ?? o.error ?? o.error_message) || JSON.stringify(v); }
  return '';
};
const https = (v: unknown) => (typeof v === 'string' && /^https:\/\//.test(v) ? v : null);

export function createPostForMe(opts: { key: string; base?: string; fetch?: Fetcher }) {
  const base = (opts.base || 'https://api.postforme.dev').replace(/\/$/, '');
  const go = opts.fetch || (fetch as unknown as Fetcher);

  async function call(method: string, path: string, body?: unknown): Promise<any> {
    let status: number, text: string;
    try {
      const res = await go(`${base}/v1${path}`, {
        method, signal: AbortSignal.timeout(20_000),
        headers: { Authorization: `Bearer ${opts.key}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      status = res.status; text = await res.text();
    } catch { throw new PostForMeError('Post for Me didn’t answer. Try again in a minute.', true); }
    let data: any = null;
    try { data = text ? JSON.parse(text) : {}; } catch { /* handled below */ }
    if (status >= 500) throw new PostForMeError('Post for Me is having trouble. Try again in a minute.', true, status);
    if (status === 401 || status === 403) throw new PostForMeError('Post for Me didn’t accept the API key. Check MARGIN_POSTFORME_KEY on your server.', false, status);
    if (status === 429) throw new PostForMeError('Too many requests to Post for Me. Wait a minute and try again.', false, status);
    if (status >= 400) throw new PostForMeError(`Post for Me refused this: ${words(data).slice(0, 300) || `error ${status}`}`, false, status);
    if (data === null) throw new PostForMeError('Post for Me sent an answer Margin couldn’t read.', true, status);
    return data;
  }
  const post = (p: any): RemotePost => {
    if (typeof p?.id !== 'string' || !['draft', 'scheduled', 'processing', 'processed'].includes(p.status)) throw new PostForMeError('Post for Me sent an answer Margin couldn’t read.', true);
    return { id: p.id, status: p.status, scheduledAt: p.scheduled_at ?? null };
  };
  const id = encodeURIComponent;

  return {
    async accounts(): Promise<RemoteAccount[]> {
      const out: RemoteAccount[] = [];
      for (let offset = 0; offset < 1000;) {
        const r = await call('GET', `/social-accounts?limit=100&offset=${offset}`);
        const rows = Array.isArray(r.data) ? r.data : [];
        for (const a of rows) out.push({ id: String(a.id), platform: String(a.platform), username: String(a.username || 'Unnamed page'), photo: https(a.profile_photo_url), connected: a.status === 'connected' });
        offset += rows.length;
        if (!rows.length || !r.meta?.next) break;
      }
      return out;
    },
    async connectUrl(platform: string): Promise<string> {
      const r = await call('POST', '/social-accounts/auth-url', { platform, permissions: ['posts'], ...(platform === 'instagram' ? { platform_data: { instagram: { connection_type: 'instagram' } } } : {}) });
      const url = https(r.url);
      if (!url) throw new PostForMeError('Post for Me didn’t send a sign-in address.', false);
      return url;
    },
    disconnect: (account: string) => call('POST', `/social-accounts/${id(account)}/disconnect`),
    async uploadUrl(): Promise<{ mediaUrl: string; uploadUrl: string }> {
      const r = await call('POST', '/media/create-upload-url', {});
      if (typeof r.media_url !== 'string' || typeof r.upload_url !== 'string') throw new PostForMeError('Post for Me didn’t send an upload address.', false);
      return { mediaUrl: r.media_url, uploadUrl: r.upload_url };
    },
    create: async (body: ReturnType<typeof publishPayload>) => post(await call('POST', '/social-posts', body)),
    update: async (remote: string, body: ReturnType<typeof publishPayload>) => post(await call('PUT', `/social-posts/${id(remote)}`, body)),
    get: async (remote: string) => post(await call('GET', `/social-posts/${id(remote)}`)),
    async find(externalId: string): Promise<RemotePost | null> {
      const r = await call('GET', `/social-posts?external_id=${id(externalId)}&limit=5`);
      const hit = (Array.isArray(r.data) ? r.data : []).find((p: any) => p.external_id === externalId);
      return hit ? post(hit) : null;
    },
    remove: (remote: string) => call('DELETE', `/social-posts/${id(remote)}`),
    async results(remote: string): Promise<RemoteResult[]> {
      const r = await call('GET', `/social-post-results?post_id=${id(remote)}&limit=100`);
      return (Array.isArray(r.data) ? r.data : []).filter((x: any) => x.post_id === remote).map((x: any) => ({
        accountId: String(x.social_account_id), ok: x.success === true, url: https(x.platform_data?.url),
        error: x.success === true ? null : words(x.error).slice(0, 300) || 'The platform didn’t say why.',
      }));
    },
  };
}
export type PostForMe = ReturnType<typeof createPostForMe>;
