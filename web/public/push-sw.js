// Loaded by the service worker. Shows reminders that arrive while Margin is
// closed and handles their Done / Snooze buttons without opening the app.
/* global self, clients */

function show(d, extra) {
  return self.registration.showNotification(d.title, {
    body: d.body,
    tag: d.tag,
    icon: '/icon-192.png',
    badge: '/favicon.png',
    data: d,
    actions: d.act ? [{ action: 'done', title: 'Done' }, { action: 'snooze', title: 'Snooze 10 min' }].filter((a) => !d.actions || d.actions.includes(a.action)) : [],
    ...extra,
  });
}

self.addEventListener('push', (e) => {
  let d;
  try { d = e.data.json(); } catch { d = null; }
  // the open app already chimes when a focus session ends
  if (d && d.tag === 'margin-focus') return e.waitUntil(windows().then((w) => (w.some((c) => c.visibilityState === 'visible') ? undefined : show(d))));
  e.waitUntil(show(d || { title: 'Margin reminder', body: 'Open Margin to see it.', tag: 'margin', url: '/' }));
});

const windows = () => clients.matchAll({ type: 'window', includeUncontrolled: true });

async function act(d, action) {
  try {
    const res = await fetch((d.api || '') + '/api/push/act', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: d.act, action }),
    });
    if (!res.ok) throw new Error(String(res.status));
    for (const w of await windows()) w.postMessage({ margin: 'sync' });
  } catch {
    // never lose the reminder: put it back and say why
    await show({ ...d, body: `Couldn’t ${action === 'done' ? 'mark this done' : 'snooze this'}. Check your connection and try again.` });
  }
}

async function open(url) {
  const [w] = await windows();
  if (w) {
    w.postMessage({ margin: 'open', url });
    return w.focus();
  }
  return clients.openWindow(url);
}

self.addEventListener('notificationclick', (e) => {
  const d = e.notification.data || {};
  e.notification.close();
  e.waitUntil(d.act && (e.action === 'done' || e.action === 'snooze') ? act(d, e.action) : open(d.url || '/'));
});
