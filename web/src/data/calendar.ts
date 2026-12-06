// Events from subscribed calendars. The last range fetched for each view is
// kept on the device, so the calendar still works offline.

import { useEffect, useState } from 'react';
import type { CalEvent } from '@margin/shared';
import { getMeta, setMeta } from './store';
import { account, api, useSync } from './sync';

export interface Calendar { id: string; name: string; color: number; hidden: boolean; host: string; fetchedAt: string | null; error: string | null }
interface Cached { owner: string; from: string; to: string; events: CalEvent[]; calendars: Calendar[] }

let cache: Cached | null = null;
const owner = () => `${account.server}|${account.email}`;

export type EventsState = 'loading' | 'ok' | 'old' | 'none';

/** events for a range. state: 'old' = showing a saved copy that may miss days, 'none' = no account */
export function useEvents(from: string, to: string): { events: CalEvent[]; calendars: Calendar[]; state: EventsState } {
  const [mine, setMine] = useState<Cached | null>(null);
  const [failed, setFailed] = useState(false);
  const { lastSyncAt } = useSync(); // follows the normal sync rhythm
  useEffect(() => {
    if (!account.token) return;
    let live = true;
    (async () => {
      if (!cache) {
        const saved = await getMeta<Cached>('calendar');
        if (saved && saved.owner === owner()) { cache ||= saved; if (live) setMine((m) => m ?? saved); }
      }
      const r = await api(`/api/calendars/events?from=${from}&to=${to}`);
      const c = { owner: owner(), from, to, ...r } as Cached;
      cache = c;
      if (live) { setMine(c); setFailed(false); }
      await setMeta('calendar', c);
    })().catch(() => { if (live) setFailed(true); /* offline: keep showing the saved copy */ });
    return () => { live = false; };
  }, [from, to, lastSyncAt]);
  if (!account.token) return { events: [], calendars: [], state: 'none' };
  const fits = (c: Cached | null) => !!c && c.owner === owner() && c.from === from && c.to === to;
  const best = fits(mine) ? mine : fits(cache) ? cache : [mine, cache].find((c) => c?.owner === owner()) ?? null;
  return { events: best?.events ?? [], calendars: best?.calendars ?? [], state: failed ? 'old' : fits(best) ? 'ok' : 'loading' };
}
