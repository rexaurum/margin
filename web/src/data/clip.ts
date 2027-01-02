// Measures a video on this device: cuts, movement, brightness, loudness. The
// file is never uploaded for this.

import type { ClipMeasures } from '@margin/shared';

const W = 48, H = 48;
export async function measure(file: File, onPart: (n: number) => void, signal: AbortSignal): Promise<ClipMeasures> {
  const v = document.createElement('video'), url = URL.createObjectURL(file);
  try {
    v.muted = true; v.playsInline = true; v.preload = 'auto'; v.src = url;
    await new Promise<void>((ok, no) => { const t = setTimeout(() => no(new Error('This video took too long to open.')), 15_000); v.onloadeddata = () => { clearTimeout(t); ok(); }; v.onerror = () => { clearTimeout(t); no(new Error('This browser can’t play that video. Try an MP4.')); }; });
    const seconds = v.duration;
    if (!Number.isFinite(seconds) || seconds < 1) throw new Error('This video’s length couldn’t be read.');
    const c = document.createElement('canvas'); c.width = W; c.height = H;
    const g = c.getContext('2d', { willReadFrequently: true })!, step = Math.max(0.2, seconds / 600), frames: { at: number; px: Uint8ClampedArray }[] = [];
    for (let t = 0; t < seconds - 0.05; t += step) {
      signal.throwIfAborted();
      await new Promise<void>((ok) => { const done = () => { clearTimeout(x); v.onseeked = null; ok(); }, x = setTimeout(done, 3000); v.onseeked = done; v.currentTime = Math.max(0.001, t); });
      g.drawImage(v, 0, 0, W, H); frames.push({ at: t, px: g.getImageData(0, 0, W, H).data }); onPart(Math.min(0.9, (t / seconds) * 0.9));
    }
    const diff = (a: Uint8ClampedArray, b: Uint8ClampedArray) => { let n = 0; for (let i = 0; i < a.length; i += 4) n += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]); return n / ((a.length / 4) * 765); };
    const moves = frames.slice(1).map((f, i) => ({ at: f.at, d: diff(frames[i].px, f.px) })), sorted = moves.map((m) => m.d).sort((a, b) => a - b), usual = sorted[sorted.length >> 1] || 0, cuts: number[] = [];
    for (const m of moves) if (m.d > Math.max(0.09, usual * 4) && (!cuts.length || m.at - cuts[cuts.length - 1] > 0.35)) cuts.push(Math.round(m.at * 10) / 10);
    const early = moves.filter((m) => m.at <= 3), lum = (p: Uint8ClampedArray) => { let n = 0; for (let i = 0; i < p.length; i += 4) n += 0.2126 * p[i] + 0.7152 * p[i + 1] + 0.0722 * p[i + 2]; return n / ((p.length / 4) * 255); };
    const sound = await listen(file, signal).catch((e) => { if ((e as Error).name === 'AbortError') throw e; return null; });
    onPart(1);
    return { seconds, width: v.videoWidth, height: v.videoHeight, cuts, openingMotion: early.reduce((n, m) => n + m.d, 0), brightness: frames.reduce((n, f) => n + lum(f.px), 0) / frames.length, loop: 1 - diff(frames[0].px, frames[frames.length - 1].px) * 2, loudness: sound?.loudness ?? null, silences: sound?.silences ?? [] };
  } finally { URL.revokeObjectURL(url); v.removeAttribute('src'); v.load(); }
}
/** average level in dB, and stretches where almost nothing is heard */
async function listen(file: File, signal: AbortSignal): Promise<{ loudness: number; silences: { at: number; for: number }[] } | null> {
  if (file.size > 150 * 1024 * 1024) return null; // opening it would need too much memory
  const ctx = new OfflineAudioContext(1, 1, 22_050), a = await ctx.decodeAudioData(await file.arrayBuffer());
  signal.throwIfAborted();
  const x = a.getChannelData(0), n = Math.round(a.sampleRate * 0.1), level: number[] = [];
  for (let i = 0; i + n <= x.length; i += n) { let s = 0; for (let k = i; k < i + n; k++) s += x[k] * x[k]; level.push(10 * Math.log10(s / n + 1e-10)); }
  const loud = level.filter((l) => l > -50);
  if (!loud.length) return null;
  const silences: { at: number; for: number }[] = []; let from = -1;
  [...level, 0].forEach((l, i) => { if (l < -45) { if (from < 0) from = i; } else if (from >= 0) { if (i - from > 7 && from > 0 && i < level.length) silences.push({ at: from / 10, for: (i - from) / 10 }); from = -1; } });
  return { loudness: 10 * Math.log10(loud.reduce((s, l) => s + 10 ** (l / 10), 0) / loud.length), silences };
}
