// Background reminders on this device: permission, push subscription, and
// keeping the server's copy of the subscription current.

import { account, api } from './sync';

export type PushState = 'unsupported' | 'needs-install' | 'needs-account' | 'blocked' | 'off' | 'on';

const FLAG = 'margin.push';
const supported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const isIos = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

/** true when the server delivers this device's reminders */
export const pushActive = () => localStorage.getItem(FLAG) === '1' && !!account.token && 'Notification' in window && Notification.permission === 'granted';

export function pushState(): PushState {
  if (!supported()) return isIos() ? 'needs-install' : 'unsupported';
  if (!account.token) return 'needs-account';
  if (Notification.permission === 'denied') return 'blocked';
  return pushActive() ? 'on' : 'off';
}

async function registration(): Promise<ServiceWorkerRegistration> {
  const timeout = new Promise<never>((_, no) => setTimeout(() => no(new Error('Margin isn’t fully installed yet. Reload the page and try again.')), 10_000));
  return Promise.race([navigator.serviceWorker.ready, timeout]);
}

const decode = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const sameKey = (a: ArrayBuffer | null | undefined, b: Uint8Array) => !!a && a.byteLength === b.length && new Uint8Array(a).every((x, i) => x === b[i]);

async function register() {
  const reg = await registration();
  const key = decode((await api('/api/push/key')).key);
  let sub = await reg.pushManager.getSubscription();
  if (sub && !sameKey(sub.options.applicationServerKey, key)) { // made for another server
    await sub.unsubscribe();
    sub = null;
  }
  sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  await api('/api/push/subscribe', { method: 'POST', body: JSON.stringify(sub) });
}

/** must be called from a tap, or the browser won't ask for permission */
export async function enablePush() {
  if ((await Notification.requestPermission()) !== 'granted') throw new Error('Notifications weren’t allowed, so reminders stay off.');
  await register();
  localStorage.setItem(FLAG, '1');
}

export async function disablePush() {
  localStorage.removeItem(FLAG);
  if (!supported()) return;
  const sub = await (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription();
  if (!sub) return;
  await api('/api/push/unsubscribe', { method: 'POST', body: JSON.stringify({ endpoint: sub.endpoint }) }).catch(() => {});
  await sub.unsubscribe();
}

export async function testPush() {
  const sub = await (await registration()).pushManager.getSubscription();
  if (!sub) throw new Error('This device isn’t registered. Turn reminders off and on again.');
  await api('/api/push/test', { method: 'POST', body: JSON.stringify({ endpoint: sub.endpoint }) });
}

/** browsers may replace a subscription at any time; re-register on launch */
export function refreshPush() {
  if (pushActive()) register().catch((e) => console.warn('push refresh failed', e));
}
