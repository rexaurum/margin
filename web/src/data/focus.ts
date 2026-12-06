// The focus timer. It runs from clock times, not a counter, so a locked phone or
// a reload never loses any of it. One timer per device, shared by its tabs.

import { useEffect, useSyncExternalStore } from 'react';
import { uid } from '@margin/shared';
import { actions, mem, toast } from './store';
import { pushActive } from './push';
import { account, api } from './sync';

export interface FocusState {
  id: string;
  phase: 'work' | 'break';
  taskId: string | null;
  startedAt: number;
  /** planned length in ms */
  total: number;
  /** running: when it ends; paused: null, with the time left */
  endsAt: number | null;
  left: number;
  /** focus sessions finished in this run */
  round: number;
}
export interface FocusPrefs { work: number; rest: number }

const KEY = 'margin.focus', PREFS = 'margin.focusPrefs';
const MIN = 60_000;
const read = <T,>(k: string): T | null => { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch { return null; } };
let state = read<FocusState>(KEY);
let prefs: FocusPrefs = { work: 25, rest: 5, ...read<FocusPrefs>(PREFS) };
const ls = new Set<() => void>();
const emit = () => ls.forEach((l) => l());
function set(s: FocusState | null) {
  state = s;
  if (s) localStorage.setItem(KEY, JSON.stringify(s));
  else localStorage.removeItem(KEY);
  emit();
}
window.addEventListener('storage', (e) => { if (e.key === KEY) { state = read(KEY); emit(); } });

const subscribe = (l: () => void) => { ls.add(l); return () => { ls.delete(l); }; };
export const useFocus = () => useSyncExternalStore(subscribe, () => state);
export const usePrefs = () => useSyncExternalStore(subscribe, () => prefs);
export function setPrefs(p: Partial<FocusPrefs>) { prefs = { ...prefs, ...p }; localStorage.setItem(PREFS, JSON.stringify(prefs)); emit(); }

export const leftOf = (s: FocusState, now = Date.now()) => Math.max(0, s.endsAt ? s.endsAt - now : s.left);
/** a longer break after every fourth session */
const restFor = (round: number) => prefs.rest * (round > 0 && round % 4 === 0 ? 3 : 1);

// --- sound and "time's up" when the app is closed ---
let audio: AudioContext | null = null;
function chime() {
  try {
    if (!audio) return;
    [660, 880].forEach((f, i) => {
      const o = audio!.createOscillator(), g = audio!.createGain(), t = audio!.currentTime + i * 0.22;
      o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.25, t + 0.03);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.5);
      o.connect(g).connect(audio!.destination);
      o.start(t);
      o.stop(t + 0.55);
    });
  } catch { /* silent is fine */ }
  navigator.vibrate?.([120, 80, 120]);
}
const server = (s: FocusState, on: boolean) => {
  if (!account.token || !pushActive()) return;
  const send = (id: string, at: number, title: string, body: string) => api(on ? '/api/push/timer' : `/api/push/timer/${id}`, on ? { method: 'POST', body: JSON.stringify({ id, at, title, body }) } : { method: 'DELETE' }).catch(() => {});
  const end = s.endsAt ?? 0;
  if (s.phase === 'work') {
    const rest = restFor(s.round + 1);
    send(`${s.id}-w`, end, 'Focus session done', rest ? `Take a ${rest} minute break.` : 'Nice work.');
    if (rest) send(`${s.id}-b`, end + rest * MIN, 'Break’s over', 'Ready for another session?');
  } else send(`${s.id}-b`, end, 'Break’s over', 'Ready for another session?');
};

/** log the work done so far; under a minute doesn't count */
function log(s: FocusState, ms: number) {
  if (s.phase === 'work') actions.logTime(`fs_${s.id}`, s.taskId, s.startedAt, Math.round(ms / MIN));
}

export const focus = {
  start(taskId: string | null, round = 0) {
    if (state) focus.stop();
    try { audio ||= new AudioContext(); audio.resume(); } catch { /* no sound */ }
    const now = Date.now(), total = prefs.work * MIN;
    const s: FocusState = { id: uid(), phase: 'work', taskId, startedAt: now, total, endsAt: now + total, left: total, round };
    set(s);
    server(s, true);
  },
  pause() {
    if (!state?.endsAt) return;
    server(state, false);
    set({ ...state, left: leftOf(state), endsAt: null });
  },
  resume() {
    if (!state || state.endsAt) return;
    const s = { ...state, endsAt: Date.now() + state.left };
    set(s);
    server(s, true);
  },
  /** end now, keeping the time worked */
  stop() {
    if (!state) return;
    const s = state;
    server(s, false);
    set(null);
    log(s, s.total - leftOf(s));
  },
  /** called every second; moves on when time is up, even if that was a while ago */
  check(now = Date.now()) {
    const s = read<FocusState>(KEY); // another tab may have got here first
    if (!s?.endsAt || now < s.endsAt) return;
    const late = now - s.endsAt > MIN;
    // only the alert for the part that ended; the break's own one is already set
    if (!late && account.token && pushActive()) api(`/api/push/timer/${s.id}-${s.phase === 'work' ? 'w' : 'b'}`, { method: 'DELETE' }).catch(() => {});
    if (s.phase === 'break') {
      set(null);
      if (!late) { chime(); toast('Break’s over'); }
      return;
    }
    const round = s.round + 1, rest = restFor(round) * MIN, ends = s.endsAt + rest;
    const next: FocusState | null = rest && ends > now ? { ...s, phase: 'break', startedAt: s.endsAt, total: rest, endsAt: ends, left: rest, round } : null;
    set(next);
    log(s, s.total);
    if (late) return;
    chime();
    const name = s.taskId ? mem.tasks.get(s.taskId)?.title : '';
    toast(`Focus session done${name ? `: ${name}` : ''}`);
  },
};

/** keeps the timer moving while the app is open */
export function useFocusClock() {
  useEffect(() => {
    focus.check();
    const i = setInterval(() => focus.check(), 1000);
    const wake = () => focus.check();
    document.addEventListener('visibilitychange', wake);
    return () => { clearInterval(i); document.removeEventListener('visibilitychange', wake); };
  }, []);
}
