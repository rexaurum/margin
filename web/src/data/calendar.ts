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

export function useEvents(from: string, to: string): { events: CalEvent[]; calendars: Calendar[] } {
  const [, redraw] = useState(0);
  const { lastSyncAt } = useSync(); // follows the normal sync rhythm
  useEffect(() => {
    if (!account.token) return;
    let live = true;
    const put = (c: Cached) => { cache = c; if (live) redraw((n) => n + 1); };
    (async () => {
      if (!cache) {
        const saved = await getMeta<Cached>('calendar');
        if (saved && saved.owner === owner() && !cache) put(saved);
      }
      const r = await api(`/api/calendars/events?from=${from}&to=${to}`);
      if (!live) return;
      const c = { owner: owner(), from, to, ...r } as Cached;
      put(c);
      await setMeta('calendar', c);
    })().catch(() => { /* offline: keep showing the saved copy */ });
    return () => { live = false; };
  }, [from, to, lastSyncAt]);
  return account.token && cache?.owner === owner() ? cache : { events: [], calendars: [] };
}
